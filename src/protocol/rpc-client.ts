/**
 * Orca Remote RPC v3 WebSocket client with E2EE v2 + Binary TerminalStreamFrame v1 multiplexing.
 * Wire-compatible with `orca-new` Desktop and headless `orcad` / `orca serve`.
 */
import { E2EEv2ClientSession } from './e2ee'
import type { PairingRecord } from './pairing'
import {
  decodeTerminalStreamFrame,
  encodeTerminalStreamFrame,
  encodeTerminalStreamJson,
  encodeTerminalStreamText,
  TerminalStreamOpcode,
  type TerminalStreamFrame
} from './terminal-stream'

export type RpcConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'error'

export interface RpcErrorShape {
  code: string
  message: string
  data?: unknown
}

export interface RpcSuccessEnvelope<T = unknown> {
  id: string
  ok: true
  result: T
  _meta?: { runtimeId: string }
}

export interface RpcFailureEnvelope {
  id: string
  ok: false
  error: RpcErrorShape
  _meta?: { runtimeId: string | null }
}

export type RpcResponseEnvelope<T = unknown> = RpcSuccessEnvelope<T> | RpcFailureEnvelope

export class OrcaRpcError extends Error {
  readonly code: string
  readonly data?: unknown

  constructor(code: string, message: string, data?: unknown) {
    super(message)
    this.name = 'OrcaRpcError'
    this.code = code
    this.data = data
  }
}

export interface RpcCallOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

export interface RpcSubscriptionHandlers<T = unknown> {
  onData: (data: T) => void
  onError?: (error: OrcaRpcError) => void
  onClose?: () => void
  onBinary?: (bytes: Uint8Array) => void
}

export interface RpcSubscriptionHandle {
  readonly id: string
  unsubscribe: () => void
}

export interface RpcClientEvents {
  onStateChange?: (state: RpcConnectionState, error?: string | null) => void
  onLatency?: (latencyMs: number) => void
  onReconnectAttempt?: (attempt: number) => void
  onTerminalRecoveryNeeded?: () => void
}

export type TerminalFrameHandler = (frame: TerminalStreamFrame) => void

/**
 * Manages binary TerminalStreamFrame v1 multiplexing over the active RPC WebSocket.
 */
export class TerminalStreamManager {
  private readonly handlersByStreamId = new Map<number, Set<TerminalFrameHandler>>()
  private readonly globalHandlers = new Set<TerminalFrameHandler>()
  private readonly recoveryListeners = new Set<() => void>()
  private readonly seqByStream = new Map<number, number>()

  constructor(private readonly sendBinaryRaw: (bytes: Uint8Array) => boolean) {}

  onFrame(streamId: number, handler: TerminalFrameHandler): () => void {
    let set = this.handlersByStreamId.get(streamId)
    if (!set) {
      set = new Set()
      this.handlersByStreamId.set(streamId, set)
    }
    set.add(handler)
    return () => {
      set?.delete(handler)
      if (set && set.size === 0) {
        this.handlersByStreamId.delete(streamId)
      }
    }
  }

  onAnyFrame(handler: TerminalFrameHandler): () => void {
    this.globalHandlers.add(handler)
    return () => {
      this.globalHandlers.delete(handler)
    }
  }

  onRecovery(listener: () => void): () => void {
    this.recoveryListeners.add(listener)
    return () => {
      this.recoveryListeners.delete(listener)
    }
  }

  /** Called internally by OrcaRpcClient when a decrypted binary payload arrives. */
  dispatchBinary(bytes: Uint8Array): void {
    const frame = decodeTerminalStreamFrame(bytes)
    if (!frame) {
      return
    }
    const streamHandlers = this.handlersByStreamId.get(frame.streamId)
    if (streamHandlers) {
      for (const handler of streamHandlers) {
        handler(frame)
      }
    }
    for (const handler of this.globalHandlers) {
      handler(frame)
    }
  }

