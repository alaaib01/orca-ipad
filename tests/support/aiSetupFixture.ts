import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  Coverage,
  CoverageRepo,
  HelperStatus,
  Overview,
  RulesResult
} from '../../src/pages/core/agent-setup/types'

/** A hand-made coverage row; override only what a test cares about. */
export function coverageRepo(over: Partial<CoverageRepo> & Pick<CoverageRepo, 'path'>): CoverageRepo {
  return {
    mainPath: over.path,
    kind: 'main',
    assignment: { path: over.path, sets: ['agent-core'] },
    assignedVia: 'exact',
    installed: true,
    installedAt: 1_700_000_000_000,
    installedRelease: 2,
    entries: 12,
    files: { agents: true, claude: true, hooks: true },
    drift: { missing: [], modified: [] },
    mirror: null,
    orcaUtil: true,
    status: 'enforced',
    issues: [],
    fixes: [],
    ...over
  }
}

/** A hand-made Coverage covering every status, with one worktree under /r/app. */
export function sampleCoverage(): Coverage {
  const repos: CoverageRepo[] = [
    coverageRepo({ path: '/r/app' }),
    coverageRepo({
      path: '/r/app-wt',
      mainPath: '/r/app',
      kind: 'worktree',
      status: 'drift',
      mirror: { missing: ['CLAUDE.md'] },
      issues: ['worktree is missing mirrored CLAUDE.md'],
      fixes: ['repair-worktrees']
    }),
    coverageRepo({ path: '/r/old', status: 'stale', installedRelease: 1, issues: ['installed from release 1, latest is 2'], fixes: ['reinstall'] }),
    coverageRepo({ path: '/r/new', status: 'not-installed', installed: false, installedRelease: null, issues: ['not installed'], fixes: ['install'] }),
    coverageRepo({ path: '/r/free', status: 'unassigned', assignment: null, assignedVia: null, installed: false, orcaUtil: false, issues: ['no rule sets assigned'], fixes: ['assign'] }),
    coverageRepo({ path: '/r/orphan', status: 'orphan', assignment: null, assignedVia: null, issues: ['installed but not assigned'], fixes: ['assign', 'uninstall'] }),
    coverageRepo({ path: '/r/gone', status: 'missing', kind: 'missing', installed: false, issues: ['folder does not exist'] })
  ]
  return {
    scannedAt: '2026-01-02T03:04:05Z',
    latestRelease: 2,
    global: { installed: true, release: 1, stale: true, claudeHooks: true, codexHooks: false, hooksDir: true },
    repos,
    summary: {
      total: repos.length,
      enforced: 1,
      attention: 5,
      byStatus: { enforced: 1, stale: 1, drift: 1, 'not-installed': 1, unassigned: 1, orphan: 1, missing: 1 }
    }
  }
}

export function sampleStatus(over: { files?: number; installedGlobal?: boolean; release?: number } = {}): HelperStatus {
  const release = over.release ?? 2
  return {
    helperVersion: '2.2.0',
    root: '/h/app',
    python: '3.12',
    platform: 'darwin',
    user: 'me',
    home: '/Users/me',
    store: {
      migrated: true,
      imported: true,
      draftRev: 3,
      draftFiles: 10,
      release: { id: release, message: 'feat: x', author: 'me', createdAt: '2026-01-01T00:00:00Z', files: 10 },
      files: Array.from({ length: over.files ?? 0 }, (_, i) => ({ path: `rule-sets/f${i}.md`, status: 'M' })),
      installedRelease: release,
      error: null,
      location: 'localhost:5432/agent'
    },
    sourceLink: null,
    installed: { global: over.installedGlobal ?? true, hooksDir: true, repoManifests: 2, globalRelease: release },
    switchSupport: { sourcePatched: true, installedPatched: true, sourceFile: 'a', installedFile: 'b' },
    switchFile: '/s.json',
    service: { installed: false, running: false, version: null, kind: 'none' }
  }
}

export function sampleOverview(over: Partial<Overview> = {}): Overview {
  return {
    config: { sets: [{ name: 'agent-core' }], assignments: [] },
    configSha: 'x',
    catalog: { skills: {} },
    catalogSha: 'y',
    sets: [],
    orphanFolders: [],
    assignments: [],
    manifests: [],
    topDocs: [],
    skillProblems: [],
    hooks: { scripts: [], wiring: [] },
    orphanInstalls: [],
    ...over
  }
}

