import {
  DEFAULT_AGENT,
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  FORK_SWITCH_OTHERWISE,
  modelCeilingProblem,
  stepDisplayName,
  type ForkEdgeWhen,
  type ForkPosition,
  type ForkStepType,
  type ForkWorkflowEdge,
  type ForkWorkflowNode,
  type ForkWorkflowTemplate,
} from './types'

/* ----------------------------- 15 Step Catalog ---------------------------- */

export interface StepTypeCatalogItem {
  type: ForkStepType
  label: string
  shortLabel: string
  category: 'Agents' | 'Control' | 'Human & Notify' | 'Data & Subflow'
  description: string
  accent: string
  badgeBg: string
}

export const STEP_TYPE_CATALOG: readonly StepTypeCatalogItem[] = [
  {
    type: 'task',
    label: 'Agent Task',
    shortLabel: 'Task',
    category: 'Agents',
    description: 'Run an AI worker agent with instructions, role, and model ceiling.',
    accent: '#3b82f6',
    badgeBg: 'bg-blue-500/14 text-blue-400 border-blue-500/25',
  },
  {
    type: 'foreach',
    label: 'For Each',
    shortLabel: 'For Each',
    category: 'Agents',
    description: 'Fan out one agent task per item with bounded concurrency.',
    accent: '#6366f1',
    badgeBg: 'bg-indigo-500/14 text-indigo-400 border-indigo-500/25',
  },
  {
    type: 'retry',
    label: 'Retry Loop',
    shortLabel: 'Retry',
    category: 'Agents',
    description: 'Repeat an agent task with {{feedback}} until a condition matches.',
    accent: '#8b5cf6',
    badgeBg: 'bg-violet-500/14 text-violet-400 border-violet-500/25',
  },
  {
    type: 'judge',
    label: 'AI Judge',
    shortLabel: 'Judge',
    category: 'Agents',
    description: 'Ask a fast agent a YES/NO question; routes to then or else.',
    accent: '#a855f7',
    badgeBg: 'bg-purple-500/14 text-purple-400 border-purple-500/25',
  },
  {
    type: 'condition',
    label: 'Condition',
    shortLabel: 'If',
    category: 'Control',
    description: 'Branch on upstream task status or result text (then / else).',
    accent: '#f59e0b',
    badgeBg: 'bg-amber-500/14 text-amber-400 border-amber-500/25',
  },
  {
    type: 'switch',
    label: 'Switch',
    shortLabel: 'Switch',
    category: 'Control',
    description: 'Route across multiple text match cases plus otherwise.',
    accent: '#f97316',
    badgeBg: 'bg-orange-500/14 text-orange-400 border-orange-500/25',
  },
  {
    type: 'join',
    label: 'Join',
    shortLabel: 'Join',
    category: 'Control',
    description: 'Merge parallel branches when all or any incoming step completes.',
    accent: '#14b8a6',
    badgeBg: 'bg-teal-500/14 text-teal-400 border-teal-500/25',
  },
  {
    type: 'delay',
    label: 'Delay',
    shortLabel: 'Delay',
    category: 'Control',
    description: 'Pause workflow execution for a fixed number of minutes.',
    accent: '#64748b',
    badgeBg: 'bg-slate-500/14 text-slate-400 border-slate-500/25',
  },
  {
    type: 'waitfor',
    label: 'Wait For',
    shortLabel: 'Wait For',
    category: 'Control',
    description: 'Poll PR checks, branch merge, or file existence until ready.',
    accent: '#06b6d4',
    badgeBg: 'bg-cyan-500/14 text-cyan-400 border-cyan-500/25',
  },
  {
    type: 'end',
    label: 'End Run',
    shortLabel: 'End',
    category: 'Control',
    description: 'Terminate the entire workflow with succeeded or failed outcome.',
    accent: '#ef4444',
    badgeBg: 'bg-red-500/14 text-red-400 border-red-500/25',
  },
  {
    type: 'approval',
    label: 'Approval',
    shortLabel: 'Approve',
    category: 'Human & Notify',
    description: 'Pause for human approve/reject with optional text answer.',
    accent: '#eab308',
    badgeBg: 'bg-yellow-500/14 text-yellow-400 border-yellow-500/25',
  },
  {
    type: 'gate',
    label: 'Decision Gate',
    shortLabel: 'Gate',
    category: 'Human & Notify',
    description: 'Open a server decision gate with quick options (then / else).',
    accent: '#ec4899',
    badgeBg: 'bg-pink-500/14 text-pink-400 border-pink-500/25',
  },
  {
    type: 'notify',
    label: 'Notify',
    shortLabel: 'Notify',
    category: 'Human & Notify',
    description: 'Send a desktop Nexora or paired phone notification.',
    accent: '#10b981',
    badgeBg: 'bg-emerald-500/14 text-emerald-400 border-emerald-500/25',
  },
  {
    type: 'value',
    label: 'Set Value',
    shortLabel: 'Value',
    category: 'Data & Subflow',
    description: 'Extract a literal, JSON path, or substring into {{values.<name>}}.',
    accent: '#0ea5e9',
    badgeBg: 'bg-sky-500/14 text-sky-400 border-sky-500/25',
  },
  {
    type: 'subflow',
    label: 'Sub-Workflow',
    shortLabel: 'Subflow',
    category: 'Data & Subflow',
    description: 'Invoke another saved workflow as a nested step.',
    accent: '#84cc16',
    badgeBg: 'bg-lime-500/14 text-lime-400 border-lime-500/25',
  },
]

