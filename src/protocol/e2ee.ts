/**
 * Byte-for-byte compatible `orca-mobile-e2ee/v2` client session.
 * Matches `orca-new`:
 *   - `mobile-e2ee-v2-contract.ts`
 *   - `mobile-e2ee-v2-framing.ts`
 *   - `paired-e2ee-v2-key-schedule.ts`
 *   - `paired-e2ee-v2-client-session.ts`
 *
 * Uses `tweetnacl` (X25519 via `nacl.box.before` + XSalsa20-Poly1305) and
 * WebCrypto `crypto.subtle` (SHA-256 + HKDF-SHA256).
 */
import nacl from 'tweetnacl'
import { base64ToBytes, bytesToBase64 } from './pairing'

if (globalThis.crypto?.getRandomValues) {
  nacl.setPRNG((bytes, count) => {
    globalThis.crypto.getRandomValues(bytes.subarray(0, count) as Uint8Array<ArrayBuffer>)
  })
}

export const MOBILE_E2EE_V2_PROTOCOL = 'orca-mobile-e2ee' as const
export const MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN = 'orca-mobile-e2ee/v2/transcript' as const

export type MobileE2EETransport = 'direct' | 'relay'
export type MobileE2EEPayloadKind = 'text' | 'binary'
export type MobileE2EEDirection = 'mobile-to-desktop' | 'desktop-to-mobile'
export type MobileE2EEV2Cipher = 'xsalsa20-poly1305' | 'aes-256-gcm'

export interface MobileE2EEV2Context {
  protocol: typeof MOBILE_E2EE_V2_PROTOCOL
  initiator: 'mobile'
  responder: 'desktop'
  transport: MobileE2EETransport
  relayHostId?: string
}

export interface MobileE2EEV2Hello {
  type: 'e2ee_hello'
  v: 2
  clientPublicKeyB64: string
  clientNonceB64: string
  capabilities: {
    framing: [2]
    payloadKinds: ['text', 'binary']
    ciphers?: readonly MobileE2EEV2Cipher[]
  }
  context: MobileE2EEV2Context
}

export interface MobileE2EEV2Ready {
  type: 'e2ee_ready'
  v: 2
  desktopPublicKeyB64: string
  clientNonceB64: string
  desktopNonceB64: string
  selection: {
    framing: 2
    payloadKinds: ['text', 'binary']
    cipher?: MobileE2EEV2Cipher
  }
  context: MobileE2EEV2Context
}

export interface MobileE2EEV2Handshake {
  hello: MobileE2EEV2Hello
  ready: MobileE2EEV2Ready
  clientPublicKey: Uint8Array
  desktopPublicKey: Uint8Array
  clientNonce: Uint8Array
  desktopNonce: Uint8Array
}

export interface E2EEV2KeySchedule {
  mobileToDesktopKey: Uint8Array
  desktopToMobileKey: Uint8Array
  sessionId: Uint8Array
  transcriptHash: Uint8Array
}

export interface E2EEV2ClientSessionOptions {
  desktopPublicKeyB64: string
  transport?: MobileE2EETransport
  relayHostId?: string
  clientKeyPair?: { publicKey: Uint8Array; secretKey: Uint8Array }
  clientNonce?: Uint8Array
  ciphers?: readonly MobileE2EEV2Cipher[]
}

const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder()

const SALT_LABEL = TEXT_ENCODER.encode('orca-mobile-e2ee/v2/salt\0')
const INFO_LABEL = TEXT_ENCODER.encode('orca-mobile-e2ee/v2/session\0')
const BASE64URL_16_PATTERN = /^[A-Za-z0-9_-]{16}$/

const NONCE_LENGTH = 24
const SESSION_ID_LENGTH = 32
const HEADER_LENGTH = SESSION_ID_LENGTH + 1 + 1 + 8
const FRAME_VERSION = 2
const MAX_COUNTER = (1n << 64n) - 1n

export function generateE2EEKeyPair(): { publicKey: Uint8Array; secretKey: Uint8Array } {
  return nacl.box.keyPair()
}

export function deriveSharedSecret(ourSecretKey: Uint8Array, peerPublicKey: Uint8Array): Uint8Array {
  return nacl.box.before(peerPublicKey, ourSecretKey)
}

export function decodePublicKeyB64(b64: string): Uint8Array {
  const bytes = base64ToBytes(b64)
  if (bytes.length !== 32) {
    throw new Error(`Invalid Curve25519 public key: expected 32 bytes, got ${bytes.length}`)
  }
  return bytes
}

