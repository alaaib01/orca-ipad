/**
 * Orca pairing URL & base64url code decoder/validator.
 * Wire-compatible with `orca-new` PairingOffer v2 (`orca://pair?code=<base64url>`).
 */

export const PAIRING_OFFER_VERSION = 2 as const
export const PAIRING_CODE_MAX_CHARACTERS = 128 * 1024
export const PAIRING_INPUT_MAX_CHARACTERS = PAIRING_CODE_MAX_CHARACTERS + 1024
export const PAIRING_ENDPOINT_MAX_CHARACTERS = 16 * 1024
export const PAIRING_DEVICE_TOKEN_MAX_CHARACTERS = 64 * 1024
export const PAIRING_PUBLIC_KEY_MAX_CHARACTERS = 4 * 1024

export type PairingScope = 'mobile' | 'runtime'

export interface HostDescriptor {
  hostname?: string
  platform?: string
  arch?: string
  orcaVersion?: string
  runtimeId?: string
  displayName?: string
  [key: string]: unknown
}

export interface PairingRelay {
  v: 1
  directorUrl: string
  cellUrl: string
  assignmentEpoch: number
  relayHostId: string
  inviteToken: string
  e2eeFraming: 2
  inviteExpiresAt: number
}

export interface PairingOffer {
  v: 2
  endpoint: string
  deviceToken: string
  publicKeyB64: string
  pairedDeviceId?: string
  scope?: PairingScope
  relay?: PairingRelay
  hostDescriptor?: HostDescriptor
}

export interface PairingRecord {
  endpoint: string
  deviceToken: string
  publicKeyB64?: string
  pairedDeviceId?: string
  scope?: PairingScope
  hostLabel: string
  hostDescriptor?: HostDescriptor
  pairedAt: string
}

export interface EndpointValidationResult {
  valid: boolean
  normalizedUrl?: string
  error?: string
}

/**
 * Validates and normalizes a single remote Orca WebSocket endpoint.
 * Accepts `ws://` and `wss://` (and converts `http://`/`https://` to `ws://`/`wss://`)
 * for LAN IPs, Tailscale MagicDNS/100.x, custom hostnames, and localhost/loopback.
 */
export function validateEndpoint(input: string): EndpointValidationResult {
  const trimmed = input.trim()
  if (!trimmed) {
    return { valid: false, error: 'Host URL is required' }
  }
  if (trimmed.length > PAIRING_ENDPOINT_MAX_CHARACTERS) {
    return { valid: false, error: 'Host URL exceeds maximum length' }
  }

  let candidate = trimmed
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Allow bare host:port like "192.168.1.50:6768" or "mac-studio.ts.net:6768"
    candidate = `ws://${candidate}`
  }

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { valid: false, error: 'Invalid host URL format' }
  }

  if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:'
  } else if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:'
  } else if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return { valid: false, error: `Unsupported protocol "${parsed.protocol}". Use ws:// or wss://` }
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'Host URL must include a hostname or IP address' }
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Host URL must not embed credentials' }
  }

  return { valid: true, normalizedUrl: parsed.toString() }
}

export function normalizePairingBase64(base64url: string): string {
  if (
    base64url.length === 0 ||
    base64url.length > PAIRING_CODE_MAX_CHARACTERS ||
    !/^[A-Za-z0-9+/_-]+={0,2}$/.test(base64url)
  ) {
    throw new Error('Invalid pairing code')
  }
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (base64.length % 4 === 1) {
    throw new Error('Invalid pairing code')
  }
  return base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
}

export function encodePairingOffer(offer: PairingOffer): string {
  const json = JSON.stringify(offer)
  const bytes = new TextEncoder().encode(json)
  const base64url = bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  if (base64url.length > PAIRING_CODE_MAX_CHARACTERS) {
    throw new Error('Pairing offer exceeds safe size')
  }
  return `orca://pair?code=${base64url}`
}

function extractPairingCodeFromUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'orca:' || parsed.hostname !== 'pair') {
    return null
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    return null
  }
  const code = parsed.searchParams.get('code')
  if (code) {
    return code
  }
  return parsed.hash ? parsed.hash.slice(1) || null : null
}

function decodePairingBase64(base64url: string): PairingOffer {
  const base64 = normalizePairingBase64(base64url)
  const bytes = base64ToBytes(base64)
  const json = new TextDecoder().decode(bytes)
  const raw: unknown = JSON.parse(json)
  return validatePairingOfferObject(raw)
}

