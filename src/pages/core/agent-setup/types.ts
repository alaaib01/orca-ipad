// Result shapes of the ai-setup backend (host-helper/aisetup_helper.py) and pure helpers for the Agent Setup page.

export type FileKind = 'doc' | 'rule' | 'skill' | 'hook' | 'config' | 'other'

export interface SetFile {
  path: string
  size: number
  kind: FileKind
}

export interface SkillInfo {
  name: string
  set: string
  path: string
  skillFile: string
  title: string
  description: string
  disableModelInvocation: boolean
  defaultMode: SkillMode | null
  catalogOrigin: string | null
  fileCount: number
  problems: string[]
}

export type SkillMode = 'auto' | 'name-only' | 'explicit-only'
export const SKILL_MODES: SkillMode[] = ['auto', 'name-only', 'explicit-only']

export interface RuleSetDecl {
  name: string
  description?: string
  extends?: string
  global?: boolean
  [key: string]: unknown
}

export interface RuleSetInfo extends RuleSetDecl {
  folder: string
  exists: boolean
  files: SetFile[]
  skills: SkillInfo[]
  assignedTo: string[]
  extendedBy: string[]
}

export interface AssignmentDecl {
  workspace?: string
  project?: string
  path: string
  sets: string[]
  card?: string
  [key: string]: unknown
}

export interface AssignmentInfo extends AssignmentDecl {
  exists: boolean
  installed: boolean
  entries: number
  installedAt?: number
}

export interface RuleSetsConfig {
  sets: RuleSetDecl[]
  retire?: string[]
  localHosts?: string[]
  ignoredPaths?: string[]
  assignments: AssignmentDecl[]
  [key: string]: unknown
}

export interface SkillCatalog {
  version?: number
  modes?: Record<string, string>
  skills: Record<string, { origin?: string; defaultMode?: SkillMode; [key: string]: unknown }>
  globalCore?: string[]
  groups?: Record<string, { description?: string; skills?: string[]; [key: string]: unknown }>
  [key: string]: unknown
}

export interface ManifestInfo {
  manifest: string
  target: string | null
  entries: number
  installedAt: number
  exists: boolean
}

export interface HookScript {
  name: string
  path: string
  size: number
  doc: string
}

export interface HookWiring {
  harness: string
  event: string
  matcher: string
  script: string
  args?: string
  timeout?: number
}

export interface Overview {
  config: RuleSetsConfig
  configSha: string
  catalog: SkillCatalog
  catalogSha: string
  sets: RuleSetInfo[]
  orphanFolders: string[]
  assignments: AssignmentInfo[]
  manifests: ManifestInfo[]
  topDocs: SetFile[]
  skillProblems: string[]
  hooks: { scripts: HookScript[]; wiring: HookWiring[] }
}

/** A draft path that differs from the latest release: A(dded), M(odified) or D(eleted). */
export interface GitFile {
  path: string
  status: string
}

export interface ReleaseInfo {
  id: number
  message: string
  author: string
  createdAt: string
  files: number
}

/** Where the Postgres store stands (`store` in the backend's status). */
export interface StoreStatus {
  /** The ai_setup tables exist (the owner ran `aisetup_helper.py migrate`). */
  migrated: boolean
  /** The store holds ai-setup content (a draft or a release). */
  imported: boolean
  draftRev: number
  draftFiles: number
  /** The latest release. */
  release: ReleaseInfo | null
  /** Unpublished draft changes against the latest release. */
  files: GitFile[]
  /** The release the agent homes were last installed from. */
  installedRelease: number | null
  /** Set when the database could not be reached. */
  error: string | null
  /** The database the backend uses (host:port/database). */
  location: string
}

export interface SwitchSupport {
  sourcePatched: boolean | null
  installedPatched: boolean | null
  sourceFile: string
  installedFile: string
}

export interface HelperStatus {
  helperVersion: string
  root: string
  python: string
  platform: string
  user: string
  home: string
  store: StoreStatus
  /** Where ~/.local/share/ai-setup/source points (the installed release folder). */
  sourceLink: string | null
  installed: { global: boolean; hooksDir: boolean; repoManifests: number }
  switchSupport: SwitchSupport
  switchFile: string
  service: { installed: boolean; running: boolean; version: string | null; kind: string }
}

export interface RuleInfo {
  id: string
  summary: string
  enforcedBy: string[]
  hard: boolean
  override: string
  agents: Record<string, string>
  switchable: 'full' | 'partial' | 'none'
  notSwitchableBy: string[]
}

export interface RuleSwitches {
  version: number
  off: string[]
  projects: Record<string, string[]>
  updatedAt?: string | null
}

export interface RulesResult {
  rules: RuleInfo[]
  switches: RuleSwitches
  support: SwitchSupport
  switchFile: string
}

export interface RunResult {
  argv: string[]
  code: number | null
  timedOut: boolean
  output: string
  durationMs: number
}

export interface BlockRow {
  at?: string
  rule: string
  harness?: string
  workspace: string
}