export function validateMobileE2EEV2Handshake(
  helloValue: unknown,
  readyValue: unknown
): MobileE2EEV2Handshake | null {
  if (
    !isExactRecord(helloValue, [
      'type',
      'v',
      'clientPublicKeyB64',
      'clientNonceB64',
      'capabilities',
      'context'
    ]) ||
    !isExactRecord(readyValue, [
      'type',
      'v',
      'desktopPublicKeyB64',
      'clientNonceB64',
      'desktopNonceB64',
      'selection',
      'context'
    ]) ||
    helloValue.type !== 'e2ee_hello' ||
    helloValue.v !== 2 ||
    readyValue.type !== 'e2ee_ready' ||
    readyValue.v !== 2 ||
    !hasExactCapabilities(helloValue.capabilities) ||
    !hasMatchingSelection(helloValue.capabilities, readyValue.selection) ||
    readyValue.clientNonceB64 !== helloValue.clientNonceB64
  ) {
    return null
  }
  const helloContext = parseContext(helloValue.context)
  const readyContext = parseContext(readyValue.context)
  if (!helloContext || !readyContext || !contextsEqual(helloContext, readyContext)) {
    return null
  }

  const clientPublicKey = decodeCanonicalBase64Bytes(helloValue.clientPublicKeyB64, 32)
  const desktopPublicKey = decodeCanonicalBase64Bytes(readyValue.desktopPublicKeyB64, 32)
  const clientNonce = decodeCanonicalBase64Bytes(helloValue.clientNonceB64, 32)
  const desktopNonce = decodeCanonicalBase64Bytes(readyValue.desktopNonceB64, 32)
  if (!clientPublicKey || !desktopPublicKey || !clientNonce || !desktopNonce) {
    return null
  }

  return {
    hello: helloValue as unknown as MobileE2EEV2Hello,
    ready: readyValue as unknown as MobileE2EEV2Ready,
    clientPublicKey,
    desktopPublicKey,
    clientNonce,
    desktopNonce
  }
}

export function encodeMobileE2EEV2Transcript(handshake: MobileE2EEV2Handshake): Uint8Array {
  const { hello, ready } = handshake
  const contextFields = (
    prefix: 'mobile-to-desktop' | 'desktop-to-mobile',
    ctx: MobileE2EEV2Context
  ): [string, Uint8Array][] => [
    [`${prefix}.context.protocol`, utf8(ctx.protocol)],
    [`${prefix}.context.initiator`, utf8(ctx.initiator)],
    [`${prefix}.context.responder`, utf8(ctx.responder)],
    [`${prefix}.context.transport`, utf8(ctx.transport)],
    [`${prefix}.context.relay-host-id`, utf8(ctx.relayHostId ?? '')]
  ]
  const fields: [string, Uint8Array][] = [
    ['domain', utf8(MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN)],
    ['mobile-to-desktop.type', utf8(hello.type)],
    ['mobile-to-desktop.version', uint32BE(hello.v)],
    ['mobile-to-desktop.client-public-key', handshake.clientPublicKey],
    ['mobile-to-desktop.client-nonce', handshake.clientNonce],
    ['mobile-to-desktop.capabilities.framing', encodeNumberList(hello.capabilities.framing)],
    [
      'mobile-to-desktop.capabilities.payload-kinds',
      encodeStringList(hello.capabilities.payloadKinds)
    ]
  ]
  if (hello.capabilities.ciphers) {
    fields.push([
      'mobile-to-desktop.capabilities.ciphers',
      encodeStringList(hello.capabilities.ciphers)
    ])
  }
  fields.push(
    ...contextFields('mobile-to-desktop', hello.context),
    ['desktop-to-mobile.type', utf8(ready.type)],
    ['desktop-to-mobile.version', uint32BE(ready.v)],
    ['desktop-to-mobile.desktop-public-key', handshake.desktopPublicKey],
    ['desktop-to-mobile.client-nonce-echo', handshake.clientNonce],
    ['desktop-to-mobile.desktop-nonce', handshake.desktopNonce],
    ['desktop-to-mobile.selection.framing', uint32BE(ready.selection.framing)],
    ['desktop-to-mobile.selection.payload-kinds', encodeStringList(ready.selection.payloadKinds)]
  )
  if (ready.selection.cipher) {
    fields.push(['desktop-to-mobile.selection.cipher', utf8(ready.selection.cipher)])
  }
  fields.push(...contextFields('desktop-to-mobile', ready.context))
  return concatBytes(
    fields.map(([name, value]) => {
      const nameBytes = utf8(name)
      return concatBytes([uint32BE(nameBytes.length), nameBytes, uint32BE(value.length), value])
    })
  )
}