  /** Called internally when connection recovers after background or reconnect. */
  notifyRecovery(): void {
    for (const listener of this.recoveryListeners) {
      listener()
    }
  }

  sendFrame(opcode: TerminalStreamOpcode, streamId: number, payload: Uint8Array, seq?: number): boolean {
    const nextSeq = seq ?? this.nextSeq(streamId)
    const encoded = encodeTerminalStreamFrame({ opcode, streamId, seq: nextSeq, payload })
    return this.sendBinaryRaw(encoded)
  }

  sendInput(streamId: number, text: string): boolean {
    return this.sendFrame(TerminalStreamOpcode.Input, streamId, encodeTerminalStreamText(text))
  }

  sendResize(streamId: number, cols: number, rows: number): boolean {
    return this.sendFrame(
      TerminalStreamOpcode.Resize,
      streamId,
      encodeTerminalStreamJson({ cols, rows })
    )
  }

  sendClaimViewport(streamId: number, cols: number, rows: number): boolean {
    return this.sendFrame(
      TerminalStreamOpcode.ClaimViewport,
      streamId,
      encodeTerminalStreamJson({ cols, rows })
    )
  }

  sendSnapshotRequest(streamId: number): boolean {
    return this.sendFrame(TerminalStreamOpcode.SnapshotRequest, streamId, new Uint8Array())
  }

  sendAck(streamId: number, seq: number): boolean {
    return this.sendFrame(TerminalStreamOpcode.Ack, streamId, new Uint8Array(), seq)
  }

  sendSetOutputPaused(streamId: number, paused: boolean): boolean {
    return this.sendFrame(
      TerminalStreamOpcode.SetOutputPaused,
      streamId,
      encodeTerminalStreamJson({ paused })
    )
  }

  sendUnsubscribe(streamId: number): boolean {
    this.seqByStream.delete(streamId)
    return this.sendFrame(TerminalStreamOpcode.Unsubscribe, streamId, new Uint8Array())
  }

  private nextSeq(streamId: number): number {
    const current = (this.seqByStream.get(streamId) ?? 0) + 1
    this.seqByStream.set(streamId, current)
    return current
  }
}

