/** Shared helpers for features an older paired host may not have. */

/** Shown wherever a feature needs a newer Orca on the paired computer. */
export const UPDATE_HOST_MESSAGE = 'Update Orca on the paired computer'

/** An older host has no such method: matched by the error code only. */
export function isMethodNotFound(error: unknown): boolean {
  const e = error as { code?: unknown; response?: { error?: { code?: unknown } } } | null
  return (e?.code ?? e?.response?.error?.code) === 'method_not_found'
}

/**
 * Optional params an older host's strict schema rejects come back as `invalid_params`-style errors, not
 * `method_not_found`; features that probe such params treat both as "not supported by this host".
 */
export function isHostUnsupported(error: unknown): boolean {
  if (isMethodNotFound(error)) return true
  const code = (error as { code?: unknown } | null)?.code
  return code === 'invalid_params' || code === 'invalid_argument'
}