export async function deriveE2EEV2KeySchedule(args: {
  sharedSecret: Uint8Array
  transcript: Uint8Array
  clientNonce: Uint8Array
  desktopNonce: Uint8Array
}): Promise<E2EEV2KeySchedule> {
  requireLength(args.sharedSecret, 32, 'shared secret')
  requireLength(args.clientNonce, 32, 'client nonce')
  requireLength(args.desktopNonce, 32, 'desktop nonce')

  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('WebCrypto subtle API is unavailable for E2EE v2 key derivation')
  }

  const transcriptHash = new Uint8Array(
    await subtle.digest('SHA-256', toArrayBuffer(args.transcript))
  )
  const saltInput = concatBytes([SALT_LABEL, args.clientNonce, args.desktopNonce])
  const salt = new Uint8Array(await subtle.digest('SHA-256', toArrayBuffer(saltInput)))
  const info = concatBytes([INFO_LABEL, transcriptHash])

  const ikmKey = await subtle.importKey(
    'raw',
    toArrayBuffer(args.sharedSecret),
    'HKDF',
    false,
    ['deriveBits']
  )
  const expandedBits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(info)
    },
    ikmKey,
    96 * 8
  )
  const expanded = new Uint8Array(expandedBits)
  return {
    mobileToDesktopKey: expanded.slice(0, 32),
    desktopToMobileKey: expanded.slice(32, 64),
    sessionId: expanded.slice(64, 96),
    transcriptHash
  }
}

export function sealMobileE2EEV2Frame(args: {
  payload: Uint8Array
  key: Uint8Array
  sessionId: Uint8Array
  direction: MobileE2EEDirection
  payloadKind: MobileE2EEPayloadKind
  counter: bigint
}): Uint8Array<ArrayBuffer> {
  validateFrameInputs(args.key, args.sessionId, args.counter)
  const nonce = encodeNonce(args)
  const plaintext = new Uint8Array(HEADER_LENGTH + args.payload.length)
  writeHeader(plaintext, args)
  plaintext.set(args.payload, HEADER_LENGTH)
  const ciphertext = nacl.secretbox(plaintext, nonce, args.key)
  const out = new Uint8Array(NONCE_LENGTH + ciphertext.length)
  out.set(nonce, 0)
  out.set(ciphertext, NONCE_LENGTH)
  return out
}

export function openMobileE2EEV2Frame(args: {
  frame: Uint8Array
  key: Uint8Array
  sessionId: Uint8Array
  direction: MobileE2EEDirection
  payloadKind: MobileE2EEPayloadKind
  expectedCounter: bigint
}): Uint8Array | null {
  validateFrameInputs(args.key, args.sessionId, args.expectedCounter)
  if (args.frame.length < NONCE_LENGTH + nacl.secretbox.overheadLength + HEADER_LENGTH) {
    return null
  }
  const expected = {
    sessionId: args.sessionId,
    direction: args.direction,
    payloadKind: args.payloadKind,
    counter: args.expectedCounter
  }
  const nonce = encodeNonce(expected)
  if (!equalBytes(args.frame.subarray(0, NONCE_LENGTH), nonce)) {
    return null
  }
  const plaintext = nacl.secretbox.open(args.frame.subarray(NONCE_LENGTH), nonce, args.key)
  if (!plaintext) {
    return null
  }
  const header = encodeHeader(expected)
  if (!equalBytes(plaintext.subarray(0, HEADER_LENGTH), header)) {
    return null
  }
  return plaintext.subarray(HEADER_LENGTH)
}

export class E2EEv2ClientSession {
  readonly hello: MobileE2EEV2Hello
  private inboundCounter = 0n
  private outboundCounter = 0n
  private schedule: E2EEV2KeySchedule | null = null
  private precomputedSharedSecret: Uint8Array | null = null
  private transcriptHashB64Value: string | null = null

  private constructor(
    private readonly clientSecretKey: Uint8Array,
    private readonly pinnedDesktopPublicKey: Uint8Array,
    hello: MobileE2EEV2Hello
  ) {
    this.hello = hello
  }