export const STEP_META_BY_TYPE: Record<ForkStepType, StepTypeCatalogItem> = Object.fromEntries(
  STEP_TYPE_CATALOG.map((item) => [item.type, item])
) as Record<ForkStepType, StepTypeCatalogItem>

export function generateUniqueId(prefix: string, existing: Iterable<string>): string {
  const taken = new Set(existing)
  for (let i = 1; i < 1000; i++) {
    const candidate = `${prefix}_${i}`
    if (!taken.has(candidate)) return candidate
  }
  return `${prefix}_${Date.now().toString(36)}`
}

export function createDefaultNode(
  type: ForkStepType,
  id: string,
  position: ForkPosition
): ForkWorkflowNode {
  switch (type) {
    case 'task':
      return {
        id,
        type: 'task',
        position,
        title: 'Agent task',
        spec: 'Describe what the agent should accomplish and how to verify it.',
        role: 'build',
        agent: DEFAULT_AGENT,
        model: DEFAULT_MODEL,
        effort: DEFAULT_EFFORT,
      }
    case 'approval':
      return {
        id,
        type: 'approval',
        position,
        title: 'Human approval',
        instructions: 'Review the previous step output before continuing.',
      }
    case 'delay':
      return {
        id,
        type: 'delay',
        position,
        title: 'Pause',
        minutes: 15,
      }
    case 'condition':
      return {
        id,
        type: 'condition',
        position,
        title: 'Check result',
        test: { kind: 'status', status: 'completed' },
      }
    case 'judge':
      return {
        id,
        type: 'judge',
        position,
        title: 'AI check',
        question: 'Did the previous step succeed without any blocking issues?',
        agent: DEFAULT_AGENT,
        model: DEFAULT_MODEL,
        effort: 'low',
      }
    case 'switch':
      return {
        id,
        type: 'switch',
        position,
        title: 'Route by text',
        cases: [{ id: 'case_1', label: 'Match', op: 'includes', value: 'ok' }],
      }
    case 'join':
      return {
        id,
        type: 'join',
        position,
        title: 'Join branches',
        mode: 'all',
      }
    case 'value':
      return {
        id,
        type: 'value',
        position,
        title: 'Extract value',
        name: 'result_val',
        source: { kind: 'literal', text: '' },
      }
    case 'foreach':
      return {
        id,
        type: 'foreach',
        position,
        title: 'For each item',
        items: { kind: 'list', items: ['item 1', 'item 2'] },
        maxConcurrent: 2,
        onFailure: 'continue',
        body: {
          spec: 'Process item: {{item}}',
          role: 'build',
          agent: DEFAULT_AGENT,
          model: DEFAULT_MODEL,
          effort: DEFAULT_EFFORT,
        },
      }
    case 'retry':
      return {
        id,
        type: 'retry',
        position,
        title: 'Retry until pass',
        maxIterations: 3,
        until: { op: 'includes', value: 'LGTM' },
        body: {
          spec: 'Fix issues and run checks. Previous attempt:\n{{feedback}}\nEnd with LGTM when clean.',
          role: 'build',
          agent: DEFAULT_AGENT,
          model: DEFAULT_MODEL,
          effort: DEFAULT_EFFORT,
        },
      }
    case 'notify':
      return {
        id,
        type: 'notify',
        position,
        title: 'Send notification',
        channels: ['orca'],
        heading: 'Workflow update',
        message: '',
      }
    case 'gate':
      return {
        id,
        type: 'gate',
        position,
        title: 'Decision gate',
        question: 'Proceed with the next step?',
        options: ['Approve', 'Hold'],
        onOther: 'else',
      }
    case 'waitfor':
      return {
        id,
        type: 'waitfor',
        position,
        title: 'Wait for check',
        check: { kind: 'pr-checks', repo: '', branch: '' },
        intervalSeconds: 60,
        timeoutMinutes: 60,
      }
    case 'subflow':
      return {
        id,
        type: 'subflow',
        position,
        title: 'Run sub-workflow',
      }
    case 'end':
      return {
        id,
        type: 'end',
        position,
        title: 'Finish run',
        outcome: 'succeeded',
        message: '',
      }
  }
}

