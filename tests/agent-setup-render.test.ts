/**
 * Render smoke test for the Agent Setup page: imports a fixture ai-setup folder into a throwaway Postgres store, runs
 * the real backend's `snapshot` (host-helper/snapshot_fixture.py), loads the result into the page store and
 * server-renders the page and every tab, so a shape mismatch between the backend and the UI fails here instead of in
 * the browser. Skipped when the PostgreSQL server binaries are not installed.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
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

const SNAPSHOT = resolve(__dirname, '../host-helper/snapshot_fixture.py')
const BACKEND_HOME_REL = 'home/.local/state/ai-setup/app'

interface Snapshot {
  ok: boolean
  result: Record<string, never>
}

/** Import the fixture into a throwaway store and take the backend's snapshot; null when Postgres is not installed. */
function takeSnapshot(source: string, scratch: string): Snapshot | null {
  const done = spawnSync('python3', ['-B', SNAPSHOT, source, scratch], { encoding: 'utf8', timeout: 120_000 })
  if (done.status === 3) return null
  if (done.status !== 0) throw new Error(`snapshot_fixture.py failed: ${done.stderr || done.stdout}`)
  return JSON.parse(done.stdout) as Snapshot
}

const base = mkdtempSync(join(tmpdir(), 'agent-setup-render-'))
const source = join(base, 'ai-setup')
writeAiSetupFixture(source)
const snapshot = takeSnapshot(source, base)

/** Server rendering reads zustand's initial state (the server snapshot), so seed both the live and initial state. */
function seed<S extends object>(store: { setState: (p: Partial<S>) => void; getInitialState: () => S }, patch: Partial<S>): void {
  store.setState(patch)
  Object.assign(store.getInitialState(), patch)
}

describe.skipIf(snapshot === null)('Agent Setup page renders backend data', () => {
  beforeAll(() => {
    expect(snapshot?.ok).toBe(true)
    const result = snapshot!.result
    const root = join(base, BACKEND_HOME_REL)
    const target = { selector: `path:${root}`, root }
    seed(useAgentSetupStore, {
      target,
      client: new AiSetupHelperClient(target),
      status: result.status,
      overview: result.overview,
      rules: result.rules,
      deploy: { deployed: true, remoteVersion: '2.0.0', upToDate: true }
    })
    seed(useConnectionStore, { status: 'connected' })
    seed(useWorkspaceStore, { repos: [{ id: 'r1', name: 'ai-setup', path: root, kind: 'folder' }] })
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  const noop = () => undefined

  it('imports the fixture as release 1 with nothing unpublished', () => {
    const status = snapshot!.result.status as unknown as { store: { release: { id: number }; files: unknown[] } }
    expect(status.store.release.id).toBe(1)
    expect(status.store.files).toEqual([])
  })

  it('renders the page shell with tabs and the overview', () => {
    const html = renderToString(React.createElement(AgentSetupPage))
    expect(html).toContain('Rule sets')
    expect(html).toContain('Hard rules')
    expect(html).toContain('Unpublished changes')
    expect(html).toContain('release 1')
  })

  it.each([
    ['overview', () => React.createElement(OverviewTab, { onOpen: noop, onNavigate: noop }), ['Database store', 'Import from', 'README.md']],
    ['sets', () => React.createElement(RuleSetsTab, { onOpen: noop }), ['frontend', 'AGENTS.md', 'Instruction docs', 'New rule set']],
    ['skills', () => React.createElement(SkillsTab, { onOpen: noop }), ['demo', 'Use when demoing: show', 'Skill groups']],
    ['repos', () => React.createElement(ReposTab), ['/tmp/e2e-repo', 'Run checks', 'agent-core']],
    ['rules', () => React.createElement(RulesTab), ['R-LOCK', 'R-GIT', 'R-CLEAN', 'fully switchable', 'native settings deny']],
    ['hooks', () => React.createElement(HooksTab, { onOpen: noop }), ['guard_edit.py', 'Edit guard']],
    ['publish', () => React.createElement(PublishTab), ['Publish &amp; install', 'Releases', 'Work on ai-setup in a folder']],
    ['activity', () => React.createElement(ActivityTab), ['Reading block logs']],
    ['helper', () => React.createElement(HelperTab), ['ai-setup backend', 'Background service', 'Installed source']]
  ])('renders the %s tab', (_name, element, expected) => {
    const html = renderToString(element())
    for (const text of expected) expect(html).toContain(text)
  })
})