interface PendingRequest {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface ActiveSubscription {
  id: string
  method: string
  params: unknown
  handlers: RpcSubscriptionHandlers<unknown>
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const HANDSHAKE_TIMEOUT_MS = 12_000
const HEARTBEAT_INTERVAL_MS = 15_000
const HEARTBEAT_TIMEOUT_MS = 6_000
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15_000]

/** Raised client capability list bound matching upstream orca-new (256, up from 64). */
export const MAX_CLIENT_CAPABILITIES = 256

/** Client capabilities advertised during E2EE v2 auth to enable structured agent sessions, agent.launch, and full workbench features. */
export const IPAD_CLIENT_CAPABILITIES = [
  // Core structured Agent Chat
  'agent-session.structured.v1',
  'agent-session.structured.claude.v1',
  'agent-session.structured.registered-agents.v1',
  'agent-session.structured.pi-dialogs.v1',
  'agent-session.structured.client-launch-mode.v1',
  'agent-session.session-boundary.v1',
  'agent-session.commands-on-request.v1',
  'agentSession.create.message.v1',
  'agent-session.pending-send-result.v1',
  'agent-session.accepted-send.v1',
  'agent-session.options.optional-model.v1',
  'agent-session.coherent-model-catalog.v1',
  'agent-session.model-catalog.progress.v1',
  'agent-session.model-catalog.saved-only.v1',
  'agent-session.model-catalog.relist.v1',
  'agent-session.model-catalog.model-efforts.v1',
  'agent-session.snapshot-catch-up.v1',
  'agent-session.turn-item.v1',
  'agent-session.live-text-viewer.v1',
  'agent-session.send-options.v1',
  'agent-session.continue-interrupted.phone.v1',
  'agent-session.restart-resume.phone.v1',
  'agent-session.send-usage-limit-continuation.v1',
  'agent-cli-update.mobile.v1',
  // Complete pending approvals/questions are read through paged agentSession.currentRequests
  // (session/currentRequests*.ts); the host then leaves them out of frames.
  'agent-session.current-requests.v1',
  'agent-session.delete.phone.v1',
  // Queued messages, prompt answers, rewind, MCP, naming, goals, usage, attachments, resume
  'agent-session.queued-messages.v2',
  'agent-session.queue-batch.v1',
  'agent-session.queued-message-edit.v1',
  'agent-session.queued-message-reorder.v1',
  'agent-session.queued-commands.v1',
  'agent-session.question-answers.v1',
  'agent-session.skip-async-questions.v1',
  'agent-session.item-detail.v1',
  'agent-session.rewind.v1',
  'agent-session.rewind-files.v1',
  'agent-session.rewind.phone.v1',
  'agent-session.mcp.v1',
  'agent-session.structured.rename.v1',
  'agent-session.rename.phone.v1',
  'agent-session.thread-goal.phone.v1',
  'agent-session.account-usage.phone.v1',
  'agent-session.structured.hold.v1',
  'agent-session.structured.reveal.v1',
  'agent-session.structured.resume-history.v1',
  'agent-session.structured.resume-writer-admission.v1',
  'agent-session.permission-own.v1',
  'agent-session.attachments.v1',
  'agent-session.attachments.phone.v1',
  'agent-session.background-task-stop.v1',
  'agent-session.background-task-row-stop.v1',
  'agent-session.background-task-child-views.v1',
  // Unified Agent Launch (terminal + chat)
  'agent.launch.v2',
  'agent.launch.surface.v1',
  'agent.launch.draft-prompt.v1',
  'agent.launch.chat-options.v1',
  'agent.launch.replay.v1',
  'agent.launch.placement.v1',
  // Workbench & account telemetry
  'git-graph-tab.v1',
  'account-usage-updates.v1'
] as const

export class OrcaRpcClient {
  private pairing: PairingRecord | null = null
  private ws: WebSocket | null = null
  private e2ee: E2EEv2ClientSession | null = null
  private state: RpcConnectionState = 'disconnected'
  private manualDisconnect = false
  private reconnectAttempt = 0
  private requestCounter = 0