/* ------------------------ 5 Desktop Starter Templates --------------------- */

export interface WorkflowGalleryTemplate {
  id: string
  name: string
  tagline: string
  description: string
  build: (defaultProjectIds?: string[]) => ForkWorkflowTemplate
}

type PlacedStep = [ForkWorkflowNode, number, number]
type SampleLink = [string, string, ('then' | 'else' | ForkEdgeWhen | string)?]

const COL_W = 280
const ROW_H = 150

function buildFromGrid(
  id: string,
  name: string,
  description: string,
  steps: PlacedStep[],
  links: SampleLink[],
  inputs: ForkWorkflowTemplate['inputs'],
  projectIds?: string[]
): ForkWorkflowTemplate {
  const nodes = steps.map(([node, col, row]) => ({
    ...node,
    position: { x: col * COL_W, y: row * ROW_H },
  }))
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const edges: ForkWorkflowEdge[] = links.map(([source, target, how], i) => {
    const src = nodeMap.get(source)
    const isBranchSource =
      src && (src.type === 'condition' || src.type === 'judge' || src.type === 'gate' || src.type === 'switch')
    if (how && isBranchSource) {
      return { id: `e${i}`, source, target, branch: how }
    }
    if (how === 'success' || how === 'failure' || how === 'always') {
      return { id: `e${i}`, source, target, when: how }
    }
    return { id: `e${i}`, source, target }
  })
  return {
    id,
    name,
    description,
    nodes,
    edges,
    inputs,
    projectIds: projectIds && projectIds.length > 0 ? projectIds : [],
    updatedAt: Date.now(),
  }
}

const at = { x: 0, y: 0 }

