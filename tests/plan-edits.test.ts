import { describe, expect, it } from 'vitest'
import type { ForkPlanDetail, ForkPlanTask } from '../src/pages/fork/plans/types'
import {
  blockedByDependencies,
  cleanLabels,
  diffPlanUpdate,
  diffTaskUpdate,
  formatRunDuration,
  groupTasks,
  hasStructuredEvidence,
  isStructuredEvidence,
  wouldCreateCycle,
  type TaskEditValues
} from '../src/pages/fork/plans/utils'

const task = (over: Partial<ForkPlanTask> = {}): ForkPlanTask => ({
  id: 't1',
  title: 'Task',
  status: 'open',
  version: 3,
  description: 'desc',
  phase: 'p1',
  priority: 1,
  labels: ['a'],
  result: '',
  dependsOn: [],
  evidence: [],
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const valuesOf = (t: ForkPlanTask, over: Partial<TaskEditValues> = {}): TaskEditValues => ({
  title: t.title,
  description: t.description ?? '',
  phase: t.phase ?? '',
  priority: typeof t.priority === 'number' ? t.priority : null,
  labels: [...t.labels],
  status: t.status,
  dependsOn: [...t.dependsOn],
  result: t.result ?? '',
  evidence: [...t.evidence],
  ...over
})

describe('plan task edits send only what changed', () => {
  it('sends nothing for an unchanged form', () => {
    const t = task({ status: 'done', evidence: ['ran it'] })
    expect(diffTaskUpdate(t, valuesOf(t))).toEqual({})
  })

  it('never re-sends stored evidence (the host appends) and leaves an unchanged status out', () => {
    const t = task({ status: 'done', evidence: ['pnpm test -> exit 0'] })
    const out = diffTaskUpdate(t, valuesOf(t, { title: 'Renamed', evidence: [...t.evidence, 'manual: checked'] }))
    expect(out).toEqual({ title: 'Renamed', evidence: ['manual: checked'] })
  })

  it('treats a reordered dependency set as unchanged and a cleared priority as null', () => {
    const t = task({ dependsOn: ['a', 'b'] })
    expect(diffTaskUpdate(t, valuesOf(t, { dependsOn: ['b', 'a'] }))).toEqual({})
    expect(diffTaskUpdate(t, valuesOf(t, { priority: null }))).toEqual({ priority: null })
  })

  it('cleans labels to the host contract', () => {
    expect(cleanLabels([' a ', 'b,c', '', 'x'.repeat(41), 'a'])).toEqual(['a', 'bc'])
    expect(cleanLabels(Array.from({ length: 25 }, (_, i) => `l${i}`))).toHaveLength(20)
  })
})

describe('plan edits', () => {
  const plan: ForkPlanDetail = {
    id: 'p1',
    title: 'Plan',
    status: 'draft',
    summary: 'Sum',
    description: null,
    keywords: ['fix', 'chat'],
    archived: false,
    version: 2,
    updatedAt: 0,
    counts: { open: 0, 'in-progress': 0, blocked: 0, done: 0 },
    workItems: []
  }
  it('diffs plan fields, comparing keywords as a list', () => {
    const base = { title: 'Plan', summary: 'Sum', keywords: 'fix, chat', description: '', status: 'draft' as const }
    expect(diffPlanUpdate(plan, base)).toEqual({})
    expect(diffPlanUpdate(plan, { ...base, keywords: 'fix,chat', status: 'approved' })).toEqual({ status: 'approved' })
  })
})

describe('evidence rules mirror orca-util', () => {
  it('accepts exit codes and manual checks only', () => {
    expect(isStructuredEvidence('pnpm test -> exit 0')).toBe(true)
    expect(isStructuredEvidence('make lint exit code: 2')).toBe(true)
    expect(isStructuredEvidence('manual: tapped through on iPad')).toBe(true)
    expect(isStructuredEvidence('manual:')).toBe(false)
    expect(isStructuredEvidence('pnpm typecheck -> 0 errors')).toBe(false)
    expect(hasStructuredEvidence(['looks good', 'pytest -> exit 0'])).toBe(true)
  })
})

describe('dependencies', () => {
  const tasks = [
    task({ id: 'a', dependsOn: [] }),
    task({ id: 'b', dependsOn: ['a'] }),
    task({ id: 'c', dependsOn: ['b'], status: 'open' })
  ]
  it('detects a dependency that would close a cycle', () => {
    expect(wouldCreateCycle(tasks, 'a', 'c')).toBe(true)
    expect(wouldCreateCycle(tasks, 'c', 'a')).toBe(false)
    expect(wouldCreateCycle(tasks, 'a', 'a')).toBe(true)
  })
  it('lists unfinished dependencies of open tasks', () => {
    const done = tasks.map((t) => (t.id === 'a' ? { ...t, status: 'done' as const } : t))
    expect([...blockedByDependencies(done)]).toEqual([['c', ['b']]])
  })
  it('orders priority groups numerically', () => {
    const grouped = groupTasks(
      [task({ id: 'x', priority: 2 }), task({ id: 'y', priority: 0 }), task({ id: 'z', priority: null })],
      'priority'
    )
    expect(grouped.map((g) => g.key)).toEqual(['P0', 'P2', '__none__'])
  })
})

describe('formatRunDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatRunDuration(1_000, 43_000)).toBe('42s')
    expect(formatRunDuration(1_000, 1_000 + 12 * 60_000)).toBe('12m')
    expect(formatRunDuration(1_000, 1_000 + 65 * 60_000)).toBe('1h 05m')
  })
  it('rejects reversed or missing times', () => {
    expect(formatRunDuration(5_000, 1_000)).toBeNull()
    expect(formatRunDuration(0, 1_000)).toBeNull()
  })
})
