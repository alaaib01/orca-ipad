import { describe, expect, it } from 'vitest'
import type { ForkWorkflowNode, ForkWorkflowRun, ForkWorkflowTemplate } from '../src/pages/fork/orchestra/types'
import {
  MAX_UNDO,
  filterTemplates,
  problemNodeIds,
  problemTarget,
  recordEdit,
  redoDraft,
  runReportMarkdown,
  snap,
  templateStats,
  undoDraft
} from '../src/pages/fork/orchestra/workflowInsights'

const node = (id: string, title?: string): ForkWorkflowNode =>
  ({ id, type: 'task', title, prompt: '', position: { x: 0, y: 0 } }) as unknown as ForkWorkflowNode

const tpl = (id: string, name: string, updatedAt: number, nodes: ForkWorkflowNode[] = []): ForkWorkflowTemplate => ({
  id,
  name,
  nodes,
  edges: [],
  updatedAt
})

const run = (id: string, templateId: string, status: ForkWorkflowRun['status'], startedAt: number, finishedAt?: number): ForkWorkflowRun =>
  ({
    id,
    templateId,
    templateName: templateId,
    template: tpl(templateId, templateId, 0, [node('a', 'Build'), node('b')]),
    status,
    nodes: {},
    trigger: 'manual',
    startedAt,
    finishedAt,
    updatedAt: startedAt
  }) as ForkWorkflowRun

describe('templateStats', () => {
  it('counts runs, success rate, average duration and the latest run per workflow', () => {
    const stats = templateStats([
      run('r1', 'w', 'completed', 100, 300),
      run('r2', 'w', 'failed', 400, 500),
      run('r3', 'w', 'running', 600),
      run('r4', 'x', 'completed', 50, 150)
    ])
    const w = stats.get('w')
    expect(w).toMatchObject({ runs: 3, completed: 1, failed: 1, active: 1, successRate: 0.5, avgDurationMs: 200 })
    expect(w?.lastRun).toEqual({ id: 'r3', status: 'running', at: 600 })
    expect(stats.get('x')?.successRate).toBe(1)
  })

  it('leaves the rate empty until a run finishes', () => {
    expect(templateStats([run('r', 'w', 'running', 1)]).get('w')?.successRate).toBeNull()
  })
})

describe('filterTemplates', () => {
  const list = [tpl('a', 'Beta', 10, [node('s1', 'Deploy app')]), tpl('b', 'alpha', 20), tpl('c', 'Gamma', 5)]
  const stats = templateStats([run('r1', 'c', 'completed', 100, 200), run('r2', 'c', 'completed', 300, 400), run('r3', 'a', 'failed', 1, 2)])

  it('matches name, id and step titles', () => {
    expect(filterTemplates(list, 'deploy', 'name', stats).map((t) => t.id)).toEqual(['a'])
    expect(filterTemplates(list, 'GAM', 'name', stats).map((t) => t.id)).toEqual(['c'])
    expect(filterTemplates(list, '', 'name', stats).map((t) => t.id)).toEqual(['b', 'a', 'c'])
  })

  it('sorts by most runs and by recent activity', () => {
    expect(filterTemplates(list, '', 'runs', stats).map((t) => t.id)).toEqual(['c', 'a', 'b'])
    expect(filterTemplates(list, '', 'recent', stats).map((t) => t.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('problem linking', () => {
  const nodes = [node('build', 'Build app'), node('test')]
  it('finds the steps a problem names by id or title', () => {
    const problems = ['Step "Build app" has no prompt.', 'Edge targets missing step "ghost".', 'Step "test" is unreachable.']
    expect([...problemNodeIds(problems, nodes)].sort()).toEqual(['build', 'test'])
    expect(problemTarget(problems[0], nodes)).toBe('build')
    expect(problemTarget(problems[1], nodes)).toBeNull()
  })
})

describe('undo history', () => {
  it('undoes and redoes, and a new edit clears redo', () => {
    let h = recordEdit<number>({ past: [], future: [] }, 1)
    h = recordEdit(h, 2)
    const u = undoDraft(h, 3)
    expect(u).toEqual({ history: { past: [1], future: [3] }, draft: 2 })
    const r = redoDraft(u!.history, 2)
    expect(r).toEqual({ history: { past: [1, 2], future: [] }, draft: 3 })
    expect(recordEdit(u!.history, 2).future).toEqual([])
    expect(undoDraft({ past: [], future: [] }, 1)).toBeNull()
    expect(redoDraft({ past: [], future: [] }, 1)).toBeNull()
  })

  it('keeps at most MAX_UNDO steps', () => {
    let h = { past: [] as number[], future: [] as number[] }
    for (let i = 0; i < MAX_UNDO + 5; i++) h = recordEdit(h, i)
    expect(h.past).toHaveLength(MAX_UNDO)
    expect(h.past[0]).toBe(5)
  })
})

describe('snap', () => {
  it('rounds to the 8 px grid', () => {
    expect(snap(3)).toBe(0)
    expect(snap(5)).toBe(8)
    expect(snap(-13)).toBe(-16)
  })
})

describe('runReportMarkdown', () => {
  it('lists status, inputs, every step and clipped outputs', () => {
    const r = run('r1', 'w', 'failed', Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 1) + 90_000)
    r.inputs = { branch: 'main' }
    r.error = 'boom'
    r.nodes = {
      a: { status: 'completed', result: 'x'.repeat(1300) },
      b: { status: 'failed', error: 'tests | failed' }
    } as unknown as ForkWorkflowRun['nodes']
    const md = runReportMarkdown(r)
    expect(md).toContain('# w: failed')
    expect(md).toContain('- Error: boom')
    expect(md).toContain('- `branch`: main')
    expect(md).toContain('| Build | task | completed |')
    expect(md).toContain('| b | task | failed |')
    expect(md).toContain('### b (error)')
    expect(md).toContain(`${'x'.repeat(1200)}…`)
    expect(md).not.toContain('x'.repeat(1201))
  })
})