export const WORKFLOW_GALLERY_TEMPLATES: readonly WorkflowGalleryTemplate[] = [
  {
    id: 'build-review-fix',
    name: 'Build, review, fix',
    tagline: 'Build → Review → AI Judge → Retry Fix Loop → Notify',
    description:
      'Implements a goal, reviews the diff, judges whether issues remain, retries fixes with feedback until LGTM, and notifies you.',
    build: (projectIds) =>
      buildFromGrid(
        'build-review-fix',
        'Build, review, fix',
        'Implement, review, judge cleanliness, and retry fixes until LGTM.',
        [
          [
            {
              id: 'build',
              type: 'task',
              position: at,
              title: 'Build',
              role: 'build',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Implement this: {{input.goal}}\nKeep the change small and run the tests.',
            },
            0,
            0,
          ],
          [
            {
              id: 'review',
              type: 'task',
              position: at,
              title: 'Review',
              role: 'review',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Review the change made for: {{input.goal}}\nBuilder report:\n{{steps.build.result}}\nList every problem you find, or say the change is fine.',
            },
            1,
            0,
          ],
          [
            {
              id: 'ok',
              type: 'judge',
              position: at,
              title: 'Review clean?',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: 'low',
              question: 'Does this review find no problem that must be fixed? {{steps.review.result}}',
            },
            2,
            0,
          ],
          [
            {
              id: 'fix',
              type: 'retry',
              position: at,
              title: 'Fix until clean',
              maxIterations: 3,
              until: { op: 'includes', value: 'LGTM' },
              body: {
                spec: 'Fix the problems from this review for: {{input.goal}}\n{{steps.review.result}}\nPrevious attempt:\n{{feedback}}\nRun the tests, then re-read the change. End with LGTM only when no problem is left.',
                role: 'build',
                agent: DEFAULT_AGENT,
                model: DEFAULT_MODEL,
                effort: DEFAULT_EFFORT,
              },
            },
            3,
            1,
          ],
          [
            {
              id: 'done',
              type: 'notify',
              position: at,
              title: 'Tell me',
              channels: ['orca'],
              heading: 'Build, review, fix finished',
              message: '{{input.goal}}',
            },
            4,
            0,
          ],
          [
            {
              id: 'stop',
              type: 'end',
              position: at,
              title: 'Fixes failed',
              outcome: 'failed',
              message: 'The fixes did not pass review.',
            },
            4,
            2,
          ],
        ],
        [
          ['build', 'review'],
          ['review', 'ok'],
          ['ok', 'done', 'then'],
          ['ok', 'fix', 'else'],
          ['fix', 'done'],
          ['fix', 'stop', 'failure'],
        ],
        [{ name: 'goal', label: 'What to build' }],
        projectIds
      ),
  },
  {
    id: 'research-plan',
    name: 'Research, then plan',
    tagline: 'Parallel Research → Join → Plan → Decision Gate → Notify',
    description:
      'Runs parallel option research and codebase exploration, joins both findings, writes a step-by-step plan, and requests human gate approval.',
    build: (projectIds) =>
      buildFromGrid(
        'research-plan',
        'Research, then plan',
        'Parallel research & code reading, merged into an approval-gated plan.',
        [
          [
            {
              id: 'options',
              type: 'task',
              position: at,
              title: 'Research options',
              role: 'research',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Research the realistic ways to do this: {{input.topic}}\nList each option with its main risk.',
            },
            0,
            0,
          ],
          [
            {
              id: 'code',
              type: 'task',
              position: at,
              title: 'Read the code',
              role: 'research',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Find the parts of this codebase that {{input.topic}} would touch. List files and what they do.',
            },
            0,
            1,
          ],
          [{ id: 'both', type: 'join', position: at, title: 'Join findings', mode: 'all' }, 1, 0],
          [
            {
              id: 'plan',
              type: 'task',
              position: at,
              title: 'Write the plan',
              role: 'research',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Write a short step-by-step plan for: {{input.topic}}\nOptions:\n{{steps.options.result}}\nCode notes:\n{{steps.code.result}}',
            },
            2,
            0,
          ],
          [
            {
              id: 'approve',
              type: 'gate',
              position: at,
              title: 'Approve the plan',
              question: 'Use this plan for {{input.topic}}?\n{{steps.plan.result}}',
              options: ['Approve', 'Revise'],
              onOther: 'else',
            },
            3,
            0,
          ],
          [
            {
              id: 'ready',
              type: 'notify',
              position: at,
              title: 'Plan ready',
              channels: ['orca'],
              heading: 'Plan approved',
              message: '{{input.topic}}',
            },
            4,
            0,
          ],
          [
            {
              id: 'stop',
              type: 'end',
              position: at,
              title: 'Not approved',
              outcome: 'failed',
              message: 'The plan was not approved.',
            },
            4,
            1,
          ],
        ],
        [
          ['options', 'both'],
          ['code', 'both'],
          ['both', 'plan'],
          ['plan', 'approve'],
          ['approve', 'ready', 'then'],
          ['approve', 'stop', 'else'],
        ],
        [{ name: 'topic', label: 'What to plan' }],
        projectIds
      ),
  },
  {
    id: 'for-each-plan-item',
    name: 'Do every plan item',
    tagline: 'Split Goal → For Each Item (parallel) → Final Review',
    description:
      'Breaks a goal into independent lines, executes each item concurrently in a for-each fan-out, and verifies the complete outcome.',
    build: (projectIds) =>
      buildFromGrid(
        'for-each-plan-item',
        'Do every plan item',
        'Split a goal into items, fan out agents per item, and review the whole.',
        [
          [
            {
              id: 'plan',
              type: 'task',
              position: at,
              title: 'Split into items',
              role: 'research',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Split this work into independent items: {{input.goal}}\nAnswer with one item per line and nothing else.',
            },
            0,
            0,
          ],
          [
            {
              id: 'each',
              type: 'foreach',
              position: at,
              title: 'Do each item',
              items: { kind: 'result', from: 'plan' },
              maxConcurrent: 2,
              onFailure: 'continue',
              body: {
                spec: 'Do this item of "{{input.goal}}": {{item}}\nRun the tests and report what changed.',
                role: 'build',
                agent: DEFAULT_AGENT,
                model: DEFAULT_MODEL,
                effort: DEFAULT_EFFORT,
              },
            },
            1,
            0,
          ],
          [
            {
              id: 'check',
              type: 'task',
              position: at,
              title: 'Check the whole',
              role: 'review',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Check that the items together achieve: {{input.goal}}\nItems:\n{{steps.plan.result}}',
            },
            2,
            0,
          ],
        ],
        [
          ['plan', 'each'],
          ['each', 'check', 'always'],
        ],
        [{ name: 'goal', label: 'What to get done' }],
        projectIds
      ),
  },
  {
    id: 'triage-by-risk',
    name: 'Triage by risk',
    tagline: 'Assess JSON → Extract Value → Switch → Gate / Tests → Join → Notify',
    description:
      'Classifies change risk as JSON, extracts the risk field, switches high-risk changes to a human gate and low-risk changes to automated tests.',
    build: (projectIds) =>
      buildFromGrid(
        'triage-by-risk',
        'Triage by risk',
        'Assess risk via JSON value extraction, route with switch, and notify.',
        [
          [
            {
              id: 'assess',
              type: 'task',
              position: at,
              title: 'Assess the change',
              role: 'review',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Assess the risk of: {{input.change}}\nAnswer with JSON only: {"risk": "high" or "low", "why": "one sentence"}',
            },
            0,
            0,
          ],
          [
            {
              id: 'risk',
              type: 'value',
              position: at,
              title: 'Extract risk',
              name: 'risk',
              source: { kind: 'json', from: 'assess', path: 'risk' },
            },
            1,
            0,
          ],
          [
            {
              id: 'route',
              type: 'switch',
              position: at,
              title: 'Route risk',
              value: 'risk',
              cases: [{ id: 'high', label: 'High', op: 'equals', value: 'high' }],
            },
            2,
            0,
          ],
          [
            {
              id: 'ask',
              type: 'gate',
              position: at,
              title: 'Ship a high-risk change?',
              question: '{{input.change}} is high risk: {{steps.assess.result}}',
              options: ['Ship it', 'Hold'],
              onOther: 'fail',
            },
            3,
            0,
          ],
          [
            {
              id: 'test',
              type: 'task',
              position: at,
              title: 'Run the tests',
              role: 'test',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Run the tests for: {{input.change}} and report any failure.',
            },
            3,
            1,
          ],
          [{ id: 'merge', type: 'join', position: at, title: 'Merge', mode: 'any' }, 4, 0],
          [
            {
              id: 'told',
              type: 'notify',
              position: at,
              title: 'Notify triage',
              channels: ['orca', 'phone'],
              heading: 'Change triaged',
              message: '{{input.change}}: {{values.risk}} risk',
            },
            5,
            0,
          ],
        ],
        [
          ['assess', 'risk'],
          ['risk', 'route'],
          ['route', 'ask', 'high'],
          ['route', 'test', FORK_SWITCH_OTHERWISE],
          ['ask', 'merge', 'then'],
          ['test', 'merge'],
          ['merge', 'told'],
        ],
        [{ name: 'change', label: 'The change' }],
        projectIds
      ),
  },
  {
    id: 'check-and-alert',
    name: 'Test and alert',
    tagline: 'Run Tests → Condition → End / Alert Phone & Fail',
    description:
      'Runs the test suite, checks completion status, finishes cleanly on pass or sends a Nexora + phone alert on failure.',
    build: (projectIds) =>
      buildFromGrid(
        'check-and-alert',
        'Test and alert',
        'Run test suite, branch on pass/fail, and send alerts on failure.',
        [
          [
            {
              id: 'tests',
              type: 'task',
              position: at,
              title: 'Run the tests',
              role: 'test',
              agent: DEFAULT_AGENT,
              model: DEFAULT_MODEL,
              effort: DEFAULT_EFFORT,
              spec: 'Run the whole test suite and report failures.',
            },
            0,
            0,
          ],
          [
            {
              id: 'passed',
              type: 'condition',
              position: at,
              title: 'Passed?',
              test: { kind: 'status', status: 'completed' },
            },
            1,
            0,
          ],
          [
            {
              id: 'alert',
              type: 'notify',
              position: at,
              title: 'Alert failure',
              channels: ['orca', 'phone'],
              heading: 'Tests failed',
              message: '{{steps.tests.result}}',
            },
            2,
            1,
          ],
          [{ id: 'bad', type: 'end', position: at, title: 'Failed', outcome: 'failed' }, 3, 1],
          [{ id: 'good', type: 'end', position: at, title: 'Passed', outcome: 'succeeded' }, 2, 0],
        ],
        [
          ['tests', 'passed'],
          ['passed', 'good', 'then'],
          ['passed', 'alert', 'else'],
          ['alert', 'bad'],
        ],
        [],
        projectIds
      ),
  },
]

