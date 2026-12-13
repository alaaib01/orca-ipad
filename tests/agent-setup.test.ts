import { describe, expect, it } from 'vitest'
import {
  BUNDLED_HELPER_SOURCE,
  BUNDLED_HELPER_VERSION,
  BUNDLED_STORE_SOURCE,
  backendHomeFor,
  compareVersions,
  guessUserHome,
  helperRunCommand,
  isDaemonFresh,
  makeHomeCommand,
  migrateCommand,
  newRequestId,
  parseHelperVersion,
  shellQuote
} from '../src/rpc/aiSetupHelper'
import {
  attentionItems,
  changeLabel,
  collectScanPaths,
  coverageTone,
  filterCoverage,
  groupCoverage,
  groupFilteredCoverage,
  isStaleRelease,
  expandSets,
  removeAssignment,
  ruleOffFor,
  skillDescriptionProblems,
  suggestReleaseMessage,
  updateRuleSet,
  upsertAssignment,
  type RuleSetsConfig
} from '../src/pages/core/agent-setup/types'
import { findAiSetupBackend } from '../src/pages/core/agent-setup/locate'
import { AGENT_SETUP_TABS, parseAgentSetupTab } from '../src/pages/core/agent-setup/AgentSetupTabs'
import { coverageRepo, sampleCoverage, sampleOverview, sampleRules, sampleStatus } from './support/aiSetupFixture'

const config: RuleSetsConfig = {
  sets: [
    { name: 'agent-core', description: 'core' },
    { name: 'global', description: 'g', global: true },
    { name: 'orca', extends: 'agent-core' },
    { name: 'team', extends: 'orca' }
  ],
  assignments: [
    { path: '/r/a', sets: ['agent-core'], card: 'hello' },
    { path: '/r/b', sets: ['orca'] }
  ]
}

describe('ai-setup backend transport', () => {
  it('ships the backend and its store with a version', () => {
    expect(BUNDLED_HELPER_SOURCE).toContain('def op_snapshot')
    expect(BUNDLED_STORE_SOURCE).toContain('class Store')
    expect(BUNDLED_HELPER_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(parseHelperVersion('x\nHELPER_VERSION = "2.3.4"\n')).toBe('2.3.4')
    expect(parseHelperVersion('nothing')).toBeNull()
  })

  it('builds quoted host commands for the backend home', () => {
    const id = newRequestId(1700000000000)
    expect(id).toMatch(/^1700000000000-[0-9a-f]{16}$/)
    const home = "/Users/my name/.local/state/ai-setup/app/"
    expect(helperRunCommand(home, id)).toBe(
      `python3 -B '/Users/my name/.local/state/ai-setup/app/bin/aisetup_helper.py' run ${id} --mailbox '/Users/my name/.local/state/ai-setup/app'; exit`
    )
    expect(makeHomeCommand(home)).toBe(`mkdir -p '/Users/my name/.local/state/ai-setup/app/bin'; exit`)
    expect(migrateCommand(home)).toContain(`'/Users/my name/.local/state/ai-setup/app/bin/aisetup_helper.py' migrate`)
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
    expect(() => helperRunCommand('/x', 'bad id; rm -rf /')).toThrow()
  })

  it('derives the backend home from the host user home', () => {
    expect(guessUserHome(['/Volumes/dev/x', '/Users/me/orca/workspaces/a'])).toBe('/Users/me')
    expect(guessUserHome(['/home/dev/src'])).toBe('/home/dev')
    expect(guessUserHome(['/Users/Shared/x', '/opt/x'])).toBeNull()
    expect(backendHomeFor('/Users/me/')).toBe('/Users/me/.local/state/ai-setup/app')
  })

  it('treats only a recent heartbeat as a running service', () => {
    expect(isDaemonFresh({ at: 1000 }, 5000)).toBe(true)
    expect(isDaemonFresh({ at: 1000 }, 20_000)).toBe(false)
    expect(isDaemonFresh(null)).toBe(false)
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0)
    expect(compareVersions('2.0', '2.0.0')).toBe(0)
  })
})

