export type AgentSetupTab =
  | 'overview'
  | 'coverage'
  | 'sets'
  | 'skills'
  | 'repos'
  | 'rules'
  | 'hooks'
  | 'publish'
  | 'activity'
  | 'helper'

export const AGENT_SETUP_TABS: Array<{ value: AgentSetupTab; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'coverage', label: 'Coverage' },
  { value: 'sets', label: 'Rule sets' },
  { value: 'skills', label: 'Skills' },
  { value: 'repos', label: 'Repos' },
  { value: 'rules', label: 'Hard rules' },
  { value: 'hooks', label: 'Hooks' },
  { value: 'publish', label: 'Releases' },
  { value: 'activity', label: 'Blocks' },
  { value: 'helper', label: 'Backend' }
]

export const AGENT_SETUP_TAB_STORAGE_KEY = 'orca.agentSetup.tab'

/** A stored tab value, or null when it is not one of the tabs. */
export function parseAgentSetupTab(raw: string | null | undefined): AgentSetupTab | null {
  return AGENT_SETUP_TABS.find((t) => t.value === raw)?.value ?? null
}

export function loadAgentSetupTab(): AgentSetupTab {
  if (typeof localStorage === 'undefined') return 'overview'
  try {
    return parseAgentSetupTab(localStorage.getItem(AGENT_SETUP_TAB_STORAGE_KEY)) ?? 'overview'
  } catch {
    return 'overview'
  }
}

export function saveAgentSetupTab(tab: AgentSetupTab): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(AGENT_SETUP_TAB_STORAGE_KEY, tab)
  } catch {
    // Storage may be full or blocked: the tab simply is not remembered.
  }
}
