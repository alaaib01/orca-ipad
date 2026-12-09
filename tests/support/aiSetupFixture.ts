import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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