  private readonly pending = new Map<string, PendingRequest>()
  private readonly subscriptions = new Map<string, ActiveSubscription>()
  private readonly waiters = new Set<{
    resolve: () => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private readonly eventListeners = new Set<RpcClientEvents>()

  private handshakeTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private lastInboundAt = 0
  private inboundQueue: Promise<void> = Promise.resolve()
  private inboundQueueDepth = 0
  private readonly _serverCapabilities = new Set<string>()

  readonly terminal: TerminalStreamManager

  constructor() {
    this.terminal = new TerminalStreamManager((bytes) => this.sendBinary(bytes))
  }

  get serverCapabilities(): ReadonlySet<string> {
    return this._serverCapabilities
  }

  setServerCapabilities(capabilities: readonly string[] | null | undefined): void {
    this._serverCapabilities.clear()
    if (Array.isArray(capabilities)) {
      const limit = Math.min(capabilities.length, MAX_CLIENT_CAPABILITIES)
      for (let i = 0; i < limit; i++) {
        const cap = capabilities[i]
        if (typeof cap === 'string' && cap) {
          this._serverCapabilities.add(cap)
        }
      }
    }
  }

  hasServerCapability(capability: string): boolean {
    return this._serverCapabilities.has(capability)
  }

  get connectionState(): RpcConnectionState {
    return this.state
  }

  get isConnected(): boolean {
    return this.state === 'connected'
  }

  addEventListener(events: RpcClientEvents): () => void {
    this.eventListeners.add(events)
    return () => {
      this.eventListeners.delete(events)
    }
  }

  connect(pairing: PairingRecord): void {
    this.pairing = pairing
    this.manualDisconnect = false
    this.reconnectAttempt = 0
    this.clearReconnectTimer()
    this.closeSocketOnly()
    this.openSocket()
  }

  disconnect(): void {
    this.manualDisconnect = true
    this.clearAllTimers()
    this.closeSocketOnly('Disconnected from remote Nexora host')
    this.rejectAllPending('Disconnected from remote Nexora host')
    this.rejectAllWaiters(new Error('Disconnected from remote Nexora host'))
    this.closeAllSubscriptions()
    this.setState('disconnected', null)
  }

  async waitForConnected(timeoutMs = 15_000): Promise<void> {
    if (this.state === 'connected') {
      return
    }
    if (this.manualDisconnect || !this.pairing) {
      throw new OrcaRpcError('not_connected', 'Remote Nexora host is not connected')
    }
    return new Promise<void>((resolve, reject) => {
      const waiter = {
        resolve: () => {
          clearTimeout(waiter.timer)
          this.waiters.delete(waiter)
          resolve()
        },
        reject: (err: Error) => {
          clearTimeout(waiter.timer)
          this.waiters.delete(waiter)
          reject(err)
        },
        timer: setTimeout(() => {
          this.waiters.delete(waiter)
          reject(new OrcaRpcError('timeout', 'Timed out waiting for remote Nexora host connection'))
        }, timeoutMs)
      }
      this.waiters.add(waiter)
    })
  }

  async call<T = unknown>(
    method: string,
    params?: unknown,
    options?: RpcCallOptions
  ): Promise<T> {
    const signal = options?.signal
    if (signal?.aborted) {
      throw signal.reason ?? new Error('Aborted')
    }

    if (this.state !== 'connected') {
      await this.waitForConnected(options?.timeoutMs ?? 15_000)
    }

    if (signal?.aborted) {
      throw signal.reason ?? new Error('Aborted')
    }

    return new Promise<T>((resolve, reject) => {
      const id = this.nextId()
      const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
      const timer = setTimeout(() => {
        this.pending.delete(id)
        cleanup()
        reject(new OrcaRpcError('timeout', `RPC call timed out: ${method}`))
      }, timeoutMs)

      const onAbort = () => {
        this.pending.delete(id)
        clearTimeout(timer)
        cleanup()
        reject(signal?.reason ?? new Error('Aborted'))
      }

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
      }

      signal?.addEventListener('abort', onAbort, { once: true })

      this.pending.set(id, {
        method,
        resolve: (value) => {
          cleanup()
          resolve(value as T)
        },
        reject: (err) => {
          cleanup()
          reject(err)
        },
        timer
      })

      const sent = this.sendRpcEnvelope({
        id,
        ...(this.pairing?.deviceToken ? { deviceToken: this.pairing.deviceToken } : {}),
        method,
        ...(params !== undefined ? { params } : {})
      })

      if (!sent) {
        this.pending.delete(id)
        clearTimeout(timer)
        cleanup()
        reject(new OrcaRpcError('not_connected', 'Remote Nexora host is not connected'))
      }
    })
  }

