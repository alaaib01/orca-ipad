import type { AgentSessionModelOption } from '@/rpc'
import { getEffortsForModel } from './effortDerivation'

/**
 * Per-agent default model/effort. Single source of truth is the host
 * (`settings.getAgentLaunch` -> `agentChoices.defaults`, written with the
 * `launch-choices` mutation). The host itself applies these to TUI launches and
 * structured chat creation; the client only mirrors them to seed pickers.
 * Pure helpers only; React hooks live in useAgentLaunchDefaults.ts.
 */
export interface AgentLaunchDefault {
  model?: string
  effort?: string
}
export type AgentLaunchDefaults = Record<string, AgentLaunchDefault>

export interface ResolvedAgentDefault {
  /** Model id to preselect; '' = host model default. */
  model: string
  /** Effort id to preselect; '' = model default. */
  effort: string
  /** Set when the saved default is not usable with the current catalog. */
  warning?: string
}

/** Extracts `agentChoices.defaults` from the host agent-launch settings payload. */
export function parseAgentLaunchDefaults(settings: unknown): AgentLaunchDefaults {
  const out: AgentLaunchDefaults = {}
  if (!settings || typeof settings !== 'object') return out
  const choices = (settings as { agentChoices?: unknown }).agentChoices
  if (!choices || typeof choices !== 'object') return out
  const defaults = (choices as { defaults?: unknown }).defaults
  if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) return out
  for (const [agent, raw] of Object.entries(defaults as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as { model?: unknown; options?: unknown }
    const model = typeof r.model === 'string' ? r.model.trim() : ''
    const opts =
      r.options && typeof r.options === 'object' ? (r.options as Record<string, unknown>) : {}
    const effort = typeof opts.effort === 'string' ? opts.effort.trim() : ''
    if (model || effort) {
      out[agent] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
    }
  }
  return out
}

/**
 * Resolve the saved default against the host catalog. Falls back gracefully:
 * unknown model -> '' (host default); invalid effort for the model -> ''.
 * With an empty catalog (not loaded yet) the saved values are trusted.
 */
export function resolveAgentDefault(
  saved: AgentLaunchDefault | undefined,
  models: AgentSessionModelOption[],
  surface: 'chat' | 'terminal' = 'chat'
): ResolvedAgentDefault {
  const savedModel = saved?.model ?? ''
  const savedEffort = saved?.effort ?? ''
  if (!savedModel && !savedEffort) return { model: '', effort: '' }

  let model = savedModel
  let warning: string | undefined
  let modelObj: AgentSessionModelOption | undefined
  if (models.length > 0) {
    if (savedModel) {
      modelObj = models.find((m) => m.id === savedModel)
      if (!modelObj) {
        model = ''
        warning = `Saved model "${savedModel}" is not in the host catalog; using the host default.`
      }
    }
    if (!modelObj) modelObj = models.find((m) => m.isDefault)
  }

  let effort = savedEffort
  if (savedEffort && models.length > 0) {
    const stops = getEffortsForModel(modelObj, surface)
    if (!stops.some((s) => s.id === savedEffort)) {
      effort = ''
      warning =
        warning ??
        `Saved effort "${savedEffort}" is not available for ${model || 'the host default model'}; using the model default.`
    }
  }
  return { model, effort, ...(warning ? { warning } : {}) }
}
