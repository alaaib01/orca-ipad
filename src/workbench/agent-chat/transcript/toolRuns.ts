import type { ProjectedToolCall } from '../types'

/** Pure tool-run logic: classification, header sentence and per-call line labels (mirrors orca-new wording). */

export type ToolCategory =
  | 'read'
  | 'search'
  | 'listFiles'
  | 'command'
  | 'fileChange'
  | 'webSearch'
  | 'mcp'
  | 'subAgent'
  | 'todoList'
  | 'other'

const COMMAND_TOOLS = new Set([
  'bash',
  'shell',
  'powershell',
  'terminal',
  'execute',
  'exec',
  'local_shell',
  'run_command',
  'run_commands',
  'run_shell_command',
  'shell_command',
  'exec_command',
  'run_terminal_cmd',
  'run_terminal_command'
])
const EDIT_TOOLS = new Set([
  'edit',
  'multiedit',
  'write',
  'str_replace',
  'apply_patch',
  'diff',
  'notebookedit'
])
const WORD_CATEGORY: Record<string, ToolCategory> = {
  read: 'read',
  search: 'search',
  grep: 'search',
  glob: 'search',
  list: 'listFiles',
  ls: 'listFiles',
  task: 'subAgent',
  agent: 'subAgent',
  subagent: 'subAgent',
  webfetch: 'webSearch',
  websearch: 'webSearch',
  web_search: 'webSearch',
  'web search': 'webSearch',
  todowrite: 'todoList',
  update_plan: 'todoList'
}

type ClassifiableCall = Pick<ProjectedToolCall, 'name' | 'mcpIdentity'>

export function toolCategory(call: ClassifiableCall): ToolCategory {
  const word = call.name.trim().toLowerCase()
  if (call.mcpIdentity || word.startsWith('mcp__')) return 'mcp'
  if (COMMAND_TOOLS.has(word)) return 'command'
  return WORD_CATEGORY[word] ?? (EDIT_TOOLS.has(word) ? 'fileChange' : 'other')
}

const SETTLED: Record<ToolCategory, [string, (n: number) => string]> = {
  read: ['Read 1 file', (n) => `Read ${n} files`],
  search: ['Searched 1 time', (n) => `Searched ${n} times`],
  listFiles: ['Listed 1 directory', (n) => `Listed ${n} directories`],
  command: ['Ran 1 command', (n) => `Ran ${n} commands`],
  fileChange: ['Edited 1 file', (n) => `Edited ${n} files`],
  webSearch: ['Searched the web', (n) => `Searched the web ${n} times`],
  mcp: ['Used 1 integration', (n) => `Used ${n} integrations`],
  subAgent: ['Ran 1 agent', (n) => `Ran ${n} agents`],
  todoList: ['Updated the plan', (n) => `Updated the plan ${n} times`],
  other: ['Used 1 tool', (n) => `Used ${n} tools`]
}
const LIVE: Record<ToolCategory, [string, (n: number) => string]> = {
  read: ['Reading 1 file', (n) => `Reading ${n} files`],
  search: ['Searching 1 time', (n) => `Searching ${n} times`],
  listFiles: ['Listing 1 directory', (n) => `Listing ${n} directories`],
  command: ['Running 1 command', (n) => `Running ${n} commands`],
  fileChange: ['Editing 1 file', (n) => `Editing ${n} files`],
  webSearch: ['Searching the web', (n) => `Searching the web ${n} times`],
  mcp: ['Using 1 integration', (n) => `Using ${n} integrations`],
  subAgent: ['Running 1 agent', (n) => `Running ${n} agents`],
  todoList: ['Updating the plan', (n) => `Updating the plan ${n} times`],
  other: ['Using 1 tool', (n) => `Using ${n} tools`]
}

export interface ToolRunClause {
  category: ToolCategory
  count: number
}