  /**
   * Opens a streaming RPC subscription (e.g., `terminal.subscribe`, `agentSession.subscribe`,
   * `files.watch`, `notifications.subscribe`, `accounts.subscribe`).
   */
  subscribe<T = unknown>(
    method: string,
    params: unknown,
    handlers: RpcSubscriptionHandlers<T>
  ): RpcSubscriptionHandle {
    const id = this.nextId()
    const sub: ActiveSubscription = {
      id,
      method,
      params,
      handlers: handlers as RpcSubscriptionHandlers<unknown>
    }
    this.subscriptions.set(id, sub)

    const sendSub = () => {
      if (!this.subscriptions.has(id)) {
        return
      }
      const sent = this.sendRpcEnvelope({
        id,
        ...(this.pairing?.deviceToken ? { deviceToken: this.pairing.deviceToken } : {}),
        method,
        ...(params !== undefined ? { params } : {})
      })
      if (!sent) {
        // Never leave a subscription silently inactive: tell the consumer so it can resubscribe.
        this.subscriptions.delete(id)
        handlers.onError?.(
          new OrcaRpcError('not_connected', 'Could not send subscribe request to remote Nexora host')
        )
      }
    }

    if (this.state === 'connected') {
      sendSub()
    } else {
      void this.waitForConnected(15_000)
        .then(() => sendSub())
        .catch((err) => {
          if (this.subscriptions.has(id)) {
            this.subscriptions.delete(id)
            handlers.onError?.(
              err instanceof OrcaRpcError
                ? err
                : new OrcaRpcError('not_connected', err instanceof Error ? err.message : String(err))
            )
          }
        })
    }

    return {
      id,
      unsubscribe: () => {
        this.subscriptions.delete(id)
      }
    }
  }

  /**
   * Sends a binary frame (encrypted via E2EE v2 when active, or raw in local dev mode).
   */
  sendBinary(bytes: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.state !== 'connected') {
      return false
    }
    try {
      if (this.e2ee) {
        this.ws.send(this.e2ee.sealBinary(bytes))
      } else {
        this.ws.send(bytes)
      }
      return true
    } catch {
      return false
    }
  }

  /**
   * Called when iPad returns to foreground. Probes the live socket immediately;
   * if unhealthy or closed, forces immediate reconnect and triggers terminal stream recovery.
   */
  async verifyOnForeground(): Promise<void> {
    if (this.manualDisconnect || !this.pairing) {
      return
    }
    if (this.state !== 'connected' || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.reconnectAttempt = 0
      this.clearReconnectTimer()
      this.closeSocketOnly()
      this.openSocket()
      return
    }
    const start = Date.now()
    try {
      await this.call('status.get', undefined, { timeoutMs: 3_500 })
      const latency = Math.max(1, Date.now() - start)
      this.emitLatency(latency)
      this.terminal.notifyRecovery()
      for (const listener of this.eventListeners) {
        listener.onTerminalRecoveryNeeded?.()
      }
    } catch {
      this.reconnectAttempt = 0
      this.closeSocketOnly()
      this.openSocket()
    }
  }

  // -------------------------------------------------------------------------
  // Socket lifecycle & handshake
  // -------------------------------------------------------------------------