export function sampleRules(over: { off?: string[]; projects?: Record<string, string[]>; patched?: boolean } = {}): RulesResult {
  const patched = over.patched ?? true
  const support = { sourcePatched: patched, installedPatched: patched, sourceFile: 'a', installedFile: 'b' }
  return {
    rules: [
      { id: 'R-GIT', summary: 'read-only git', enforcedBy: ['guard_bash'], hard: true, override: 'never', agents: {}, switchable: 'full', notSwitchableBy: [] },
      { id: 'R-CLEAN', summary: 'no leftovers', enforcedBy: ['stop_check'], hard: false, override: 'USER-OVERRIDE', agents: {}, switchable: 'full', notSwitchableBy: [] }
    ],
    switches: { version: 1, off: over.off ?? [], projects: over.projects ?? {} },
    support,
    switchFile: '/s.json'
  }
}

/** A minimal ai-setup folder (no Git) to import: three rule sets, one skill, one assignment, rules, a fake setup.sh. */
export function writeAiSetupFixture(root: string): void {
  const hooks = join(root, 'rule-sets/agent-core/.claude/hooks')
  mkdirSync(hooks, { recursive: true })
  mkdirSync(join(root, 'rule-sets/global'), { recursive: true })
  mkdirSync(join(root, 'rule-sets/frontend/skills/demo'), { recursive: true })
  mkdirSync(join(root, 'rule-sets/frontend/.ai/rules'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'setup.sh'), '#!/bin/bash\necho "fake setup $*"\n')
  writeFileSync(join(root, 'README.md'), '# ai-setup\n')
  writeFileSync(join(root, 'scripts/test_demo.py'), 'print("demo suite ok")\n')
  writeFileSync(join(root, 'rule-sets/agent-core/AGENTS.md'), '# Contract\n')
  writeFileSync(join(root, 'rule-sets/global/CLAUDE.md'), '# Global\n') // the store keeps files, not empty folders
  writeFileSync(join(root, 'rule-sets/frontend/.ai/rules/FE-RULES.md'), '# FE rules\n')
  writeFileSync(
    join(root, 'rule-sets/rule-sets.json'),
    JSON.stringify(
      {
        sets: [
          { name: 'agent-core', description: 'core' },
          { name: 'global', description: 'g', global: true },
          { name: 'frontend', description: 'FE', extends: 'agent-core' }
        ],
        assignments: [{ workspace: 'w', project: 'p', path: '/tmp/e2e-repo', sets: ['agent-core'], card: 'Run checks' }]
      },
      null,
      2
    ) + '\n'
  )
  writeFileSync(
    join(root, 'rule-sets/skill-catalog.json'),
    JSON.stringify(
      {
        version: 1,
        skills: { demo: { origin: 'frontend', defaultMode: 'name-only' } },
        globalCore: ['demo'],
        groups: { ui: { description: 'UI', skills: ['demo'] } }
      },
      null,
      2
    ) + '\n'
  )
  writeFileSync(join(root, 'rule-sets/frontend/skills/demo/SKILL.md'), '---\nname: demo\ndescription: "Use when demoing: show"\n---\n')
  writeFileSync(
    join(hooks, 'contract_reference.md'),
    '<!-- enforcement-matrix:start -->\n| ID | Rule | Enforced by | Claude | Override |\n| --- | --- | --- | --- | --- |\n' +
      '| R-LOCK | one writer | `guard_edit` | hook | USER-OVERRIDE |\n' +
      '| R-GIT | read-only Git | `guard_bash`, settings deny | native deny | never |\n' +
      '| R-CLEAN | no leftovers at turn end | `stop_check`, `cleanup_scan` | hook | USER-OVERRIDE |\n<!-- enforcement-matrix:end -->\n'
  )
  writeFileSync(
    join(hooks, 'user_override.py'),
    'import json\nimport os\nimport re\nfrom pathlib import Path\n\nHARD = {"R-GIT"}\n\n\n' +
      'def allowed(payload: dict, project: Path, rule: str, subject: str) -> bool:\n' +
      '    """True when a typed override for rule covers subject in this session."""\n    return False\n'
  )
  writeFileSync(join(hooks, 'guard_edit.py'), '"""Edit guard: blocks writes outside the task worktree."""\n')
}
