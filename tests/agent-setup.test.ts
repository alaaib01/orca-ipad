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
  changeLabel,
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