describe('agent setup model helpers', () => {
  it('validates skill triggers like ai-setup test_skills', () => {
    expect(skillDescriptionProblems('good-skill', 'Use when testing: do it')).toEqual([])
    expect(skillDescriptionProblems('Bad', 'Use when x')).toContain('Name: lowercase letters, digits and dashes')
    expect(skillDescriptionProblems('a', 'Testing things')[0]).toMatch(/Start with/)
    expect(skillDescriptionProblems('a', `Use when ${'x'.repeat(100)}`).some((p) => p.includes('/100'))).toBe(true)
  })

  it('upserts and removes assignments without touching the others', () => {
    const added = upsertAssignment(config, { path: '/r/c', sets: ['team'], workspace: 'w', project: 'c', card: '' })
    expect(added.assignments.map((a) => a.path)).toEqual(['/r/a', '/r/b', '/r/c'])
    expect(added.assignments[2]).toEqual({ path: '/r/c', sets: ['team'], workspace: 'w', project: 'c' })
    const changed = upsertAssignment(config, { path: '/r/a', sets: ['orca'], card: '' })
    expect(changed.assignments[0]).toEqual({ path: '/r/a', sets: ['orca'] })
    expect(removeAssignment(config, '/r/a').assignments.map((a) => a.path)).toEqual(['/r/b'])
  })

  it('edits a rule set and expands extends chains', () => {
    const next = updateRuleSet(config, 'orca', { description: 'Orca', extends: undefined, global: undefined })
    expect(next.sets[2]).toEqual({ name: 'orca', description: 'Orca' })
    expect(expandSets(config, ['team'])).toEqual(['team', 'orca', 'agent-core'])
  })

  it('resolves rule switches globally and per repo', () => {
    const switches = { version: 1, off: ['R-LOCK'], projects: { '/r/a': ['R-GIT'] } }
    expect(ruleOffFor(switches, 'R-LOCK')).toBe('global')
    expect(ruleOffFor(switches, 'R-GIT', '/r/a/sub')).toBe('repo')
    expect(ruleOffFor(switches, 'R-GIT', '/r/ab')).toBeNull()
  })

  it('suggests a release message and labels draft changes', () => {
    expect(suggestReleaseMessage([{ path: 'rule-sets/frontend/skills/x/SKILL.md', status: 'A' }])).toBe('feat(skills): update x')
    expect(suggestReleaseMessage([{ path: 'rule-sets/frontend/.ai/rules/FE-RULES.md', status: 'M' }])).toBe(
      'docs(rules): update FE-RULES.md'
    )
    expect(changeLabel('A').label).toBe('added')
    expect(changeLabel('D').tone).toBe('danger')
    expect(changeLabel('M').label).toBe('modified')
  })

  it('finds the backend project by its home path', () => {
    expect(
      findAiSetupBackend([
        { id: 'r1', name: 'ai-setup', path: '/Volumes/dev/ai-setup' },
        { id: 'r2', name: 'ai-setup', path: '/Users/me/.local/state/ai-setup/app/', kind: 'folder' }
      ])
    ).toEqual({ selector: 'path:/Users/me/.local/state/ai-setup/app', path: '/Users/me/.local/state/ai-setup/app' })
    expect(findAiSetupBackend([{ id: 'r3', name: 'x', path: '/Users/me/notes' }])).toBeNull()
  })
})

describe('coverage helpers', () => {
  it('maps statuses to tones', () => {
    expect(coverageTone('enforced')).toBe('success')
    expect(['stale', 'drift', 'not-installed'].map((s) => coverageTone(s as 'stale'))).toEqual(['warning', 'warning', 'warning'])
    expect(coverageTone('unassigned')).toBe('danger')
    expect(coverageTone('orphan')).toBe('danger')
    expect(coverageTone('missing')).toBe('neutral')
  })

  it('groups rows by main checkout with worktrees under their main', () => {
    const groups = groupCoverage(sampleCoverage().repos)
    expect(groups.map((g) => g.mainPath)).toEqual(['/r/app', '/r/old', '/r/new', '/r/free', '/r/orphan', '/r/gone'])
    expect(groups[0].main?.path).toBe('/r/app')
    expect(groups[0].worktrees.map((w) => w.path)).toEqual(['/r/app-wt'])
    // A worktree whose main was not scanned still forms a group, without a main row.
    const lone = groupCoverage([coverageRepo({ path: '/x/wt', mainPath: '/x/main', kind: 'worktree' })])
    expect(lone[0].main).toBeNull()
    expect(lone[0].worktrees).toHaveLength(1)
  })

  it('filters by status and text, keeping the main row for a matching worktree', () => {
    const repos = sampleCoverage().repos
    expect(filterCoverage(repos, 'stale', '').map((r) => r.path)).toEqual(['/r/old'])
    expect(filterCoverage(repos, 'all', 'CLAUDE.md').map((r) => r.path)).toEqual(['/r/app-wt'])
    expect(filterCoverage(repos, 'all', '  ').length).toBe(repos.length)
    const grouped = groupFilteredCoverage(repos, 'drift', '')
    expect(grouped).toHaveLength(1)
    expect(grouped[0].main?.path).toBe('/r/app')
    expect(grouped[0].worktrees.map((w) => w.path)).toEqual(['/r/app-wt'])
  })

  it('collects scan paths: repos and live worktrees, minus the backend home', () => {
    const paths = collectScanPaths(
      [{ path: '/r/a/' }, { path: '/h/.local/state/ai-setup/app' }, { path: '' }],
      [{ path: '/r/a-wt' }, { path: '/r/old-wt', archived: true }, { path: '/r/b-wt', isArchived: true }, { path: '/r/a' }],
      '/h/.local/state/ai-setup/app'
    )
    expect(paths).toEqual(['/r/a', '/r/a-wt'])
    expect(collectScanPaths([{ path: '/a' }, { path: '/b' }], [], null, 1)).toEqual(['/a'])
  })

  it('compares installed and latest releases', () => {
    expect(isStaleRelease(1, 2)).toBe(true)
    expect(isStaleRelease(2, 2)).toBe(false)
    expect(isStaleRelease(null, 2)).toBe(false)
  })

  it('validates a remembered tab against the tab list', () => {
    expect(parseAgentSetupTab('coverage')).toBe('coverage')
    expect(parseAgentSetupTab('nope')).toBeNull()
    expect(parseAgentSetupTab(null)).toBeNull()
    expect(AGENT_SETUP_TABS[1].value).toBe('coverage')
  })
})

