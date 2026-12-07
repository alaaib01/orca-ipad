export interface AgentTerminalLaunchOptions {
  model?: string
  effort?: string
  mode?: string
  prompt?: string
  promptDelivery?: 'auto-submit' | 'draft'
  agentArgs?: string | null
  extraAgentArgs?: string
}

export interface ResumeProviderSession {
  key: 'session_id' | 'conversation_id'
  id: string
  transcriptPath?: string
  effort?: string
  ompResumeFilePath?: string
}

export const TUI_AGENT_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  'claude-agent-teams': 'Claude Agent Teams',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  opencode2: 'OpenCode 2',
  cursor: 'Cursor Agent',
  copilot: 'GitHub Copilot',
  aider: 'Aider',
  pi: 'Pi Agent',
  omp: 'OMP',
  antigravity: 'Antigravity CLI',
  kimi: 'Kimi CLI',
  grok: 'Grok CLI',
  droid: 'Droid',
  devin: 'Devin',
  kiro: 'Kiro',
  hermes: 'Hermes',
  qoder: 'Qoder',
  'qwen-code': 'Qwen Code',
  'mimo-code': 'MiMo Code',
  openclaude: 'OpenClaude',
  muse: 'Muse',
  zcode: 'ZCode',
  dsh: 'DSH',
  jcode: 'JCode'
}

export const FALLBACK_TUI_AGENTS = [
  'claude',
  'codex',
  'gemini',
  'opencode',
  'cursor',
  'copilot',
  'aider'
] as const

export function formatTuiAgentLabel(agentId: string): string {
  return (
    TUI_AGENT_LABELS[agentId] ||
    agentId
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  )
}

export function providerSessionKeyForAgent(agentId: string): 'session_id' | 'conversation_id' {
  return agentId === 'cursor' || agentId === 'antigravity' ? 'conversation_id' : 'session_id'
}