/* ----------------------------- Auto-Layout ------------------------------- */

export function autoLayoutNodes(
  nodes: ForkWorkflowNode[],
  edges: ForkWorkflowEdge[]
): ForkWorkflowNode[] {
  if (nodes.length === 0) return nodes
  const ids = new Set(nodes.map((n) => n.id))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const n of nodes) {
    inDegree.set(n.id, 0)
    outgoing.set(n.id, [])
  }
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1)
    outgoing.get(e.source)?.push(e.target)
  }

  const layer = new Map<string, number>()
  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(id)
      layer.set(id, 0)
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const curLayer = layer.get(cur) ?? 0
    for (const next of outgoing.get(cur) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, curLayer + 1))
      const nd = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, nd)
      if (nd === 0) queue.push(next)
    }
  }
  // Place any cycle nodes after max layer
  let maxLayer = 0
  for (const l of layer.values()) maxLayer = Math.max(maxLayer, l)
  for (const n of nodes) {
    if (!layer.has(n.id)) layer.set(n.id, maxLayer + 1)
  }

  const byLayer = new Map<number, string[]>()
  for (const n of nodes) {
    const l = layer.get(n.id) ?? 0
    const bucket = byLayer.get(l) ?? []
    bucket.push(n.id)
    byLayer.set(l, bucket)
  }

  const positions = new Map<string, ForkPosition>()
  for (const [l, bucket] of byLayer.entries()) {
    bucket.forEach((id, rowIdx) => {
      positions.set(id, { x: l * COL_W, y: rowIdx * ROW_H })
    })
  }

  return nodes.map((n) => ({
    ...n,
    position: positions.get(n.id) ?? n.position,
  }))
}

