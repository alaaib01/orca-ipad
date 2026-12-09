/**
 * Render smoke test for the Agent Setup page: runs the real host helper's `snapshot` on a fixture checkout, loads the
 * result into the page store and server-renders the page and every tab, so a shape mismatch between the helper and
 * the UI fails here instead of in the browser.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useConnectionStore, useWorkspaceStore } from '../src/state'
import { AgentSetupPage } from '../src/pages/core/AgentSetupPage'
import { useAgentSetupStore } from '../src/pages/core/agent-setup/useAgentSetupStore'
import { OverviewTab } from '../src/pages/core/agent-setup/OverviewTab'
import { RuleSetsTab } from '../src/pages/core/agent-setup/RuleSetsTab'
import { SkillsTab } from '../src/pages/core/agent-setup/SkillsTab'
import { ReposTab } from '../src/pages/core/agent-setup/ReposTab'
import { RulesTab } from '../src/pages/core/agent-setup/RulesTab'
import { HooksTab } from '../src/pages/core/agent-setup/HooksTab'
import { PublishTab } from '../src/pages/core/agent-setup/PublishTab'
import { ActivityTab } from '../src/pages/core/agent-setup/ActivityTab'
import { HelperTab } from '../src/pages/core/agent-setup/HelperTab'
import { AiSetupHelperClient } from '../src/rpc/aiSetupHelper'
import { writeAiSetupFixture } from './support/aiSetupFixture'

const HELPER = resolve(__dirname, '../host-helper/aisetup_helper.py')

/** Server rendering reads zustand's initial state (the server snapshot), so seed both the live and initial state. */
function seed<S extends object>(store: { setState: (p: Partial<S>) => void; getInitialState: () => S }, patch: Partial<S>): void {
  store.setState(patch)
  Object.assign(store.getInitialState(), patch)
}

describe('Agent Setup page renders helper data', () => {
  let base = ''
  let root = ''

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'agent-setup-render-'))
    root = join(base, 'ai-setup')
    mkdirSync(join(base, 'home'))
    writeAiSetupFixture(root)
    const out = execFileSync('python3', ['-B', HELPER, 'call', JSON.stringify({ op: 'snapshot' }), '--root', root], {
      env: { ...process.env, HOME: join(base, 'home') },
      encoding: 'utf8'
    })
    const response = JSON.parse(out) as { ok: boolean; result: Record<string, never> }
    expect(response.ok).toBe(true)
    const target = { selector: `path:${root}`, root }
    seed(useAgentSetupStore, {
      target,
      client: new AiSetupHelperClient(target),
      status: response.result.status,
      overview: response.result.overview,
      rules: response.result.rules,
      deploy: { deployed: true, remoteVersion: '1.0.0', upToDate: true }
    })
    seed(useConnectionStore, { status: 'connected' })
    seed(useWorkspaceStore, {
      repos: [{ id: 'r1', name: 'ai-setup', path: root }],
      worktrees: [{ id: 'w1', repoId: 'r1', name: 'main', branch: 'main', path: root, isMainWorktree: true }]
    })
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  const noop = () => undefined

  it('renders the page shell with tabs and the overview', () => {
    const html = renderToString(React.createElement(AgentSetupPage))
    expect(html).toContain('Rule sets')
    expect(html).toContain('Hard rules')
    expect(html).toContain('Unpublished changes')
  })

  it.each([
    ['overview', () => React.createElement(OverviewTab, { onOpen: noop, onNavigate: noop }), ['Source checkout', 'README.md']],
    ['sets', () => React.createElement(RuleSetsTab, { onOpen: noop }), ['frontend', 'AGENTS.md', 'Instruction docs', 'New rule set']],
    ['skills', () => React.createElement(SkillsTab, { onOpen: noop }), ['demo', 'Use when demoing: show', 'Skill groups']],
    ['repos', () => React.createElement(ReposTab), ['/tmp/e2e-repo', 'Run checks', 'agent-core']],
    ['rules', () => React.createElement(RulesTab), ['R-LOCK', 'R-GIT', 'fully switchable', 'native settings deny']],
    ['hooks', () => React.createElement(HooksTab, { onOpen: noop }), ['guard_edit.py', 'Edit guard']],
    ['publish', () => React.createElement(PublishTab), ['Commit &amp; publish']],
    ['activity', () => React.createElement(ActivityTab), ['Reading block logs']],
    ['helper', () => React.createElement(HelperTab), ['Background service', 'Installed source']]
  ])('renders the %s tab', (_name, element, expected) => {
    const html = renderToString(element())
    for (const text of expected) expect(html).toContain(text)
  })
})