function validatePairingOfferObject(raw: unknown): PairingOffer {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Invalid pairing offer: expected JSON object')
  }
  const obj = raw as Record<string, unknown>
  if (obj.v !== PAIRING_OFFER_VERSION) {
    throw new Error(`Unsupported pairing offer version: ${String(obj.v)}`)
  }
  if (
    typeof obj.endpoint !== 'string' ||
    obj.endpoint.length === 0 ||
    obj.endpoint.length > PAIRING_ENDPOINT_MAX_CHARACTERS
  ) {
    throw new Error('Invalid pairing offer: missing or invalid endpoint')
  }
  const endpointCheck = validateEndpoint(obj.endpoint)
  if (!endpointCheck.valid || !endpointCheck.normalizedUrl) {
    throw new Error(`Invalid pairing offer endpoint: ${endpointCheck.error}`)
  }
  if (
    typeof obj.deviceToken !== 'string' ||
    obj.deviceToken.length === 0 ||
    obj.deviceToken.length > PAIRING_DEVICE_TOKEN_MAX_CHARACTERS
  ) {
    throw new Error('Invalid pairing offer: missing deviceToken')
  }
  if (
    typeof obj.publicKeyB64 !== 'string' ||
    obj.publicKeyB64.length === 0 ||
    obj.publicKeyB64.length > PAIRING_PUBLIC_KEY_MAX_CHARACTERS
  ) {
    throw new Error('Invalid pairing offer: missing publicKeyB64')
  }

  const offer: PairingOffer = {
    v: 2,
    endpoint: endpointCheck.normalizedUrl,
    deviceToken: obj.deviceToken,
    publicKeyB64: obj.publicKeyB64
  }

  if (typeof obj.pairedDeviceId === 'string' && obj.pairedDeviceId.length > 0) {
    offer.pairedDeviceId = obj.pairedDeviceId
  }
  if (obj.scope === 'mobile' || obj.scope === 'runtime') {
    offer.scope = obj.scope
  }
  if (typeof obj.hostDescriptor === 'object' && obj.hostDescriptor !== null) {
    offer.hostDescriptor = obj.hostDescriptor as HostDescriptor
  }
  if (typeof obj.relay === 'object' && obj.relay !== null) {
    offer.relay = obj.relay as PairingRelay
  }

  return offer
}

/**
 * Parses any user-pasted or QR-scanned pairing input:
 * - Full `orca://pair?code=<base64url>` or `orca://pair#<base64url>` deep link
 * - Bare base64url-encoded PairingOffer JSON
 * - Raw PairingOffer JSON string
 */
export function parsePairingInput(input: string): PairingOffer {
  if (input.length > PAIRING_INPUT_MAX_CHARACTERS) {
    throw new Error('Pairing input exceeds safe size')
  }
  const trimmed = input.trim()
  if (!trimmed) {
    throw new Error('Pairing input is empty')
  }

  if (trimmed.toLowerCase().startsWith('orca://')) {
    const code = extractPairingCodeFromUrl(trimmed)
    if (!code) {
      throw new Error('Invalid pairing URL: must start with orca://pair and include a code')
    }
    return decodePairingBase64(code)
  }

  if (trimmed.startsWith('{')) {
    const parsed: unknown = JSON.parse(trimmed)
    return validatePairingOfferObject(parsed)
  }

  return decodePairingBase64(trimmed)
}

export function pairingRecordFromOffer(offer: PairingOffer): PairingRecord {
  return {
    endpoint: offer.endpoint,
    deviceToken: offer.deviceToken,
    publicKeyB64: offer.publicKeyB64,
    pairedDeviceId: offer.pairedDeviceId,
    scope: offer.scope,
    hostLabel: deriveHostLabel(offer.endpoint, offer.hostDescriptor),
    hostDescriptor: offer.hostDescriptor,
    pairedAt: new Date().toISOString()
  }
}

export function deriveHostLabel(endpoint: string, descriptor?: HostDescriptor): string {
  if (descriptor?.displayName && typeof descriptor.displayName === 'string') {
    return descriptor.displayName
  }
  if (descriptor?.hostname && typeof descriptor.hostname === 'string') {
    return descriptor.hostname
  }
  try {
    const url = new URL(endpoint)
    return url.host
  } catch {
    return endpoint
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}