/* ----------------------------- Validation -------------------------------- */

function hasCycle(nodes: ForkWorkflowNode[], edges: ForkWorkflowEdge[]): boolean {
  const indeg = new Map(nodes.map((n) => [n.id, 0]))
  for (const e of edges) {
    if (indeg.has(e.source) && indeg.has(e.target)) {
      indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
    }
  }
  const q = [...indeg].filter(([, d]) => d === 0).map(([id]) => id)
  for (let i = 0; i < q.length; i++) {
    for (const e of edges) {
      if (e.source === q[i] && indeg.has(e.target)) {
        const d = (indeg.get(e.target) ?? 0) - 1
        indeg.set(e.target, d)
        if (d === 0) q.push(e.target)
      }
    }
  }
  return q.length < nodes.length
}

const INPUT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/

export function validateWorkflowTemplate(
  template: ForkWorkflowTemplate,
  library?: readonly ForkWorkflowTemplate[]
): string[] {
  const problems: string[] = []
  if (!template.name.trim()) {
    problems.push('Workflow name is required.')
  }
  if (!template.projectIds || template.projectIds.length === 0) {
    problems.push('Select at least one bound project before saving or running.')
  }

  const nodeMap = new Map<string, ForkWorkflowNode>()
  for (const n of template.nodes) {
    if (nodeMap.has(n.id)) {
      problems.push(`Duplicate step ID "${n.id}".`)
    }
    nodeMap.set(n.id, n)
  }

  if (
    !template.nodes.some(
      (n) =>
        n.type === 'task' || n.type === 'foreach' || n.type === 'retry' || n.type === 'subflow'
    )
  ) {
    problems.push('Add at least one agent task, for-each, retry, or sub-workflow step.')
  }

  if (hasCycle(template.nodes, template.edges)) {
    problems.push('Workflow contains a cycle. Connections must form a one-way DAG.')
  }

  for (const e of template.edges) {
    const src = nodeMap.get(e.source)
    const dst = nodeMap.get(e.target)
    if (!src || !dst) {
      problems.push(`Connection "${e.id}" references a missing step.`)
      continue
    }
    if (e.source === e.target) {
      problems.push(`Step "${stepDisplayName(src)}" cannot connect to itself.`)
    }
    if (src.type === 'end') {
      problems.push(`"${stepDisplayName(src)}" is an End step and cannot have outgoing edges.`)
    }
    if (src.type === 'delay' && e.when === 'failure') {
      problems.push(`Delay "${stepDisplayName(src)}" cannot fail; change edge trigger from failure.`)
    }
  }

  const inputs = template.inputs ?? []
  const inputNames = new Set<string>()
  for (const inp of inputs) {
    if (!INPUT_NAME_RE.test(inp.name)) {
      problems.push(`Input "${inp.name}" must start with a letter and use letters, digits, or _.`)
    }
    if (inputNames.has(inp.name)) {
      problems.push(`Duplicate input name "${inp.name}".`)
    }
    inputNames.add(inp.name)
  }

  for (const n of template.nodes) {
    const label = `"${stepDisplayName(n)}"`
    if (n.type === 'task') {
      if (!n.title.trim()) problems.push(`${label}: task title is required.`)
      if (!n.spec.trim()) problems.push(`${label}: task spec/instructions are required.`)
      const mc = modelCeilingProblem(n.agent, n.model, n.effort)
      if (mc) problems.push(`${label}: ${mc}`)
    } else if (n.type === 'judge') {
      if (!n.question.trim()) problems.push(`${label}: judge question is required.`)
      const mc = modelCeilingProblem(n.agent, n.model, n.effort)
      if (mc) problems.push(`${label}: ${mc}`)
    } else if (n.type === 'foreach') {
      if (!n.body.spec.trim()) problems.push(`${label}: for-each body spec is required.`)
      const mc = modelCeilingProblem(n.body.agent, n.body.model, n.body.effort)
      if (mc) problems.push(`${label}: ${mc}`)
    } else if (n.type === 'retry') {
      if (!n.body.spec.trim()) problems.push(`${label}: retry body spec is required.`)
      if (!n.until.value.trim()) problems.push(`${label}: retry pass check text is required.`)
      const mc = modelCeilingProblem(n.body.agent, n.body.model, n.body.effort)
      if (mc) problems.push(`${label}: ${mc}`)
    } else if (n.type === 'approval') {
      if (!n.title.trim()) problems.push(`${label}: approval title is required.`)
      if (n.answerName && !INPUT_NAME_RE.test(n.answerName)) {
        problems.push(`${label}: invalid answer value name "${n.answerName}".`)
      }
    } else if (n.type === 'gate') {
      if (!n.question.trim()) problems.push(`${label}: gate question is required.`)
      if (n.options.filter((o) => o.trim()).length < 2) {
        problems.push(`${label}: gate needs at least 2 options.`)
      }
    } else if (n.type === 'notify') {
      if (!n.heading.trim()) problems.push(`${label}: notification heading is required.`)
      if (n.channels.length === 0) problems.push(`${label}: pick at least one channel.`)
    } else if (n.type === 'value') {
      if (!INPUT_NAME_RE.test(n.name)) problems.push(`${label}: invalid value name "${n.name}".`)
    } else if (n.type === 'subflow') {
      if (!n.templateId) {
        problems.push(`${label}: choose a target workflow.`)
      } else if (n.templateId === template.id) {
        problems.push(`${label}: a workflow cannot call itself as a sub-workflow.`)
      } else if (library && !library.some((t) => t.id === n.templateId)) {
        problems.push(`${label}: target workflow "${n.templateId}" was not found.`)
      }
    } else if (n.type === 'waitfor') {
      if (n.check.kind === 'file-exists') {
        if (!n.check.path.trim() || n.check.path.startsWith('/') || n.check.path.includes('..')) {
          problems.push(`${label}: file path must be relative to the worktree.`)
        }
      } else if (!n.check.branch.trim()) {
        problems.push(`${label}: branch name is required.`)
      }
    } else if (n.type === 'switch') {
      const outEdges = template.edges.filter((e) => e.source === n.id)
      for (const c of n.cases) {
        const hasEdge = outEdges.some((e) => e.branch === c.id)
        if (!c.stops && !hasEdge) {
          problems.push(`${label}: connect switch case "${c.label || c.id}" or mark as stops.`)
        }
      }
      const hasOtherwise = outEdges.some((e) => e.branch === FORK_SWITCH_OTHERWISE)
      if (!n.otherwiseStops && !hasOtherwise) {
        problems.push(`${label}: connect "otherwise" branch or mark as stops.`)
      }
    }
  }

  if (template.schedule?.enabled) {
    const parts = template.schedule.cron.trim().split(/\s+/)
    if (parts.length !== 5) {
      problems.push('Schedule cron must have 5 space-separated fields (min hour dom mon dow).')
    }
    if (!template.schedule.coordinator.trim()) {
      problems.push('Schedule requires a coordinator terminal handle.')
    }
  }

  if (template.limits?.maxConcurrentAgents !== undefined) {
    if (template.limits.maxConcurrentAgents < 1 || template.limits.maxConcurrentAgents > 20) {
      problems.push('Max concurrent agents must be between 1 and 20.')
    }
  }
  if (template.limits?.maxRunMinutes !== undefined) {
    if (template.limits.maxRunMinutes < 1 || template.limits.maxRunMinutes > 10080) {
      problems.push('Max run duration must be between 1 and 10080 minutes.')
    }
  }

  return problems
}