// ---------------------------------------------------------------------------
// pure helpers (unit tested)
// ---------------------------------------------------------------------------

export const SKILL_PREFIXES = ['Use when ', 'Use before ', 'Use only when ']
export const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/

/** Mirrors ai-setup scripts/test_skills.py: a one-line trigger, at most 100 chars, name + description at most 130. */
export function skillDescriptionProblems(name: string, description: string): string[] {
  const problems: string[] = []
  if (!NAME_PATTERN.test(name)) problems.push('Name: lowercase letters, digits and dashes')
  const text = description.trim()
  if (!text) {
    problems.push('A description is required')
    return problems
  }
  if (!SKILL_PREFIXES.some((p) => text.startsWith(p))) {
    problems.push("Start with 'Use when', 'Use before' or 'Use only when'")
  }
  if (text.length > 100) problems.push(`${text.length}/100 characters`)
  if (name.length + text.length > 130) problems.push(`Name + description ${name.length + text.length}/130 characters`)
  return problems
}

/** Insert or replace the assignment for `path`, keeping the order of the others. */
export function upsertAssignment(config: RuleSetsConfig, next: AssignmentDecl): RuleSetsConfig {
  const assignments = config.assignments ?? []
  const index = assignments.findIndex((a) => a.path === next.path)
  const cleaned: AssignmentDecl = { ...next }
  if (!cleaned.card?.trim()) delete cleaned.card
  const updated =
    index >= 0
      ? assignments.map((a, i) => (i === index ? { ...a, ...cleaned, ...(cleaned.card ? {} : { card: undefined }) } : a))
      : [...assignments, cleaned]
  return { ...config, assignments: updated.map(stripUndefined) }
}

export function removeAssignment(config: RuleSetsConfig, path: string): RuleSetsConfig {
  return { ...config, assignments: (config.assignments ?? []).filter((a) => a.path !== path) }
}

export function updateRuleSet(config: RuleSetsConfig, name: string, patch: Partial<RuleSetDecl>): RuleSetsConfig {
  return {
    ...config,
    sets: config.sets.map((s) => (s.name === name ? stripUndefined({ ...s, ...patch }) : s))
  }
}

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  const out = { ...value }
  for (const key of Object.keys(out)) {
    if (out[key] === undefined || out[key] === false || out[key] === '') {
      if (key !== 'sets') delete out[key]
    }
  }
  return out
}

/** Every set a set brings in through `extends`, nearest first (cycle-safe). */
export function expandSets(config: RuleSetsConfig, names: string[]): string[] {
  const byName = new Map(config.sets.map((s) => [s.name, s]))
  const out: string[] = []
  const visit = (name: string) => {
    if (out.includes(name)) return
    out.push(name)
    const parent = byName.get(name)?.extends
    if (parent) visit(parent)
  }
  names.forEach(visit)
  return out
}

/** Whether a rule is off for a repo: switched off everywhere, or for that repo (or a folder containing it). */
export function ruleOffFor(switches: RuleSwitches, rule: string, repo?: string | null): 'global' | 'repo' | null {
  if (switches.off.includes(rule)) return 'global'
  if (repo) {
    for (const [key, rules] of Object.entries(switches.projects)) {
      if (rules.includes(rule) && (repo === key || repo.startsWith(`${key.replace(/\/+$/, '')}/`))) return 'repo'
    }
  }
  return null
}

export function changeLabel(code: string): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  const c = code.trim()
  if (c === 'A') return { label: 'added', tone: 'success' }
  if (c === 'D') return { label: 'deleted', tone: 'danger' }
  if (c === 'M') return { label: 'modified', tone: 'warning' }
  return { label: c || 'changed', tone: 'neutral' }
}

/** A Conventional Commit style release message from the changed paths (the user can edit it). */
export function suggestReleaseMessage(files: GitFile[]): string {
  if (files.length === 0) return ''
  const scopes = new Set<string>()
  let kind: 'feat' | 'fix' | 'chore' | 'docs' = 'chore'
  for (const f of files) {
    const parts = f.path.split('/')
    if (parts[0] === 'rule-sets') {
      if (parts.includes('skills')) scopes.add('skills')
      else if (parts.includes('hooks')) scopes.add('hooks')
      else if (parts[1]?.endsWith('.json')) scopes.add('config')
      else scopes.add('rules')
    } else if (parts[0] === 'scripts') scopes.add('install')
    else scopes.add('docs')
    if (f.status.trim() === 'A') kind = 'feat'
  }
  if (kind !== 'feat' && [...scopes].every((s) => s === 'docs' || s === 'rules')) kind = 'docs'
  const scope = [...scopes].sort().join(',')
  const names = files.slice(0, 3).map((f) => f.path.split('/').filter((p) => p && p !== 'SKILL.md').pop())
  return `${kind}(${scope}): update ${names.join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export function relativeTime(ms: number | undefined, now = Date.now()): string {
  if (!ms) return 'never'
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