  static create(options: E2EEV2ClientSessionOptions): E2EEv2ClientSession {
    const keyPair = options.clientKeyPair ?? generateE2EEKeyPair()
    const clientNonce = options.clientNonce ?? nacl.randomBytes(32)
    if (clientNonce.length !== 32) {
      throw new Error(`Invalid client nonce length: ${clientNonce.length}`)
    }
    const pinnedDesktopPublicKey = decodePublicKeyB64(options.desktopPublicKeyB64)
    const transport = options.transport ?? 'direct'
    // Offer xsalsa20-poly1305 (or omit ciphers for maximum compatibility with all Orca hosts).
    const offeredCiphers =
      options.ciphers && options.ciphers.length > 0
        ? options.ciphers.filter((c) => c === 'xsalsa20-poly1305')
        : undefined

    const hello: MobileE2EEV2Hello = {
      type: 'e2ee_hello',
      v: 2,
      clientPublicKeyB64: bytesToBase64(keyPair.publicKey),
      clientNonceB64: bytesToBase64(clientNonce),
      capabilities: {
        framing: [2],
        payloadKinds: ['text', 'binary'],
        ...(offeredCiphers && offeredCiphers.length > 0 ? { ciphers: offeredCiphers } : {})
      },
      context: {
        protocol: MOBILE_E2EE_V2_PROTOCOL,
        initiator: 'mobile',
        responder: 'desktop',
        transport,
        ...(transport === 'relay' && options.relayHostId
          ? { relayHostId: options.relayHostId }
          : {})
      }
    }

    return new E2EEv2ClientSession(keyPair.secretKey, pinnedDesktopPublicKey, hello)
  }

  helloText(): string {
    return JSON.stringify(this.hello)
  }

  precomputeSharedSecret(): void {
    this.precomputedSharedSecret ??= deriveSharedSecret(
      this.clientSecretKey,
      this.pinnedDesktopPublicKey
    )
  }

  async acceptReady(ready: unknown): Promise<boolean> {
    const handshake = validateMobileE2EEV2Handshake(this.hello, ready)
    if (!handshake || !equalBytes(handshake.desktopPublicKey, this.pinnedDesktopPublicKey)) {
      return false
    }
    const selectedCipher = handshake.ready.selection.cipher ?? 'xsalsa20-poly1305'
    if (selectedCipher !== 'xsalsa20-poly1305') {
      return false
    }
    const sharedSecret =
      this.precomputedSharedSecret ??
      deriveSharedSecret(this.clientSecretKey, this.pinnedDesktopPublicKey)
    this.precomputedSharedSecret = null
    this.schedule = await deriveE2EEV2KeySchedule({
      sharedSecret,
      transcript: encodeMobileE2EEV2Transcript(handshake),
      clientNonce: handshake.clientNonce,
      desktopNonce: handshake.desktopNonce
    })
    this.transcriptHashB64Value = bytesToBase64(this.schedule.transcriptHash)
    return true
  }

  get isReady(): boolean {
    return this.transcriptHashB64Value !== null
  }

  get transcriptHashB64(): string {
    if (!this.transcriptHashB64Value) {
      throw new Error('E2EE v2 ready has not been accepted')
    }
    return this.transcriptHashB64Value
  }

  sealTokenAuth(deviceToken: string, clientCapabilities?: readonly string[]): string {
    return this.sealText(
      JSON.stringify({
        type: 'e2ee_auth',
        v: 2,
        transcriptHashB64: this.transcriptHashB64,
        deviceToken,
        ...(clientCapabilities && clientCapabilities.length > 0 ? { clientCapabilities } : {})
      })
    )
  }

  classifyAuthReply(
    plaintext: string
  ):
    | { kind: 'authenticated' }
    | { kind: 'rejected'; type: string | null; errorCode: string | null }
    | { kind: 'invalid' } {
    let parsed: unknown
    try {
      parsed = JSON.parse(plaintext)
    } catch {
      return { kind: 'invalid' }
    }
    if (
      isRecord(parsed) &&
      Object.keys(parsed).sort().join(',') === 'transcriptHashB64,type,v' &&
      parsed.type === 'e2ee_authenticated' &&
      parsed.v === 2 &&
      parsed.transcriptHashB64 === this.transcriptHashB64
    ) {
      return { kind: 'authenticated' }
    }
    const type = isRecord(parsed) && typeof parsed.type === 'string' ? parsed.type : null
    const err = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null
    const errorCode = err && typeof err.code === 'string' ? err.code : null
    return { kind: 'rejected', type, errorCode }
  }

