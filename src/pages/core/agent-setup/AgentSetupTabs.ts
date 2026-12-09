export type AgentSetupTab =
  | 'overview'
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
  { value: 'sets', label: 'Rule sets' },
  { value: 'skills', label: 'Skills' },
  { value: 'repos', label: 'Repos' },
  { value: 'rules', label: 'Hard rules' },
  { value: 'hooks', label: 'Hooks' },
  { value: 'publish', label: 'Publish' },
  { value: 'activity', label: 'Blocks' },
  { value: 'helper', label: 'Host helper' }
]
