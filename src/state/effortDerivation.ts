import type { AgentSessionModelOption, AgentSessionOptionChoice } from '@/rpc'

export interface EffortChoice {
  id: string
  label: string
}

export interface EffortState {
  /** Effort levels the host reports for this model/surface (empty = none). */
  choices: EffortChoice[]
  /** False when the host could not determine the model's efforts (effortsKnown === false). */
  known: boolean
  /** Host default effort, only when it is one of `choices`. */
  defaultEffort?: string
  /** True when the effort control should be hidden/disabled. */
  unavailable: boolean
}

function choiceId(e: AgentSessionOptionChoice): string {
  if (typeof e.value === 'string' && e.value.trim()) return e.value.trim()
  if (typeof e.id === 'string' && e.id.trim()) return e.id.trim()
  return ''
}

/**
 * Effort choices for a model, mirroring orca-new: chat = efforts + chatEfforts,
 * terminal = efforts only. Never fabricates levels; unknown efforts yield [].
 */
export function getEffortsForModel(
  model: AgentSessionModelOption | undefined | null,
  surface: 'chat' | 'terminal' = 'chat'
): EffortChoice[] {
  if (!model || model.effortsKnown === false) return []
  const base = Array.isArray(model.efforts) ? model.efforts : []
  const extra = surface === 'chat' && Array.isArray(model.chatEfforts) ? model.chatEfforts : []
  const seen = new Set<string>()
  const out: EffortChoice[] = []
  for (const e of [...base, ...extra]) {
    if (!e || typeof e !== 'object') continue
    const id = choiceId(e)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : id })
  }
  return out
}

/**
 * Mirror of orca-new `CODEX_SESSION_OPTION_CATALOG`
 * (src/shared/agent-session/options/catalog-providers/agent-session-option-catalog-claude-codex.ts).
 * Used only when the host returned a Codex model without known efforts.
 */
const CODEX_EFFORT_LEVELS: EffortChoice[] = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' },
  { id: 'max', label: 'Max' },
  { id: 'ultra', label: 'Ultra' }
]
const CODEX_STATIC_CEILING: Record<string, string> = {
  'gpt-5.6-sol': 'ultra',
  'gpt-5.6-terra': 'ultra',
  'gpt-5.6-luna': 'max',
  'gpt-5.5': 'xhigh',
  'gpt-5.2-codex': 'xhigh'
}
const CODEX_UNKNOWN_MODEL_CEILING = 'ultra'
const CODEX_STATIC_DEFAULT_EFFORT = 'medium'

function hasEfforts(m: AgentSessionModelOption): boolean {
  return m.effortsKnown !== false && getEffortsForModel(m, 'terminal').length > 0
}

function codexStaticFill(m: AgentSessionModelOption): AgentSessionModelOption {
  if (hasEfforts(m)) return m
  const ceiling = CODEX_STATIC_CEILING[m.id] ?? CODEX_UNKNOWN_MODEL_CEILING
  const idx = CODEX_EFFORT_LEVELS.findIndex((c) => c.id === ceiling)
  const { effortsKnown: _unknown, ...rest } = m
  return {
    ...rest,
    efforts: CODEX_EFFORT_LEVELS.slice(0, idx + 1).map((c) => ({ value: c.id, label: c.label })),
    defaultEffort: m.defaultEffort ?? CODEX_STATIC_DEFAULT_EFFORT
  }
}

/**
 * Merge the host's full (session-less) catalog with the session-scoped one: the session row wins
 * when it knows efforts, otherwise the full row (or its efforts) is kept; session-only ids are
 * appended. Codex rows still lacking efforts get orca-new's static catalog values.
 */
export function mergeHostModelCatalogs(
  agent: string,
  full: AgentSessionModelOption[],
  session: AgentSessionModelOption[]
): AgentSessionModelOption[] {
  const sessionById = new Map(session.map((m) => [m.id, m]))
  const out: AgentSessionModelOption[] = full.map((f) => {
    const s = sessionById.get(f.id)
    if (!s) return f
    if (hasEfforts(s) || !hasEfforts(f)) return { ...f, ...s }
    return { ...f, ...s, efforts: f.efforts, chatEfforts: f.chatEfforts, defaultEffort: f.defaultEffort, declaredDefaultEffort: f.declaredDefaultEffort, effortsKnown: undefined }
  })
  const seen = new Set(out.map((m) => m.id))
  for (const s of session) if (!seen.has(s.id)) out.push(s)
  const normalized = out.map((m) => {
    if (m.effortsKnown === undefined && 'effortsKnown' in m) {
      const { effortsKnown: _k, ...rest } = m
      return rest
    }
    return m
  })
  return agent === 'codex' ? normalized.map(codexStaticFill) : normalized
}

export function deriveEffortState(
  model: AgentSessionModelOption | undefined | null,
  surface: 'chat' | 'terminal' = 'chat'
): EffortState {
  const known = !!model && model.effortsKnown !== false
  const choices = getEffortsForModel(model, surface)
  const candidates = [model?.defaultEffort, model?.declaredDefaultEffort]
  const defaultEffort = candidates.find(
    (c): c is string => typeof c === 'string' && choices.some((x) => x.id === c)
  )
  return {
    choices,
    known,
    ...(defaultEffort ? { defaultEffort } : {}),
    unavailable: choices.length === 0
  }
}
