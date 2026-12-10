import assert from 'node:assert/strict'
import { beforeEach, test } from 'vitest'
import {
  MAX_BOUND_PLANS,
  bindPlanWorktree,
  findPlanWorktree,
  loadPlanWorktreeBindings
} from '../src/pages/fork/plans/planWorktreeBindings'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: Storage }).localStorage = {
  get length() {
    return mem.size
  },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => void mem.delete(k),
  setItem: (k: string, v: string) => void mem.set(k, v)
}

beforeEach(() => mem.clear())

const plan = { id: 'pl-42', title: 'Fix login flow' }

test('a bound worktree wins even after its branch was renamed', () => {
  const worktrees = [
    { id: 'wt-main', repoId: 'r1', branch: 'main' },
    { id: 'wt-plan', repoId: 'r1', branch: 'renamed-branch' }
  ]
  assert.equal(findPlanWorktree(plan, 'r1', worktrees), null)
  bindPlanWorktree(plan.id, 'r1', 'wt-plan')
  assert.equal(findPlanWorktree(plan, 'r1', worktrees)?.id, 'wt-plan')
})

test('falls back to branch matching when the bound worktree is gone or in another repo', () => {
  bindPlanWorktree(plan.id, 'r1', 'wt-deleted')
  const worktrees = [
    { id: 'wt-a', repoId: 'r2', branch: 'feat/pl-42' },
    { id: 'wt-b', repoId: 'r1', branch: 'feat/fix-login-flow' }
  ]
  assert.equal(findPlanWorktree(plan, 'r1', worktrees)?.id, 'wt-b')
  assert.equal(findPlanWorktree(plan, 'r2', worktrees)?.id, 'wt-a')
  assert.equal(findPlanWorktree(plan, null, worktrees), null)
})

test('bindings are per repo and bounded to the most recent plans', () => {
  bindPlanWorktree('p0', 'r1', 'w1')
  bindPlanWorktree('p0', 'r2', 'w2')
  assert.deepEqual(loadPlanWorktreeBindings().p0, { r1: 'w1', r2: 'w2' })
  for (let i = 1; i <= MAX_BOUND_PLANS; i += 1) bindPlanWorktree(`p${i}`, 'r1', `w${i}`)
  const all = loadPlanWorktreeBindings()
  assert.equal(Object.keys(all).length, MAX_BOUND_PLANS)
  assert.equal(all.p0, undefined)
  assert.equal(all[`p${MAX_BOUND_PLANS}`]?.r1, `w${MAX_BOUND_PLANS}`)
})

test('branch matching needs whole tokens and prefers the closest match', () => {
  const short = { id: 'pl-4', title: 'Fix login flow' }
  const worktrees = [
    { id: 'wt-42', repoId: 'r1', branch: 'feat/pl-42' },
    { id: 'wt-slug', repoId: 'r1', branch: 'feat/fix-login-flow' }
  ]
  // `pl-4` is not a token of `feat/pl-42`; the title slug still finds the plan's worktree.
  assert.equal(findPlanWorktree(short, 'r1', worktrees)?.id, 'wt-slug')
  // The id beats the slug.
  assert.equal(findPlanWorktree(plan, 'r1', worktrees)?.id, 'wt-42')
  // A longer word that merely starts with the slug is not a match.
  assert.equal(
    findPlanWorktree(short, 'r1', [{ id: 'x', repoId: 'r1', branch: 'feat/fix-login-flows' }]),
    null
  )
})

test('an ambiguous branch match returns no worktree', () => {
  const worktrees = [
    { id: 'a', repoId: 'r1', branch: 'alice/fix-login-flow-v1' },
    { id: 'b', repoId: 'r1', branch: 'bob/fix-login-flow-v2' }
  ]
  assert.equal(findPlanWorktree(plan, 'r1', worktrees), null)
})

test('a title slug cut at the length limit still matches the full branch', () => {
  const long = { id: 'pl-9', title: 'Rework the login flow for mobile users' }
  const worktrees = [{ id: 'w', repoId: 'r1', branch: 'feat/rework-the-login-flow-for-mobile-users' }]
  assert.equal(findPlanWorktree(long, 'r1', worktrees)?.id, 'w')
})