  private openSocket(): void {
    const pairing = this.pairing
    if (!pairing || this.manualDisconnect) {
      return
    }

    const isRetry = this.reconnectAttempt > 0
    this.setState(isRetry ? 'reconnecting' : 'connecting', null)

    let wsUrl = pairing.endpoint
    try {
      const parsed = new URL(wsUrl)
      if (!parsed.searchParams.has('orca-client')) {
        parsed.searchParams.set('orca-client', 'web')
      }
      wsUrl = parsed.toString()
    } catch {
      // keep raw wsUrl
    }

    let socket: WebSocket
    try {
      socket = new WebSocket(wsUrl)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.setState('error', msg)
      this.scheduleReconnect()
      return
    }

    socket.binaryType = 'arraybuffer'
    this.ws = socket

    const useE2EE = Boolean(pairing.publicKeyB64 && pairing.publicKeyB64.trim().length > 0)
    if (useE2EE) {
      try {
        this.e2ee = E2EEv2ClientSession.create({
          desktopPublicKeyB64: pairing.publicKeyB64!,
          transport: 'direct'
        })
        this.e2ee.precomputeSharedSecret()
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.ws = null
        this.e2ee = null
        socket.close()
        this.setState('error', `Invalid host public key: ${msg}`)
        return
      }
    } else {
      this.e2ee = null
    }

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return
      this.lastInboundAt = Date.now()
      if (this.e2ee) {
        this.setState('authenticating', null)
        this.armHandshakeTimeout(socket)
        socket.send(this.e2ee.helloText())
      } else {
        this.onConnected()
      }
    })

    socket.addEventListener('message', (event) => {
      if (this.ws !== socket) return
      this.lastInboundAt = Date.now()
      // Fast synchronous path ONLY when connected, queue is completely drained, and payload is not a Blob,
      // so E2EE v2 inboundCounter never reorders across queued async/Blob/handshake frames.
      const isBlob = typeof Blob !== 'undefined' && event.data instanceof Blob
      if (this.state === 'connected' && this.inboundQueueDepth === 0 && !isBlob) {
        this.handleConnectedSync(event.data, socket)
        return
      }
      this.inboundQueueDepth += 1
      this.inboundQueue = this.inboundQueue
        .then(() => this.handleMessage(event.data, socket))
        .catch(() => {})
        .finally(() => {
          this.inboundQueueDepth = Math.max(0, this.inboundQueueDepth - 1)
        })
    })

    socket.addEventListener('error', () => {
      if (this.ws !== socket) return
      // Close event will follow and drive reconnect.
    })

    socket.addEventListener('close', (event) => {
      if (this.ws !== socket) return
      this.handleSocketClose(event.code, event.reason)
    })
  }

  private async handleMessage(rawData: unknown, sourceSocket: WebSocket): Promise<void> {
    if (this.ws !== sourceSocket) {
      return
    }

    // 1. Handshaking phase (E2EE v2)
    if (this.state === 'authenticating' && this.e2ee) {
      if (typeof rawData !== 'string') {
        return
      }
      if (!this.e2ee.isReady) {
        let parsed: unknown
        try {
          parsed = JSON.parse(rawData)
        } catch {
          return
        }
        const ok = await this.e2ee.acceptReady(parsed)
        if (this.ws !== sourceSocket) return
        if (!ok) {
          this.failAuth('Host E2EE v2 handshake rejected or host key mismatch')
          return
        }
        const authFrame = this.e2ee.sealTokenAuth(
          this.pairing?.deviceToken ?? '',
          IPAD_CLIENT_CAPABILITIES
        )
        sourceSocket.send(authFrame)
        return
      }

      const plaintext = this.e2ee.openText(rawData)
      if (plaintext === null) {
        return
      }
      const verdict = this.e2ee.classifyAuthReply(plaintext)
      if (verdict.kind === 'authenticated') {
        this.onConnected()
      } else if (verdict.kind === 'rejected') {
        this.failAuth(
          verdict.errorCode
            ? `Authentication rejected (${verdict.errorCode})`
            : 'Authentication rejected by remote Nexora host'
        )
      }
      return
    }

    if (this.state !== 'connected') {
      return
    }

    if (typeof rawData !== 'string') {
      const bytes = await toUint8Array(rawData)
      if (!bytes || this.ws !== sourceSocket) {
        return
      }
      this.dispatchConnectedBinary(bytes)
      return
    }

    this.dispatchConnectedText(rawData)
  }

  private handleConnectedSync(rawData: unknown, sourceSocket: WebSocket): void {
    if (this.ws !== sourceSocket || this.state !== 'connected') {
      return
    }
    if (typeof rawData === 'string') {
      this.dispatchConnectedText(rawData)
      return
    }
    if (rawData instanceof Uint8Array) {
      this.dispatchConnectedBinary(rawData)
    } else if (rawData instanceof ArrayBuffer) {
      this.dispatchConnectedBinary(new Uint8Array(rawData))
    }
  }

  private dispatchConnectedBinary(bytes: Uint8Array): void {
    const plaintext = this.e2ee ? this.e2ee.openBinary(bytes) : bytes
    if (!plaintext) {
      if (this.e2ee) {
        this.handleE2EEDecryptFailure('binary')
      }
      return
    }
    this.terminal.dispatchBinary(plaintext)
    for (const sub of this.subscriptions.values()) {
      sub.handlers.onBinary?.(plaintext)
    }
  }

  private dispatchConnectedText(rawText: string): void {
    const plaintext = this.e2ee ? this.e2ee.openText(rawText) : rawText
    if (plaintext === null) {
      if (this.e2ee) {
        this.handleE2EEDecryptFailure('text')
      }
      return
    }
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(plaintext) as Record<string, unknown>
    } catch {
      return
    }
    if (msg._keepalive === true) {
      return
    }
    const id = typeof msg.id === 'string' ? msg.id : null
    if (!id) {
      return
    }

    // Check active subscriptions first
    const sub = this.subscriptions.get(id)
    if (sub) {
      if (msg.ok === false) {
        const errObj = (msg.error ?? {}) as Partial<RpcErrorShape>
        const err = new OrcaRpcError(
          errObj.code ?? 'rpc_error',
          errObj.message ?? 'Subscription error',
          errObj.data
        )
        this.subscriptions.delete(id)
        sub.handlers.onError?.(err)
        return
      }
      if (msg.ok === true) {
        const result = msg.result
        sub.handlers.onData(result)
        if (
          typeof result === 'object' &&
          result !== null &&
          (result as { type?: unknown }).type === 'end'
        ) {
          this.subscriptions.delete(id)
          sub.handlers.onClose?.()
        }
      }
      return
    }

    // Check pending unary RPC requests
    const pending = this.pending.get(id)
    if (!pending) {
      return
    }
    this.pending.delete(id)
    clearTimeout(pending.timer)

    if (msg.ok === false) {
      const errObj = (msg.error ?? {}) as Partial<RpcErrorShape>
      const code = errObj.code ?? 'rpc_error'
      const message = errObj.message ?? 'Remote RPC error'
      if (code === 'unauthorized') {
        this.failAuth(message)
      }
      pending.reject(new OrcaRpcError(code, message, errObj.data))
      return
    }

    pending.resolve(msg.result)
  }

  private handleE2EEDecryptFailure(kind: 'text' | 'binary'): void {
    console.error(`[orca-rpc] E2EE v2 ${kind} frame decryption failed; closing socket to resync session`)
    const socket = this.ws
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.close(4003, 'E2EE frame decryption failed')
      } catch {
        // ignore
      }
    }
  }

  private onConnected(): void {
    this.clearHandshakeTimer()
    const wasReconnect = this.reconnectAttempt > 0
    this.reconnectAttempt = 0
    this.setState('connected', null)
    this.resolveAllWaiters()
    this.startHeartbeat()
    if (wasReconnect) {
      this.terminal.notifyRecovery()
      for (const listener of this.eventListeners) {
        listener.onTerminalRecoveryNeeded?.()
      }
    }
  }

  private failAuth(message: string): void {
    this.manualDisconnect = true
    this.clearAllTimers()
    this.closeSocketOnly(message)
    this.rejectAllPending(message)
    this.rejectAllWaiters(new OrcaRpcError('unauthorized', message))
    this.closeAllSubscriptions()
    this.setState('error', message)
  }

  private handleSocketClose(code: number, reason: string): void {
    this.ws = null
    this.e2ee = null
    this.clearHandshakeTimer()
    this.clearHeartbeatTimer()
    this.rejectAllPending(reason || `Connection closed (${code})`)
    this.closeAllSubscriptions()

    if (this.manualDisconnect || this.state === 'error') {
      return
    }

    // 4003 = awaiting_auth / E2EE auth rejection from upstream host
    if (code === 4003 && /awaiting_auth|unauthorized|rejected/i.test(reason)) {
      const msg = reason || 'Remote host closed connection awaiting authentication (4003)'
      this.rejectAllWaiters(new OrcaRpcError('unauthorized', msg))
      this.setState('error', msg)
      return
    }

    this.setState('reconnecting', null)
    this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || !this.pairing || this.reconnectTimer) {
      return
    }
    const baseDelay =
      RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]!
    const jitter = Math.floor(baseDelay * 0.2 * Math.random())
    const delay = baseDelay + jitter
    this.reconnectAttempt += 1
    for (const listener of this.eventListeners) {
      listener.onReconnectAttempt?.(this.reconnectAttempt)
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.openSocket()
    }, delay)
  }

  private startHeartbeat(): void {
    this.clearHeartbeatTimer()
    this.heartbeatTimer = setInterval(() => {
      if (this.state !== 'connected' || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return
      }
      const start = Date.now()
      void this.call('status.get', undefined, { timeoutMs: HEARTBEAT_TIMEOUT_MS })
        .then(() => {
          const rtt = Math.max(1, Date.now() - start)
          this.emitLatency(rtt)
        })
        .catch(() => {
          if (Date.now() - this.lastInboundAt > HEARTBEAT_INTERVAL_MS + HEARTBEAT_TIMEOUT_MS) {
            this.ws?.close(4000, 'Heartbeat timeout')
          }
        })
    }, HEARTBEAT_INTERVAL_MS)
  }

  private armHandshakeTimeout(socket: WebSocket): void {
    this.clearHandshakeTimer()
    this.handshakeTimer = setTimeout(() => {
      if (this.ws === socket && this.state === 'authenticating') {
        socket.close(4002, 'Handshake timeout')
      }
    }, HANDSHAKE_TIMEOUT_MS)
  }

  private sendRpcEnvelope(envelope: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.state !== 'connected') {
      return false
    }
    try {
      const json = JSON.stringify(envelope)
      const wire = this.e2ee ? this.e2ee.sealText(json) : json
      this.ws.send(wire)
      return true
    } catch {
      return false
    }
  }

  /**
   * Drops the current socket without the normal close handler (its events are ignored once
   * `this.ws` is cleared). Because that handler will never run, reject every pending request and
   * close every subscription here, once, so consumers resubscribe on the next socket.
   */
  private closeSocketOnly(reason = 'Connection replaced'): void {
    if (this.ws) {
      const socket = this.ws
      this.ws = null
      this.e2ee = null
      try {
        socket.close()
      } catch {
        // ignore
      }
      this.rejectAllPending(reason)
      this.closeAllSubscriptions()
    }
  }

  private setState(next: RpcConnectionState, error?: string | null): void {
    this.state = next
    for (const listener of this.eventListeners) {
      listener.onStateChange?.(next, error)
    }
  }

  private emitLatency(latencyMs: number): void {
    for (const listener of this.eventListeners) {
      listener.onLatency?.(latencyMs)
    }
  }

  private resolveAllWaiters(): void {
    for (const waiter of Array.from(this.waiters)) {
      waiter.resolve()
    }
  }

  private rejectAllWaiters(err: Error): void {
    for (const waiter of Array.from(this.waiters)) {
      waiter.reject(err)
    }
  }

  private rejectAllPending(reason: string): void {
    const err = new OrcaRpcError('disconnected', reason)
    for (const [id, req] of this.pending) {
      this.pending.delete(id)
      clearTimeout(req.timer)
      req.reject(err)
    }
  }

  private closeAllSubscriptions(): void {
    for (const [id, sub] of this.subscriptions) {
      this.subscriptions.delete(id)
      sub.handlers.onClose?.()
    }
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer)
      this.handshakeTimer = null
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private clearAllTimers(): void {
    this.clearHandshakeTimer()
    this.clearReconnectTimer()
    this.clearHeartbeatTimer()
  }

  private nextId(): string {
    this.requestCounter += 1
    return `ipad-rpc-${this.requestCounter}-${Date.now()}`
  }
}

async function toUint8Array(data: unknown): Promise<Uint8Array | null> {
  if (data instanceof Uint8Array) {
    return data
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data)
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer())
  }
  return null
}
