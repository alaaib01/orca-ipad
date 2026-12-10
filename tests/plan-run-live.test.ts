import { describe, expect, it } from 'vitest'
import type { PaneTab } from '../src/state/workbenchStore'
import type { ForkPlanRun, ForkPlanTask } from '../src/pages/fork/plans/types'
import {
  RUN_START_GRACE_MS,
  deriveRunLiveState,
  planRunMetaOf,
  planRunTabs,
  runEndOutcome
} from '../src/pages/fork/plans/runLiveState'
import { nextReadyTask } from '../src/pages/fork/plans/utils'

const START = 1_000_000
const LATER = START + RUN_START_GRACE_MS + 1
const running = { outcome: 'running' as const, startedAt: START }
const chatTab = { kind: 'agent-session' as const, sessionId: 's1', agentState: undefined }
const termTab = (agentState?: string) => ({ kind: 'terminal' as const, agentState, sessionId: undefined })

describe('deriveRunLiveState', () => {
  it('follows a recorded outcome first', () => {
    expect(deriveRunLiveState({ outcome: 'done', startedAt: START }, null, null, LATER)).toBe('finished')
    expect(deriveRunLiveState({ outcome: 'stopped', startedAt: START }, chatTab, null, LATER)).toBe('stopped')
  })

  it('is untracked without a tab on this device', () => {
    expect(deriveRunLiveState(running, null, null, LATER)).toBe('untracked')
  })

  it('maps a chat turn verdict once the start grace is over', () => {
    const idle = (turnOutcome?: string) => ({ status: 'idle', turnOutcome })
    expect(deriveRunLiveState(running, chatTab, idle('success'), START + 100)).toBe('starting')
    expect(deriveRunLiveState(running, chatTab, idle('success'), LATER)).toBe('finished')
    expect(deriveRunLiveState(running, chatTab, idle('failure'), LATER)).toBe('failed')
    expect(deriveRunLiveState(running, chatTab, idle('interruption'), LATER)).toBe('failed')
    expect(deriveRunLiveState(running, chatTab, idle('cancellation'), LATER)).toBe('stopped')
    expect(deriveRunLiveState(running, chatTab, idle('unconfirmed'), LATER)).toBe('idle')
    expect(deriveRunLiveState(running, chatTab, idle(), LATER)).toBe('idle')
  })

  it('reports working and waiting chats', () => {
    expect(deriveRunLiveState(running, chatTab, { status: 'working' }, LATER)).toBe('working')
    expect(deriveRunLiveState(running, chatTab, { status: 'attention' }, LATER)).toBe('waiting')
    expect(
      deriveRunLiveState(running, chatTab, { status: 'working', awaitsApproval: { tool: 'Bash' } }, LATER)
    ).toBe('waiting')
  })

  it('ignores a status row from well before the launch', () => {
    const stale = { status: 'idle', turnOutcome: 'success', statusStartedAt: START - 10 * 60_000 }
    expect(deriveRunLiveState(running, chatTab, stale, LATER)).toBe('starting')
  })

  it('counts only an explicit done for terminal agents', () => {
    expect(deriveRunLiveState(running, termTab('done'), null, LATER)).toBe('finished')
    expect(deriveRunLiveState(running, termTab('idle'), null, LATER)).toBe('idle')
    expect(deriveRunLiveState(running, termTab('working'), null, LATER)).toBe('working')
    expect(deriveRunLiveState(running, termTab(), null, LATER)).toBe('starting')
  })
})

describe('runEndOutcome', () => {
  it('records only the end of a run still marked running', () => {
    expect(runEndOutcome(running, 'finished')).toBe('done')
    expect(runEndOutcome(running, 'failed')).toBe('failed')
    expect(runEndOutcome(running, 'stopped')).toBe('stopped')
    expect(runEndOutcome(running, 'idle')).toBeNull()
    expect(runEndOutcome({ outcome: 'done' }, 'finished')).toBeNull()
  })
})

describe('plan run tabs', () => {
  const tab = (id: string, metadata?: PaneTab['metadata']): PaneTab => ({ id, kind: 'agent-session', title: id, metadata })
  it('reads only complete run metadata', () => {
    expect(planRunMetaOf(tab('a', { planId: 'p', planRunId: 'r', planRunStartedAt: 5 }))).toEqual({
      planId: 'p',
      planRunId: 'r',
      planRunStartedAt: 5
    })
    expect(planRunMetaOf(tab('b', { planId: 'p', taskId: 't' }))).toBeNull()
  })
  it('prefers the first pane set (the live workspace) for a run id', () => {
    const meta = { planId: 'p', planRunId: 'r', planRunStartedAt: 5 }
    const found = planRunTabs([{ main: [tab('live', meta)] }, { main: [tab('saved', meta)] }])
    expect(found.get('r')?.tab.id).toBe('live')
  })
})

describe('nextReadyTask', () => {
  const task = (over: Partial<ForkPlanTask>): ForkPlanTask =>
    ({ id: 'x', title: 'x', status: 'open', dependsOn: [], evidence: [], labels: [], updatedAt: 0, ...over }) as ForkPlanTask
  const run = (over: Partial<ForkPlanRun>): ForkPlanRun => ({ runId: 'r', agent: 'claude', startedAt: 1, ...over })

  it('picks the most urgent open task with its dependencies done', () => {
    const tasks = [
      task({ id: 'a', status: 'in-progress' }),
      task({ id: 'b', priority: 2 }),
      task({ id: 'c', priority: 0, dependsOn: ['a'] }),
      task({ id: 'd', priority: 1 })
    ]
    expect(nextReadyTask(tasks, {})?.id).toBe('d')
  })

  it('skips a task that is already running and keeps plan order on ties', () => {
    const tasks = [task({ id: 'a' }), task({ id: 'b' })]
    expect(nextReadyTask(tasks, {})?.id).toBe('a')
    expect(nextReadyTask(tasks, { a: [run({ taskId: 'a', outcome: 'running' })] })?.id).toBe('b')
    expect(nextReadyTask(tasks, { a: [run({ taskId: 'a', outcome: 'done' })] })?.id).toBe('a')
  })

  it('returns null when nothing is ready', () => {
    expect(nextReadyTask([task({ id: 'a', status: 'done' })], {})).toBeNull()
  })
})