  sealText(plaintext: string): string {
    return bytesToBase64(this.seal(TEXT_ENCODER.encode(plaintext), 'text'))
  }

  openText(frameB64: string): string | null {
    const frame = decodeCanonicalBase64(frameB64)
    if (!frame) {
      return null
    }
    const plaintext = this.open(frame, 'text')
    return plaintext ? TEXT_DECODER.decode(plaintext) : null
  }

  sealBinary(plaintext: Uint8Array): Uint8Array<ArrayBuffer> {
    return this.seal(plaintext, 'binary')
  }

  openBinary(frame: Uint8Array): Uint8Array | null {
    return this.open(frame, 'binary')
  }

  private seal(plaintext: Uint8Array, payloadKind: MobileE2EEPayloadKind): Uint8Array<ArrayBuffer> {
    if (!this.schedule) {
      throw new Error('E2EE v2 ready has not been accepted')
    }
    const frame = sealMobileE2EEV2Frame({
      payload: plaintext,
      key: this.schedule.mobileToDesktopKey,
      sessionId: this.schedule.sessionId,
      direction: 'mobile-to-desktop',
      payloadKind,
      counter: this.outboundCounter
    })
    this.outboundCounter++
    return frame
  }

  private open(frame: Uint8Array, payloadKind: MobileE2EEPayloadKind): Uint8Array | null {
    if (!this.schedule) {
      return null
    }
    const plaintext = openMobileE2EEV2Frame({
      frame,
      key: this.schedule.desktopToMobileKey,
      sessionId: this.schedule.sessionId,
      direction: 'desktop-to-mobile',
      payloadKind,
      expectedCounter: this.inboundCounter
    })
    if (plaintext) {
      this.inboundCounter++
    }
    return plaintext
  }
}

// ---------------------------------------------------------------------------
// Internal helpers (exact match to orca-new)
// ---------------------------------------------------------------------------

function writeHeader(
  target: Uint8Array,
  args: {
    sessionId: Uint8Array
    direction: MobileE2EEDirection
    payloadKind: MobileE2EEPayloadKind
    counter: bigint
  }
): void {
  target.set(args.sessionId, 0)
  target[SESSION_ID_LENGTH] = args.direction === 'mobile-to-desktop' ? 0 : 1
  target[SESSION_ID_LENGTH + 1] = args.payloadKind === 'text' ? 0 : 1
  writeUint64BE(target, SESSION_ID_LENGTH + 2, args.counter)
}

function encodeHeader(args: {
  sessionId: Uint8Array
  direction: MobileE2EEDirection
  payloadKind: MobileE2EEPayloadKind
  counter: bigint
}): Uint8Array {
  const header = new Uint8Array(HEADER_LENGTH)
  writeHeader(header, args)
  return header
}

function encodeNonce(args: {
  sessionId: Uint8Array
  direction: MobileE2EEDirection
  payloadKind: MobileE2EEPayloadKind
  counter: bigint
}): Uint8Array {
  const nonce = new Uint8Array(NONCE_LENGTH)
  nonce.set(args.sessionId.subarray(0, 12), 0)
  nonce[12] = FRAME_VERSION
  nonce[13] = args.direction === 'mobile-to-desktop' ? 0 : 1
  nonce[14] = args.payloadKind === 'text' ? 0 : 1
  nonce[15] = 0
  writeUint64BE(nonce, 16, args.counter)
  return nonce
}

function validateFrameInputs(key: Uint8Array, sessionId: Uint8Array, counter: bigint): void {
  if (key.length !== nacl.secretbox.keyLength) {
    throw new Error(`Invalid E2EE v2 key length: ${key.length}`)
  }
  if (sessionId.length !== SESSION_ID_LENGTH) {
    throw new Error(`Invalid E2EE v2 session ID length: ${sessionId.length}`)
  }
  if (counter < 0n || counter > MAX_COUNTER) {
    throw new Error(`Invalid E2EE v2 counter: ${counter}`)
  }
}

function writeUint64BE(target: Uint8Array, offset: number, value: bigint): void {
  let remaining = value
  for (let index = 7; index >= 0; index--) {
    target[offset + index] = Number(remaining & 0xffn)
    remaining >>= 8n
  }
}

