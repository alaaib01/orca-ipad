// Result shapes of the ai-setup backend (host-helper/aisetup_helper.py) and pure helpers for the Agent Setup page.

import type { AgentSetupTab } from './AgentSetupTabs'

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
  /** Release the repo was installed from (install ledger); null = unknown. Absent on an old backend. */
  installedRelease?: number | null
  /** The assignment is in the latest release's rule-sets.json with the same sets and card. Absent on an old backend. */
  published?: boolean
}

/** A repo install manifest whose target is not assigned. */
export interface OrphanInstall {
  target: string
  entries: number
  installedAt: number
  installedRelease: number | null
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
  /** Absent on an old backend. */
  orphanInstalls?: OrphanInstall[]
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
  installed: { global: boolean; hooksDir: boolean; repoManifests: number; globalRelease?: number | null }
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

export type CoverageStatus = 'enforced' | 'stale' | 'drift' | 'not-installed' | 'unassigned' | 'orphan' | 'missing'
export type CoverageFix = 'assign' | 'install' | 'reinstall' | 'uninstall' | 'repair-worktrees'

export interface CoverageRepo {
  path: string
  /** Main checkout (== path unless kind is 'worktree'). */
  mainPath: string
  kind: 'main' | 'worktree' | 'folder' | 'missing'
  assignment: { path: string; sets: string[] } | null
  /** parent = an assignment of a folder that contains mainPath. */
  assignedVia: 'exact' | 'parent' | null
  installed: boolean
  installedAt: number | null
  installedRelease: number | null
  entries: number
  files: { agents: boolean; claude: boolean; hooks: boolean }
  drift: { missing: string[]; modified: string[] }
  mirror: { missing: string[] } | null
  orcaUtil: boolean
  status: CoverageStatus
  issues: string[]
  fixes: CoverageFix[]
}

export interface Coverage {
  scannedAt: string
  latestRelease: number | null
  global: { installed: boolean; release: number | null; stale: boolean; claudeHooks: boolean; codexHooks: boolean; hooksDir: boolean }
  repos: CoverageRepo[]
  summary: { total: number; enforced: number; attention: number; byStatus: Record<CoverageStatus, number> }
}

export interface JournalEntry {
  at: string
  op: string
  ok: boolean
  user: string
  summary: string
  error?: string
}

export interface CompareResult {
  from: number
  to: number
  files: GitFile[]
  diff: string
}

export const COVERAGE_STATUSES: CoverageStatus[] = ['enforced', 'stale', 'drift', 'not-installed', 'unassigned', 'orphan', 'missing']

// ---------------------------------------------------------------------------
// pure helpers (unit tested)
// ---------------------------------------------------------------------------

export type Tone = 'success' | 'warning' | 'danger' | 'neutral'

export function coverageTone(status: CoverageStatus): Tone {
  if (status === 'enforced') return 'success'
  if (status === 'stale' || status === 'drift' || status === 'not-installed') return 'warning'
  if (status === 'unassigned' || status === 'orphan') return 'danger'
  return 'neutral'
}

/** A repo count for one status, tolerant of a missing or partial summary. */
export function coverageCount(coverage: Coverage | null | undefined, status: CoverageStatus): number {
  return coverage?.summary?.byStatus?.[status] ?? 0
}

export interface CoverageGroup {
  mainPath: string
  /** The main checkout's own row; null when only its worktrees were scanned. */
  main: CoverageRepo | null
  worktrees: CoverageRepo[]
}

/** Group scan rows by main checkout (main first, then its worktrees), keeping the backend's order. */
export function groupCoverage(repos: CoverageRepo[]): CoverageGroup[] {
  const groups = new Map<string, CoverageGroup>()
  for (const repo of repos) {
    let group = groups.get(repo.mainPath)
    if (!group) {
      group = { mainPath: repo.mainPath, main: null, worktrees: [] }
      groups.set(repo.mainPath, group)
    }
    if (repo.kind === 'worktree') group.worktrees.push(repo)
    else if (repo.path === repo.mainPath) group.main = repo
    else group.worktrees.push(repo)
  }
  return [...groups.values()]
}

/** Rows matching a status filter and a text query (path, status, sets, issues). */
export function filterCoverage(repos: CoverageRepo[], status: CoverageStatus | 'all', query: string): CoverageRepo[] {
  const q = query.trim().toLowerCase()
  return repos.filter((r) => {
    if (status !== 'all' && r.status !== status) return false
    if (!q) return true
    const hay = [r.path, r.mainPath, r.status, r.kind, ...(r.assignment?.sets ?? []), ...r.issues].join('\n').toLowerCase()
    return hay.includes(q)
  })
}

/**
 * Filtered rows regrouped by main checkout. A group is kept when any of its rows matches; a worktree match keeps its
 * main row (as context) so the indentation still reads.
 */
export function groupFilteredCoverage(repos: CoverageRepo[], status: CoverageStatus | 'all', query: string): CoverageGroup[] {
  const keep = new Set(filterCoverage(repos, status, query).map((r) => r.path))
  const out: CoverageGroup[] = []
  for (const g of groupCoverage(repos)) {
    const worktrees = g.worktrees.filter((w) => keep.has(w.path))
    const mainKept = g.main ? keep.has(g.main.path) : false
    if (mainKept || worktrees.length) out.push({ ...g, worktrees })
  }
  return out
}

/** Absolute folders to scan for coverage: every repo (except the backend home) and every non-archived worktree. */
export function collectScanPaths(
  repos: Array<{ path?: string | null }>,
  worktrees: Array<{ path?: string | null; archived?: boolean; isArchived?: boolean }>,
  backendPath: string | null,
  limit = 1000
): string[] {
  const home = backendPath?.replace(/\/+$/, '') ?? null
  const seen = new Set<string>()
  const add = (raw: string | null | undefined) => {
    if (!raw || !raw.startsWith('/')) return
    const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw
    if (home && path === home) return
    seen.add(path)
  }
  for (const r of repos) add(r.path)
  for (const w of worktrees) if (!w.archived && !w.isArchived) add(w.path)
  return [...seen].sort().slice(0, limit)
}

export type AttentionTone = 'danger' | 'warning' | 'info'

export interface AttentionItem {
  id: string
  tone: AttentionTone
  title: string
  detail?: string
  action?: { label: string; tab?: AgentSetupTab; job?: { title: string; op: string; params: Record<string, unknown> } }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What needs the user's attention, most severe first. Every input except `status` may be missing (old backend, not loaded). */
export function attentionItems(
  status: HelperStatus | null | undefined,
  overview: Overview | null | undefined,
  rules: RulesResult | null | undefined,
  coverage: Coverage | null | undefined
): AttentionItem[] {
  const items: AttentionItem[] = []
  const latest = status?.store.release?.id ?? coverage?.latestRelease ?? null
  const installGlobal = { title: 'Install global', op: 'setup.run', params: { action: 'install', scope: 'global' } }

  const draft = status?.store.files.length ?? 0
  if (draft > 0) {
    items.push({
      id: 'draft',
      tone: 'warning',
      title: `${plural(draft, 'unpublished draft change')}`,
      detail: 'Installs run from the latest release, so these changes enforce nothing until published.',
      action: { label: 'Review & publish', tab: 'publish' }
    })
  }

  const globalInstalled = coverage?.global ? coverage.global.installed : status?.installed.global
  const globalRelease = coverage?.global ? coverage.global.release : (status?.installed.globalRelease ?? null)
  if (status && globalInstalled === false) {
    items.push({
      id: 'global-missing',
      tone: 'danger',
      title: 'Global install is missing',
      detail: 'Agent homes, guard hooks and orca-util are not installed.',
      action: { label: 'Install global', job: installGlobal }
    })
  } else if (globalInstalled && (coverage?.global.stale || (latest !== null && globalRelease !== null && globalRelease < latest))) {
    items.push({
      id: 'global-stale',
      tone: 'warning',
      title: `Global install is older than the latest release${globalRelease !== null && latest !== null ? ` (#${globalRelease} < #${latest})` : ''}`,
      action: { label: 'Install global', job: installGlobal }
    })
  }

  const notInstalled = (overview?.assignments ?? []).filter((a) => a.exists && !a.installed)
  if (notInstalled.length) {
    items.push({
      id: 'not-installed',
      tone: 'warning',
      title: `${plural(notInstalled.length, 'assigned repo')} not installed`,
      detail: notInstalled.map((a) => a.project ?? a.path.split('/').pop() ?? a.path).slice(0, 5).join(', '),
      action: { label: 'Open coverage', tab: 'coverage' }
    })
  }

  const orphans = overview?.orphanInstalls?.length ?? coverageCount(coverage, 'orphan')
  if (orphans > 0) {
    items.push({
      id: 'orphans',
      tone: 'danger',
      title: `${plural(orphans, 'install')} without an assignment`,
      detail: 'The repo carries ai-setup files but no rule sets are assigned to it.',
      action: { label: 'Open coverage', tab: 'coverage' }
    })
  }

  const unassigned = coverageCount(coverage, 'unassigned')
  if (unassigned > 0) {
    items.push({
      id: 'unassigned',
      tone: 'danger',
      title: `${plural(unassigned, 'Orca repo')} without rule sets`,
      detail: 'Agents there run without the repo rules and session card.',
      action: { label: 'Assign rule sets', tab: 'repos' }
    })
  }

  const drift = coverageCount(coverage, 'drift')
  if (drift > 0) {
    items.push({
      id: 'drift',
      tone: 'warning',
      title: `${plural(drift, 'repo')} with drift between install and disk`,
      detail: 'Installed files are missing or modified, or a worktree lacks the files of its main checkout.',
      action: { label: 'Open coverage', tab: 'coverage' }
    })
  }

  const stale = coverageCount(coverage, 'stale')
  if (stale > 0) {
    items.push({
      id: 'stale',
      tone: 'warning',
      title: `${plural(stale, 'repo install')} older than release #${latest ?? '?'}`,
      action: { label: 'Open coverage', tab: 'coverage' }
    })
  }

  const missing = coverageCount(coverage, 'missing')
  if (missing > 0) {
    items.push({
      id: 'missing',
      tone: 'info',
      title: `${plural(missing, 'assigned folder')} missing on the host`,
      action: { label: 'Open coverage', tab: 'coverage' }
    })
  }

  if (rules) {
    const off = new Set<string>(rules.switches.off)
    for (const list of Object.values(rules.switches.projects)) for (const id of list) off.add(id)
    const hard = new Set(rules.rules.filter((r) => r.hard).map((r) => r.id))
    const hardOff = [...off].filter((id) => hard.has(id))
    const otherOff = [...off].filter((id) => !hard.has(id))
    if (hardOff.length) {
      items.push({
        id: 'hard-off',
        tone: 'danger',
        title: `${plural(hardOff.length, 'hard rule')} switched off`,
        detail: hardOff.join(', '),
        action: { label: 'Open hard rules', tab: 'rules' }
      })
    }
    if (otherOff.length) {
      items.push({
        id: 'rules-off',
        tone: 'warning',
        title: `${plural(otherOff.length, 'rule')} switched off`,
        detail: otherOff.join(', '),
        action: { label: 'Open hard rules', tab: 'rules' }
      })
    }
    if (!rules.support.sourcePatched || !rules.support.installedPatched) {
      items.push({
        id: 'switch-support',
        tone: 'info',
        title: 'Rule switch support is not ready',
        detail: 'Switches are saved but have no effect until the source and the installed hooks have the check.',
        action: { label: 'Open hard rules', tab: 'rules' }
      })
    }
  }

  const problems = [...(overview?.skillProblems ?? []), ...(overview?.orphanFolders ?? []).map((o) => `${o}: folder not declared`)]
  if (problems.length) {
    items.push({
      id: 'config-problems',
      tone: 'warning',
      title: `${plural(problems.length, 'skill or config problem')}`,
      detail: problems.slice(0, 3).join(' · '),
      action: { label: 'Open skills', tab: (overview?.skillProblems.length ?? 0) > 0 ? 'skills' : 'sets' }
    })
  }

  const rank: Record<AttentionTone, number> = { danger: 0, warning: 1, info: 2 }
  return items.map((item, index) => ({ item, index })).sort((a, b) => rank[a.item.tone] - rank[b.item.tone] || a.index - b.index).map((x) => x.item)
}

/** The Repos tab's "stale" test: installed from a release older than the latest one. */
export function isStaleRelease(installedRelease: number | null | undefined, latest: number | null | undefined): boolean {
  return typeof installedRelease === 'number' && typeof latest === 'number' && installedRelease < latest
}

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
