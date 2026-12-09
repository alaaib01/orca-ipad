import { describe, expect, it } from 'vitest'
import {
  BUNDLED_HELPER_SOURCE,
  BUNDLED_HELPER_VERSION,
  compareVersions,
  helperRunCommand,
  isDaemonFresh,
  newRequestId,
  parseHelperVersion,
  shellQuote
} from '../src/rpc/aiSetupHelper'
import {
  expandSets,
  removeAssignment,
  ruleOffFor,
  skillDescriptionProblems,
  suggestCommitMessage,
  updateRuleSet,
  upsertAssignment,
  type RuleSetsConfig
} from '../src/pages/core/agent-setup/types'
import { findAiSetupWorktrees } from '../src/pages/core/agent-setup/locate'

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

describe('ai-setup helper transport', () => {
  it('ships the helper source with a version', () => {
    expect(BUNDLED_HELPER_SOURCE).toContain('def op_snapshot')
    expect(BUNDLED_HELPER_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(parseHelperVersion('x\nHELPER_VERSION = "2.3.4"\n')).toBe('2.3.4')
    expect(parseHelperVersion('nothing')).toBeNull()
  })

  it('builds a quoted, single-request terminal command', () => {
    const id = newRequestId(1700000000000)
    expect(id).toMatch(/^1700000000000-[0-9a-f]{16}$/)
    expect(helperRunCommand("/Volumes/my dev/ai-setup/", id)).toBe(
      `python3 -B '/Volumes/my dev/ai-setup/.orca-app/bin/aisetup_helper.py' run ${id} --mailbox '/Volumes/my dev/ai-setup/.orca-app'; exit`
    )
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
    expect(() => helperRunCommand('/x', 'bad id; rm -rf /')).toThrow()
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

  it('suggests a Conventional Commit subject', () => {
    expect(suggestCommitMessage([{ path: 'rule-sets/frontend/skills/x/SKILL.md', status: '??' }])).toBe('feat(skills): update x')
    expect(suggestCommitMessage([{ path: 'rule-sets/frontend/.ai/rules/FE-RULES.md', status: ' M' }])).toBe(
      'docs(rules): update FE-RULES.md'
    )
  })

  it('finds ai-setup checkouts among Orca projects, main first', () => {
    const found = findAiSetupWorktrees(
      [
        { id: 'r1', name: 'ai-setup', path: '/Volumes/dev/ai-setup' },
        { id: 'r2', name: 'other', path: '/x/other' }
      ],
      [
        { id: 'w2', repoId: 'r1', name: 'fixes', branch: 'fixes', path: '/wt/fixes' },
        { id: 'w1', repoId: 'r1', name: 'main', branch: 'main', path: '/Volumes/dev/ai-setup', isMainWorktree: true },
        { id: 'w3', repoId: 'r2', name: 'main', branch: 'main', path: '/x/other' }
      ]
    )
    expect(found.map((c) => c.worktreeId)).toEqual(['w1', 'w2'])
  })
})