/** Categories in first-use order so the sentence follows the work, not count ranking. */
export function toolRunClauses(calls: readonly ClassifiableCall[]): ToolRunClause[] {
  const counts = new Map<ToolCategory, number>()
  for (const call of calls) {
    const c = toolCategory(call)
    counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  return [...counts].map(([category, count]) => ({ category, count }))
}

export function joinClauses(clauses: readonly string[]): string {
  const parts = clauses.map((c, i) => (i === 0 || !c ? c : c.charAt(0).toLowerCase() + c.slice(1)))
  if (parts.length <= 1) return parts[0] ?? ''
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

/** Header sentence for a run: past tense settled, present tense (live) while any call runs. */
export function toolRunSentence(calls: readonly ProjectedToolCall[], live: boolean): string {
  if (calls.length === 0) return ''
  const table = live ? LIVE : SETTLED
  return joinClauses(
    toolRunClauses(calls).map(({ category, count }) => {
      const [one, many] = table[category]
      return count === 1 ? one : many(count)
    })
  )
}

export interface ToolRunSummary {
  total: number
  running: number
  failed: number
  interrupted: number
  sentence: string
  live: boolean
}

/** A call that settled without completing normally (host marks it via endedAs). */
export function isInterruptedCall(call: ProjectedToolCall): boolean {
  return call.state !== 'running' && isInterruptedEnd(call.endedAs)
}

function isInterruptedEnd(endedAs: string | undefined): boolean {
  return endedAs === 'interrupted' || endedAs === 'cancelled' || endedAs === 'canceled'
}

export function summarizeToolRun(calls: readonly ProjectedToolCall[]): ToolRunSummary {
  const running = calls.filter((c) => c.state === 'running').length
  const interrupted = calls.filter(isInterruptedCall).length
  const failed = calls.filter((c) => c.state === 'failed' && !isInterruptedCall(c)).length
  const live = running > 0
  return {
    total: calls.length,
    running,
    failed,
    interrupted,
    live,
    sentence: toolRunSentence(calls, live)
  }
}

/** "2 failed · 1 interrupted" or '' when clean. */
export function toolRunOutcomeText(summary: Pick<ToolRunSummary, 'failed' | 'interrupted'>): string {
  const parts: string[] = []
  if (summary.failed > 0) parts.push(`${summary.failed} failed`)
  if (summary.interrupted > 0) parts.push(`${summary.interrupted} interrupted`)
  return parts.join(' · ')
}

/* ------------------------------- Call lines ------------------------------- */

const PATH_KEYS = ['file_path', 'filePath', 'path', 'notebook_path', 'target_file']

function inputRecord(input: unknown): Record<string, unknown> | null {
  return input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : null
}

function firstString(o: Record<string, unknown> | null, keys: string[]): string {
  if (!o) return ''
  for (const k of keys) {
    const v = o[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

export interface ToolLineLabel {
  verb: string
  target: string
}

const LINE_VERBS: Record<ToolCategory, [string, string, string]> = {
  // [running, settled, failed]
  read: ['Reading', 'Read', 'Tried to read'],
  search: ['Searching', 'Searched', 'Tried to search'],
  listFiles: ['Listing', 'Listed', 'Tried to list'],
  command: ['Running', 'Ran', 'Ran'],
  fileChange: ['Editing', 'Edited', 'Tried to edit'],
  webSearch: ['Searching the web', 'Searched the web', 'Tried to search the web'],
  mcp: ['Calling', 'Called', 'Tried to call'],
  subAgent: ['Running', 'Ran', 'Ran'],
  todoList: ['Updating', 'Updated', 'Tried to update'],
  other: ['Using', 'Used', 'Tried to use']
}

function trimTarget(s: string, max = 120): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** One line per call: verb in the right tense plus a short target (command, path, query, MCP tool). */
export function toolLineLabel(call: ProjectedToolCall): ToolLineLabel {
  const category = toolCategory(call)
  const [running, settled, failed] = LINE_VERBS[category]
  const verb = call.state === 'running' ? running : call.state === 'failed' ? failed : settled
  const o = inputRecord(call.input)
  let target = ''
  switch (category) {
    case 'command':
      target = typeof call.input === 'string' ? call.input : firstString(o, ['command', 'cmd'])
      break
    case 'read':
    case 'fileChange':
    case 'listFiles':
      target = firstString(o, PATH_KEYS) || firstString(o, ['pattern'])
      if (!target && call.editPatch?.filePath) target = call.editPatch.filePath
      break
    case 'search':
      target = firstString(o, ['pattern', 'query', 'path'])
      break
    case 'webSearch':
      target = firstString(o, ['query', 'url'])
      break
    case 'mcp':
      target = call.mcpIdentity
        ? `${call.mcpIdentity.server} · ${call.mcpIdentity.tool}`
        : call.name.replace(/^mcp__/, '').replace(/__/g, ' · ')
      break
    case 'subAgent':
      target = firstString(o, ['description', 'prompt'])
      break
    case 'todoList':
      target = ''
      break
    default:
      target = call.name
      if (typeof call.input === 'string') target = `${call.name} ${call.input}`
      else {
        const hint = firstString(o, [...PATH_KEYS, 'command', 'pattern', 'query', 'url', 'description'])
        if (hint) target = `${call.name} ${hint}`
      }
  }
  return { verb, target: trimTarget(target) }
}

/** "820ms", "1.2s", "1m 5s"; '' for missing or negative. */
export function formatToolDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  return `${min}m ${Math.round(sec % 60)}s`
}
