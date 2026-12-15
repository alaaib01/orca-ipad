import { describe, expect, it } from 'vitest';
import { buildDefaultPlanPrompt } from '../src/pages/fork/plans/utils';
import type { ForkPlanDetail } from '../src/pages/fork/plans/types';

const plan = {
  id: 'pl-1',
  title: 'Ship it',
  summary: 'sum',
  description: '',
  workItems: [
    { id: 'a', title: 'First', status: 'open', dependsOn: [], description: 'do a' },
    { id: 'b', title: 'Second', status: 'open', dependsOn: ['a'], description: '' },
    { id: 'c', title: 'Done one', status: 'done', dependsOn: [], description: '' },
  ],
} as unknown as ForkPlanDetail;

describe('buildDefaultPlanPrompt', () => {
  it('makes the agent an orchestrator over every pending task', () => {
    const p = buildDefaultPlanPrompt(plan, {
      subAgents: [{ role: 'backend', agent: 'claude', model: 'claude-sonnet-5-5' }],
      maxParallel: 3,
      taskWorkspaces: { b: { repo: 'api', worktreeId: 'w1', path: '/x' } },
    });
    expect(p).toContain('Implement EVERY task');
    expect(p).toContain('orca orchestration worker-start');
    expect(p).toContain("1. backend: --agent claude --model 'claude-sonnet-5-5'");
    expect(p).toContain('Run at most 3 workers at once.');
    expect(p).toContain('--worktree id:w1');
    expect(p).toContain('- a [open] First');
    expect(p).not.toContain('Done one');
  });

  it('works through the tasks itself without sub-agents', () => {
    const p = buildDefaultPlanPrompt(plan);
    expect(p).toContain('No sub-agents are allowed');
    expect(p).not.toContain('worker-start');
  });
});