function parseContext(value: unknown): MobileE2EEV2Context | null {
  if (!isRecord(value)) {
    return null
  }
  const transport = value.transport
  const keys =
    transport === 'relay'
      ? ['protocol', 'initiator', 'responder', 'transport', 'relayHostId']
      : ['protocol', 'initiator', 'responder', 'transport']
  if (!isExactRecord(value, keys)) {
    return null
  }
  if (
    value.protocol !== MOBILE_E2EE_V2_PROTOCOL ||
    value.initiator !== 'mobile' ||
    value.responder !== 'desktop' ||
    (transport !== 'direct' && transport !== 'relay')
  ) {
    return null
  }
  if (
    transport === 'relay' &&
    (typeof value.relayHostId !== 'string' || !BASE64URL_16_PATTERN.test(value.relayHostId))
  ) {
    return null
  }
  return value as unknown as MobileE2EEV2Context
}

function isValidCipher(value: unknown): value is MobileE2EEV2Cipher {
  return value === 'xsalsa20-poly1305' || value === 'aes-256-gcm'
}

function hasValidCiphers(value: unknown): value is readonly MobileE2EEV2Cipher[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 2 &&
    value.every(isValidCipher) &&
    new Set(value).size === value.length
  )
}

function isTextBinaryPayloadKinds(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'text' && value[1] === 'binary'
}

function hasExactCapabilities(value: unknown): value is MobileE2EEV2Hello['capabilities'] {
  if (!isRecord(value)) {
    return false
  }
  const hasCiphers = 'ciphers' in value
  return (
    isExactRecord(
      value,
      hasCiphers ? ['framing', 'payloadKinds', 'ciphers'] : ['framing', 'payloadKinds']
    ) &&
    Array.isArray(value.framing) &&
    value.framing.length === 1 &&
    value.framing[0] === 2 &&
    isTextBinaryPayloadKinds(value.payloadKinds) &&
    (!hasCiphers || hasValidCiphers(value.ciphers))
  )
}

function hasMatchingSelection(
  capabilities: MobileE2EEV2Hello['capabilities'],
  value: unknown
): boolean {
  const hasCiphers = capabilities.ciphers !== undefined
  return (
    isExactRecord(
      value,
      hasCiphers ? ['framing', 'payloadKinds', 'cipher'] : ['framing', 'payloadKinds']
    ) &&
    value.framing === 2 &&
    isTextBinaryPayloadKinds(value.payloadKinds) &&
    (!hasCiphers || (isValidCipher(value.cipher) && capabilities.ciphers!.includes(value.cipher)))
  )
}

function contextsEqual(left: MobileE2EEV2Context, right: MobileE2EEV2Context): boolean {
  return (
    left.protocol === right.protocol &&
    left.initiator === right.initiator &&
    left.responder === right.responder &&
    left.transport === right.transport &&
    left.relayHostId === right.relayHostId
  )
}

function decodeCanonicalBase64Bytes(value: unknown, length: number): Uint8Array | null {
  if (
    typeof value !== 'string' ||
    value.length !== Math.ceil(length / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    return null
  }
  try {
    const bytes = base64ToBytes(value)
    return bytes.length === length && bytesToBase64(bytes) === value ? bytes : null
  } catch {
    return null
  }
}

function decodeCanonicalBase64(value: string): Uint8Array | null {
  try {
    const bytes = base64ToBytes(value)
    return bytesToBase64(bytes) === value ? bytes : null
  } catch {
    return null
  }
}

function encodeNumberList(values: readonly number[]): Uint8Array {
  return concatBytes([uint32BE(values.length), ...values.map(uint32BE)])
}

function encodeStringList(values: readonly string[]): Uint8Array {
  return concatBytes([
    uint32BE(values.length),
    ...values.map((value) => {
      const bytes = utf8(value)
      return concatBytes([uint32BE(bytes.length), bytes])
    })
  ])
}

function uint32BE(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, false)
  return bytes
}

function utf8(value: string): Uint8Array {
  return TEXT_ENCODER.encode(value)
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false
  }
  let diff = 0
  for (let i = 0; i < left.length; i++) {
    diff |= left[i]! ^ right[i]!
  }
  return diff === 0
}

function requireLength(bytes: Uint8Array, expected: number, label: string): void {
  if (bytes.length !== expected) {
    throw new Error(`Invalid ${label}: expected ${expected} bytes, got ${bytes.length}`)
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return copy
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isExactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false
  }
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}
