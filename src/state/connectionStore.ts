import { create } from 'zustand'
import { nativeBridge } from '../native/bridge'
import {
  deriveHostLabel,
  pairingRecordFromOffer,
  parsePairingInput,
  validateEndpoint,
  type PairingRecord
} from '../protocol/pairing'
import { orcaRpc, workspacesApi, type HostInfo } from '../rpc'

export type ConnectionStatus =
  | 'unpaired'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error'

export interface ConnectionStoreState {
  status: ConnectionStatus
  pairing: PairingRecord | null
  hostInfo: HostInfo | null
  lastError: string | null
  latencyMs: number | null
  reconnectAttempt: number
  manualDisconnect: boolean
  hydrated: boolean

  hydrate: () => Promise<void>
  pairWithInput: (input: string) => Promise<void>
  pairDirect: (wsUrl: string, deviceToken?: string, publicKeyB64?: string) => Promise<void>
  connect: () => Promise<void>
  disconnect: () => void
  unpair: () => Promise<void>
  verifyOnForeground: () => Promise<void>
}

let rpcListenersBound = false

function bindRpcListeners(): void {
  if (rpcListenersBound) return
  rpcListenersBound = true

  orcaRpc.addEventListener({
    onStateChange: (rpcState, error) => {
      const current = useConnectionStore.getState()
      if (!current.pairing) {
        useConnectionStore.setState({ status: 'unpaired', lastError: null })
        return
      }
      useConnectionStore.setState({
        status: rpcState,
        lastError: error ?? (rpcState === 'connected' ? null : current.lastError),
        ...(rpcState === 'connected' ? { reconnectAttempt: 0 } : {})
      })
      if (rpcState === 'connected') {
        void workspacesApi
          .getStatus({ timeoutMs: 8_000 })
          .then((info) => {
            const caps = Array.isArray(info?.capabilities)
              ? info.capabilities
              : Array.isArray((info as { runtimeCapabilities?: unknown[] })?.runtimeCapabilities)
                ? ((info as { runtimeCapabilities: unknown[] }).runtimeCapabilities.filter(
                    (c): c is string => typeof c === 'string'
                  ))
                : []
            orcaRpc.setServerCapabilities(caps)
            useConnectionStore.setState({ hostInfo: info })
          })
          .catch(() => {
            // Host status is best-effort metadata; keep connected state.
          })
      } else if (rpcState === 'disconnected' || rpcState === 'error') {
        orcaRpc.setServerCapabilities([])
      }
    },
    onLatency: (latencyMs) => {
      useConnectionStore.setState({ latencyMs })
    },
    onReconnectAttempt: (attempt) => {
      useConnectionStore.setState({ reconnectAttempt: attempt })
    }
  })

  nativeBridge.onLifecycle((event) => {
    if (event === 'foreground' || event === 'active') {
      void useConnectionStore.getState().verifyOnForeground()
    }
  })
}

export const useConnectionStore = create<ConnectionStoreState>((set, get) => {
  bindRpcListeners()

  return {
    status: 'unpaired',
    pairing: null,
    hostInfo: null,
    lastError: null,
    latencyMs: null,
    reconnectAttempt: 0,
    manualDisconnect: false,
    hydrated: false,

    hydrate: async () => {
      if (get().hydrated) return
      try {
        const raw = await nativeBridge.getPairingRecord()
        if (!raw) {
          set({ hydrated: true, status: 'unpaired', pairing: null })
          return
        }
        const parsed = JSON.parse(raw) as PairingRecord
        if (parsed && typeof parsed.endpoint === 'string' && parsed.endpoint.length > 0) {
          set({ hydrated: true, pairing: parsed, status: 'connecting', lastError: null })
          orcaRpc.connect(parsed)
        } else {
          set({ hydrated: true, status: 'unpaired', pairing: null })
        }
      } catch {
        set({ hydrated: true, status: 'unpaired', pairing: null })
      }
    },

    pairWithInput: async (input: string) => {
      const offer = parsePairingInput(input)
      const record = pairingRecordFromOffer(offer)
      await nativeBridge.savePairingRecord(JSON.stringify(record))
      set({
        pairing: record,
        status: 'connecting',
        lastError: null,
        manualDisconnect: false,
        reconnectAttempt: 0
      })
      orcaRpc.connect(record)
      await orcaRpc.waitForConnected(15_000)
    },

    pairDirect: async (wsUrl: string, deviceToken = '', publicKeyB64?: string) => {
      const validation = validateEndpoint(wsUrl)
      if (!validation.valid || !validation.normalizedUrl) {
        throw new Error(validation.error ?? 'Invalid WebSocket URL')
      }
      const record: PairingRecord = {
        endpoint: validation.normalizedUrl,
        deviceToken: deviceToken.trim(),
        ...(publicKeyB64 && publicKeyB64.trim().length > 0
          ? { publicKeyB64: publicKeyB64.trim() }
          : {}),
        hostLabel: deriveHostLabel(validation.normalizedUrl),
        pairedAt: new Date().toISOString()
      }
      await nativeBridge.savePairingRecord(JSON.stringify(record))
      set({
        pairing: record,
        status: 'connecting',
        lastError: null,
        manualDisconnect: false,
        reconnectAttempt: 0
      })
      orcaRpc.connect(record)
      await orcaRpc.waitForConnected(15_000)
    },

    connect: async () => {
      const { pairing } = get()
      if (!pairing) {
        set({ status: 'unpaired' })
        return
      }
      set({ manualDisconnect: false, lastError: null, status: 'connecting' })
      orcaRpc.connect(pairing)
      await orcaRpc.waitForConnected(15_000)
    },

    disconnect: () => {
      set({ manualDisconnect: true, status: 'disconnected', latencyMs: null })
      orcaRpc.disconnect()
    },

    unpair: async () => {
      orcaRpc.disconnect()
      await nativeBridge.clearPairingRecord()
      set({
        status: 'unpaired',
        pairing: null,
        hostInfo: null,
        lastError: null,
        latencyMs: null,
        reconnectAttempt: 0,
        manualDisconnect: false
      })
    },

    verifyOnForeground: async () => {
      const { pairing, manualDisconnect } = get()
      if (!pairing || manualDisconnect) return
      await orcaRpc.verifyOnForeground()
    }
  }
})