describe('attentionItems', () => {
  const ids = (items: ReturnType<typeof attentionItems>) => items.map((i) => i.id)

  it('is empty when everything is enforced', () => {
    const coverage = { ...sampleCoverage(), repos: [coverageRepo({ path: '/r/ok' })] }
    coverage.global = { installed: true, release: 2, stale: false, claudeHooks: true, codexHooks: true, hooksDir: true }
    coverage.summary = {
      total: 1,
      enforced: 1,
      attention: 0,
      byStatus: { enforced: 1, stale: 0, drift: 0, 'not-installed': 0, unassigned: 0, orphan: 0, missing: 0 }
    }
    expect(attentionItems(sampleStatus(), sampleOverview(), sampleRules(), coverage)).toEqual([])
  })

  it('reports unpublished changes with a link to Releases', () => {
    const items = attentionItems(sampleStatus({ files: 3 }), sampleOverview(), sampleRules(), null)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'draft', tone: 'warning', title: '3 unpublished draft changes', action: { tab: 'publish' } })
    expect(attentionItems(sampleStatus({ files: 1 }), sampleOverview(), sampleRules(), null)[0].title).toBe('1 unpublished draft change')
  })

  it('offers the global install job when it is missing or older than the latest release', () => {
    const missing = attentionItems(sampleStatus({ installedGlobal: false }), sampleOverview(), sampleRules(), null)
    expect(missing[0]).toMatchObject({
      id: 'global-missing',
      tone: 'danger',
      action: { job: { op: 'setup.run', params: { action: 'install', scope: 'global' } } }
    })
    const stale = attentionItems(sampleStatus(), sampleOverview(), sampleRules(), { ...sampleCoverage(), repos: [] })
    expect(stale.find((i) => i.id === 'global-stale')?.title).toContain('#1 < #2')
    expect(stale.find((i) => i.id === 'global-stale')?.action?.job?.title).toBe('Install global')
  })

  it('summarises coverage problems, most severe first', () => {
    const items = attentionItems(sampleStatus(), sampleOverview({ orphanInstalls: [{ target: '/r/orphan', entries: 3, installedAt: 1, installedRelease: null }] }), sampleRules(), sampleCoverage())
    expect(ids(items)).toEqual(['orphans', 'unassigned', 'global-stale', 'drift', 'stale', 'missing'])
    expect(items.find((i) => i.id === 'unassigned')?.action?.tab).toBe('repos')
    expect(items.find((i) => i.id === 'stale')?.action?.tab).toBe('coverage')
    expect(items.find((i) => i.id === 'missing')?.tone).toBe('info')
  })

  it('reports assigned repos that are not installed', () => {
    const overview = sampleOverview({
      assignments: [
        { path: '/r/new', sets: ['agent-core'], project: 'new', exists: true, installed: false, entries: 0 },
        { path: '/r/gone', sets: ['agent-core'], exists: false, installed: false, entries: 0 },
        { path: '/r/ok', sets: ['agent-core'], exists: true, installed: true, entries: 4 }
      ]
    })
    const item = attentionItems(sampleStatus(), overview, sampleRules(), null).find((i) => i.id === 'not-installed')
    expect(item?.title).toBe('1 assigned repo not installed')
    expect(item?.detail).toBe('new')
  })

  it('treats a switched-off hard rule as danger and other switched-off rules as a warning', () => {
    const hard = attentionItems(sampleStatus(), sampleOverview(), sampleRules({ off: ['R-GIT'], projects: { '/r/a': ['R-CLEAN'] } }), null)
    expect(hard.find((i) => i.id === 'hard-off')).toMatchObject({ tone: 'danger', detail: 'R-GIT', action: { tab: 'rules' } })
    expect(hard.find((i) => i.id === 'rules-off')).toMatchObject({ tone: 'warning', detail: 'R-CLEAN', action: { tab: 'rules' } })
    expect(ids(hard)[0]).toBe('hard-off')
  })

  it('flags missing switch support and skill or config problems', () => {
    const items = attentionItems(
      sampleStatus(),
      sampleOverview({ skillProblems: ['demo: bad description'], orphanFolders: ['stray'] }),
      sampleRules({ patched: false }),
      null
    )
    expect(items.find((i) => i.id === 'switch-support')?.tone).toBe('info')
    const config = items.find((i) => i.id === 'config-problems')
    expect(config?.title).toBe('2 skill or config problems')
    expect(config?.action?.tab).toBe('skills')
  })

  it('tolerates an old backend without coverage, ledger or orphan data', () => {
    const status = sampleStatus()
    delete status.installed.globalRelease
    const overview = sampleOverview()
    delete overview.orphanInstalls
    expect(attentionItems(status, overview, null, undefined)).toEqual([])
    expect(attentionItems(null, null, null, null)).toEqual([])
  })
})
