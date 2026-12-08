import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useAiCatalogStore } from './aiCatalogStore'
import { resolveAgentDefault, type ResolvedAgentDefault } from './agentLaunchDefaults'

/** Resolved per-agent default (host store + catalog validation) for one agent. */
export function useAgentLaunchDefaults(
  agent: string,
  surface: 'chat' | 'terminal' = 'chat'
): ResolvedAgentDefault {
  const saved = useAiCatalogStore((s) => s.hostLaunchChoices[agent])
  const models = useAiCatalogStore((s) => s.modelsByProvider[agent])
  return useMemo(() => resolveAgentDefault(saved, models ?? [], surface), [saved, models, surface])
}

/** Non-reactive snapshot of the resolved default, for event handlers and effects. */
export function getAgentLaunchDefault(
  agent: string,
  surface: 'chat' | 'terminal' = 'chat'
): ResolvedAgentDefault {
  const s = useAiCatalogStore.getState()
  return resolveAgentDefault(s.hostLaunchChoices[agent], s.modelsByProvider[agent] ?? [], surface)
}

/**
 * Seeds model/effort state from the agent's saved default. Re-seeds when the agent
 * changes or the saved default arrives/changes, but never overwrites a value the user
 * picked since the last seed (call `markTouched` from the user's change handlers).
 */
export function useSeedAgentDefaults(
  agent: string,
  surface: 'chat' | 'terminal',
  apply: (d: { model: string; effort: string }) => void,
  enabled = true
): { markTouched: () => void; reseed: () => void; resolved: ResolvedAgentDefault } {
  const resolved = useAgentLaunchDefaults(agent, surface)
  const touched = useRef(false)
  const lastKey = useRef('')
  const applyRef = useRef(apply)
  applyRef.current = apply
  useEffect(() => {
    if (!enabled) return
    const key = `${agent}|${resolved.model}|${resolved.effort}`
    if (!lastKey.current.startsWith(`${agent}|`)) touched.current = false
    if (key === lastKey.current) return
    lastKey.current = key
    if (touched.current) return
    applyRef.current({ model: resolved.model, effort: resolved.effort })
  }, [agent, enabled, resolved.model, resolved.effort])
  const resolvedRef = useRef(resolved)
  resolvedRef.current = resolved
  // Stable identities so callers can list them in hook dependency arrays.
  const markTouched = useCallback(() => {
    touched.current = true
  }, [])
  /** Re-apply the default now (e.g. after a form reset). */
  const reseed = useCallback(() => {
    touched.current = false
    applyRef.current({ model: resolvedRef.current.model, effort: resolvedRef.current.effort })
  }, [])
  return { markTouched, reseed, resolved }
}
