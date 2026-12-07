import { describe, expect, it } from 'vitest'
import {
  isInterruptedCall,
  summarizeToolRun,
  toolCategory,
  toolLineLabel,
  toolRunOutcomeText,
  toolRunSentence
} from '../src/workbench/agent-chat/transcript/toolRuns'
import {
  buildTranscript,
  foldedUserMessage,
  foldTurnChildren,
  formatElapsedSeconds,
  liveTurnStart,
  reasoningLabel,
  revealNeedsExpand,
  splitFailureText,
  turnStatus,
  userMessageFolds
} from '../src/workbench/agent-chat/transcript/turns'
import { deepEqual, stabilizeRows } from '../src/workbench/agent-chat/transcript/stable'
import type { TurnRow } from '../src/workbench/agent-chat/transcript/turns'
import { safeHttpUrl } from '../src/components/safeUrl'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StatusDividerItem } from '../src/workbench/agent-chat/MessageItems'
import { createLiveTracker, trackLiveItems } from '../src/workbench/agent-chat/transcript/liveItems'
import { firstSeenAt, projectJournalItems } from '../src/workbench/agent-chat/journalProjection'
import { workingAnnouncement } from '../src/workbench/agent-chat/transcript/LiveElapsed'
import {
  workspaceFileLocation,
  workspaceFilePath
} from '../src/workbench/agent-chat/transcript/filePath'
import {
  anchorScrollDelta,
  nextStick,
  shouldShowJumpToLatest,
  wasPrepended
} from '../src/workbench/agent-chat/transcript/scroll'
import type {
  ProjectedMessage,
  ProjectedStatus,
  ProjectedTimelineItem,
  ProjectedToolCall,
  ProjectedTurn
} from '../src/workbench/agent-chat/types'

let seq = 0
function tool(
  name: string,
  over: Partial<ProjectedToolCall> = {}
): ProjectedToolCall {
  seq += 1
  return {
    kind: 'tool-call',
    itemId: `t${seq}`,
    sequence: seq,
    observedAt: seq,
    name,
    state: 'completed',
    ...over
  }
}
function msg(
  role: ProjectedMessage['role'],
  text: string,
  over: Partial<ProjectedMessage> = {}
): ProjectedMessage {
  seq += 1
  return {
    kind: 'message',
    itemId: `m${seq}`,
    sequence: seq,
    observedAt: seq,
    role,
    text,
    state: 'completed',
    ...over
  }
}
function turn(state: string, over: Partial<ProjectedTurn> = {}): ProjectedTurn {
  seq += 1
  return {
    kind: 'turn',
    itemId: `u${seq}`,
    sequence: seq,
    observedAt: 1000,
    turnId: `turn${seq}`,
    state,
    ...over
  }
}
function status(over: Partial<ProjectedStatus> = {}): ProjectedStatus {
  seq += 1
  return { kind: 'status', itemId: `s${seq}`, sequence: seq, observedAt: seq, text: 'x', ...over }
}

describe('tool run sentences', () => {
  it('classifies tools', () => {
    expect(toolCategory({ name: 'Read' })).toBe('read')
    expect(toolCategory({ name: 'Bash' })).toBe('command')
    expect(toolCategory({ name: 'Edit' })).toBe('fileChange')
    expect(toolCategory({ name: 'Grep' })).toBe('search')
    expect(toolCategory({ name: 'WebSearch' })).toBe('webSearch')
    expect(toolCategory({ name: 'mcp__linear__get_issue' })).toBe('mcp')
    expect(toolCategory({ name: 'x', mcpIdentity: { server: 's', tool: 't' } })).toBe('mcp')
    expect(toolCategory({ name: 'TodoWrite' })).toBe('todoList')
    expect(toolCategory({ name: 'Weird' })).toBe('other')
  })

  it('counts per category in first-use order', () => {
    const calls = [tool('Read'), tool('Read'), tool('Bash'), tool('Read')]
    expect(toolRunSentence(calls, false)).toBe('Read 3 files and ran 1 command')
    expect(toolRunSentence([tool('Edit'), tool('Edit')], false)).toBe('Edited 2 files')
    expect(toolRunSentence([tool('Grep'), tool('Glob')], false)).toBe('Searched 2 times')
    expect(toolRunSentence([tool('WebSearch')], false)).toBe('Searched the web')
    expect(toolRunSentence([tool('mcp__a__b'), tool('mcp__a__c')], false)).toBe(
      'Used 2 integrations'
    )
    expect(toolRunSentence([tool('TodoWrite')], false)).toBe('Updated the plan')
    expect(toolRunSentence([tool('Bash'), tool('Bash')], false)).toBe('Ran 2 commands')
  })

  it('joins three clauses with an Oxford comma and uses present tense when live', () => {
    const calls = [tool('Read'), tool('Bash'), tool('Edit', { state: 'running' })]
    expect(toolRunSentence(calls, false)).toBe('Read 1 file, ran 1 command, and edited 1 file')
    const summary = summarizeToolRun(calls)
    expect(summary.live).toBe(true)
    expect(summary.sentence).toBe('Reading 1 file, running 1 command, and editing 1 file')
  })

  it('counts failed and interrupted calls', () => {
    const calls = [
      tool('Bash', { state: 'failed' }),
      tool('Bash', { state: 'failed', endedAs: 'interrupted' }),
      tool('Read')
    ]
    const s = summarizeToolRun(calls)
    expect(s).toMatchObject({ total: 3, failed: 1, interrupted: 1, running: 0, live: false })
    expect(toolRunOutcomeText(s)).toBe('1 failed · 1 interrupted')
    expect(toolRunOutcomeText({ failed: 0, interrupted: 0 })).toBe('')
  })

  it('labels call lines with verb and target', () => {
    expect(toolLineLabel(tool('Read', { input: { file_path: 'src/a.ts' } }))).toEqual({
      verb: 'Read',
      target: 'src/a.ts'
    })
    expect(toolLineLabel(tool('Bash', { state: 'running', input: { command: 'ls -la' } }))).toEqual({
      verb: 'Running',
      target: 'ls -la'
    })
    expect(toolLineLabel(tool('Edit', { state: 'failed', input: { path: 'b.ts' } })).verb).toBe(
      'Tried to edit'
    )
    expect(
      toolLineLabel(tool('x', { mcpIdentity: { server: 'Linear', tool: 'get issue' } })).target
    ).toBe('Linear · get issue')
  })
})

describe('run grouping', () => {
  it('merges standalone calls and inline tools into one run', () => {
    const a = tool('Read')
    const b = tool('Read')
    const withInline = msg('assistant', 'looking', { inlineTools: [tool('Grep'), tool('Bash')] })
    const c = tool('Edit')
    const { rows } = buildTranscript([a, b, withInline, c])
    expect(rows.map((r) => r.kind)).toEqual(['run', 'item', 'run'])
    // text row first, then its inline tools join the following standalone call
    const run = rows[2]
    expect(run.kind === 'run' && run.calls.length).toBe(3)
    const first = rows[0]
    expect(first.kind === 'run' && first.calls.length).toBe(2)
  })

  it('drops an empty assistant shell but keeps its tools', () => {
    const shell = msg('assistant', '', { inlineTools: [tool('Read'), tool('Read')] })
    const { rows } = buildTranscript([shell])
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('run')
  })

  it('splits runs at non-tool rows', () => {
    const { rows } = buildTranscript([tool('Read'), msg('assistant', 'hi'), tool('Read')])
    expect(rows.map((r) => r.kind)).toEqual(['run', 'item', 'run'])
  })
})

describe('turn segments and folding', () => {
  it('segments by turn item and user message', () => {
    const user = msg('user', 'go')
    const t = turn('completed', { durationMs: 80_000 })
    const read = tool('Read')
    const answer = msg('assistant', 'done')
    const { rows, responseEndIds } = buildTranscript([user, t, read, answer])
    expect(rows.map((r) => r.kind)).toEqual(['item', 'turn'])
    const row = rows[1]
    expect(row.kind).toBe('turn')
    if (row.kind !== 'turn') return
    expect(row.children.map((c) => c.kind)).toEqual(['run', 'item'])
    expect([...row.foldedKeys]).toEqual([`run:${read.itemId}`])
    expect(responseEndIds.has(answer.itemId)).toBe(true)
  })

  it('folds work and reasoning but never the last answer, failures, questions, approvals', () => {
    const reasoning = msg('reasoning', 'hmm')
    const early = msg('assistant', 'let me check')
    const read = tool('Read')
    const fail = status({ dividerKind: 'failure', text: 'boom' })
    const divider = status({ dividerKind: 'compaction' })
    const last = msg('assistant', 'all set')
    const approval = {
      kind: 'approval',
      itemId: 'ap',
      revision: 1,
      sequence: 1,
      observedAt: 1,
      title: 't',
      detail: null,
      options: [],
      resolution: { state: 'pending' }
    } as unknown as ProjectedTimelineItem
    const t = turn('completed')
    const { rows } = buildTranscript([t, reasoning, early, read, fail, divider, approval, last])
    const row = rows[0]
    if (row.kind !== 'turn') throw new Error('expected turn')
    expect(row.foldedKeys.has(reasoning.itemId)).toBe(true)
    expect(row.foldedKeys.has(early.itemId)).toBe(true)
    expect(row.foldedKeys.has(`run:${read.itemId}`)).toBe(true)
    expect(row.foldedKeys.has(fail.itemId)).toBe(false)
    expect(row.foldedKeys.has(divider.itemId)).toBe(false)
    expect(row.foldedKeys.has('ap')).toBe(false)
    expect(row.foldedKeys.has(last.itemId)).toBe(false)
  })

  it('never folds a running turn and hides actions while it works', () => {
    const t = turn('running')
    const answer = msg('assistant', 'partial')
    const { rows, responseEndIds } = buildTranscript([t, tool('Read'), answer])
    const row = rows[0]
    if (row.kind !== 'turn') throw new Error('expected turn')
    expect(row.foldedKeys.size).toBe(0)
    expect(responseEndIds.size).toBe(0)
    expect(foldTurnChildren(row.children, 'running').size).toBe(0)
  })

  it('keeps rows that outlive the turn visible', () => {
    const withAgents = msg('assistant', 'spawned', {
      subagents: [{ id: 'a', label: 'A', state: 'working' }]
    })
    const last = msg('assistant', 'end')
    const { rows } = buildTranscript([turn('completed'), withAgents, last])
    const row = rows[0]
    if (row.kind !== 'turn') throw new Error('expected turn')
    expect(row.foldedKeys.has(withAgents.itemId)).toBe(false)
  })

  it('only the last assistant text of a response gets actions', () => {
    const a1 = msg('assistant', 'first')
    const a2 = msg('assistant', 'second')
    const { responseEndIds } = buildTranscript([turn('completed'), a1, a2])
    expect([...responseEndIds]).toEqual([a2.itemId])
  })
})

describe('search reveal', () => {
  it('expands only when the match is inside a folded child', () => {
    const early = msg('assistant', 'needle early')
    const read = tool('Read')
    const last = msg('assistant', 'needle last')
    const row = buildTranscript([turn('completed'), early, read, last]).rows[0]
    if (row.kind !== 'turn') throw new Error('expected turn')
    expect(revealNeedsExpand(row, early.itemId)).toBe(true)
    expect(revealNeedsExpand(row, read.itemId)).toBe(true)
    expect(revealNeedsExpand(row, last.itemId)).toBe(false)
    expect(revealNeedsExpand(row, null)).toBe(false)
    const running = buildTranscript([turn('running'), early, read]).rows[0]
    if (running.kind !== 'turn') throw new Error('expected turn')
    expect(revealNeedsExpand(running, read.itemId)).toBe(false)
  })
})

describe('turn status text', () => {
  it('formats elapsed seconds', () => {
    expect(formatElapsedSeconds(12.9)).toBe('12s')
    expect(formatElapsedSeconds(80)).toBe('1m 20s')
    expect(formatElapsedSeconds(3723)).toBe('1h 2m 3s')
    expect(formatElapsedSeconds(-5)).toBe('0s')
  })

  it('shows a live clock while running', () => {
    const t = turn('running', { startedAt: 1_000 })
    expect(turnStatus(t, 13_000)).toEqual({ verdict: 'working', text: 'Working for 12s' })
  })

  it('prefers durationMs, then completedAt - startedAt', () => {
    expect(turnStatus(turn('completed', { durationMs: 80_000 }), 0).text).toBe('Worked for 1m 20s')
    expect(
      turnStatus(turn('completed', { startedAt: 1_000, completedAt: 6_000 }), 0).text
    ).toBe('Worked for 5s')
    expect(
      turnStatus(turn('completed', { durationMs: 2_000, startedAt: 0, completedAt: 90_000 }), 0).text
    ).toBe('Worked for 2s')
    expect(turnStatus(turn('completed'), 0).text).toBe('Worked')
  })

  it('maps interrupted and failed turns', () => {
    expect(turnStatus(turn('interrupted', { durationMs: 4_000 }), 0).text).toBe(
      'Interrupted after 4s'
    )
    expect(turnStatus(turn('completed', { outcome: 'cancellation', durationMs: 4_000 }), 0).text).toBe(
      'Interrupted after 4s'
    )
    expect(turnStatus(turn('completed', { outcome: 'failure', durationMs: 61_000 }), 0).text).toBe(
      'Failed after 1m 1s'
    )
    expect(turnStatus(turn('unverifiable', { durationMs: 3_000 }), 0).text).toBe('Worked for 3s')
  })
})

describe('reasoning label', () => {
  it('reads Thinking… live and Thought for Ns when done', () => {
    expect(reasoningLabel({ state: 'running', observedAt: 1000 })).toBe('Thinking…')
    expect(reasoningLabel({ state: 'completed', observedAt: 1000, completedAt: 5000 })).toBe(
      'Thought for 4s'
    )
    expect(reasoningLabel({ state: 'completed', observedAt: 1000 })).toBe('Thought')
  })
})

describe('long user messages', () => {
  it('folds past 12 lines or 1200 chars', () => {
    expect(userMessageFolds('short')).toBe(false)
    expect(userMessageFolds(Array.from({ length: 12 }, () => 'x').join('\n'))).toBe(false)
    expect(userMessageFolds(Array.from({ length: 13 }, () => 'x').join('\n'))).toBe(true)
    expect(userMessageFolds('a'.repeat(1201))).toBe(true)
    expect(foldedUserMessage('a'.repeat(2000))).toHaveLength(1200)
    expect(foldedUserMessage(Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n')).split('\n')).toHaveLength(12)
  })
})

describe('failure notices', () => {
  it('only long or multi-line failures get details', () => {
    expect(splitFailureText('boom')).toEqual({ summary: 'boom', hasDetails: false })
    const long = splitFailureText(`first line\n${'x'.repeat(300)}`)
    expect(long.hasDetails).toBe(true)
    expect(long.summary).toBe('first line')
    expect(splitFailureText('y'.repeat(200)).hasDetails).toBe(true)
  })
})

describe('workspace file paths', () => {
  it('accepts clear paths and strips location suffixes', () => {
    expect(workspaceFilePath('src/a/b.ts')).toBe('src/a/b.ts')
    expect(workspaceFilePath('./src/a.tsx')).toBe('src/a.tsx')
    expect(workspaceFilePath('src/a.ts:42')).toBe('src/a.ts')
    expect(workspaceFilePath('src/a.ts:42:7')).toBe('src/a.ts')
    expect(workspaceFilePath('src/a.ts#L10-L20')).toBe('src/a.ts')
    expect(workspaceFilePath('/Users/me/repo/README.md', '/Users/me/repo')).toBe('README.md')
    expect(workspaceFilePath('/Users/me/repo/src/a.ts:3', '/Users/me/repo/')).toBe('src/a.ts')
    expect(workspaceFilePath('package.json')).toBe('package.json')
    expect(workspaceFilePath('.github/workflows/ci.yml')).toBe('.github/workflows/ci.yml')
  })

  it('rejects other schemes, traversal, prose and non-paths', () => {
    for (const bad of [
      'https://example.com/a.ts',
      'javascript:alert(1)',
      'mailto:a@b.c',
      'file:///etc/passwd',
      '../secret.ts',
      'a/../b.ts',
      '~/x.ts',
      'hello',
      'v1.2.3',
      'e.g.',
      'two words.ts',
      'src/',
      'foo()',
      '$HOME/a.ts',
      ''
    ]) {
      expect(workspaceFilePath(bad)).toBeNull()
    }
    expect(workspaceFilePath(null)).toBeNull()
  })

  it('links bare file:line references, not URLs', () => {
    expect(workspaceFilePath('index.ts:42')).toBe('index.ts')
    expect(workspaceFilePath('index.ts:42:7')).toBe('index.ts')
    expect(workspaceFilePath('src/a.ts:10')).toBe('src/a.ts')
    expect(workspaceFilePath('README.md:3')).toBe('README.md')
    expect(workspaceFilePath('package.json:5')).toBe('package.json')
    expect(workspaceFilePath('README.md')).toBe('README.md')
    expect(workspaceFilePath('https://x.y/a.ts')).toBeNull()
    expect(workspaceFilePath('mailto:a@b.c')).toBeNull()
    expect(workspaceFilePath('javascript:alert(1)')).toBeNull()
    expect(workspaceFilePath('data:text/plain,a.txt')).toBeNull()
  })

  it('links absolute paths only inside the worktree root', () => {
    expect(workspaceFilePath('/etc/passwd.txt')).toBeNull()
    expect(workspaceFilePath('/Users/me/repo/README.md')).toBeNull()
    expect(workspaceFilePath('/Users/me/other/README.md', '/Users/me/repo')).toBeNull()
    expect(workspaceFilePath('/Users/me/repo-evil/a.ts', '/Users/me/repo')).toBeNull()
  })
})

describe('safeHttpUrl', () => {
  it('returns normalized http(s) hrefs only and never throws', () => {
    expect(safeHttpUrl('https://x.y/a b')).toBe('https://x.y/a%20b')
    expect(safeHttpUrl('  http://x.y  ')).toBe('http://x.y/')
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x.y', 'x.y/a', '', '  ', 'http://']) {
      expect(safeHttpUrl(bad)).toBeNull()
    }
    expect(safeHttpUrl(null)).toBeNull()
    expect(safeHttpUrl(undefined)).toBeNull()
  })
})

describe('turn segmentation with steering', () => {
  it('keeps a user message sent mid-turn inside the running turn', () => {
    const t = turn('running', { turnId: 'T1' })
    const a1 = msg('assistant', 'working on it')
    const steer = msg('user', 'actually use bun')
    const a2 = msg('assistant', 'switching to bun')
    const { rows } = buildTranscript([t, a1, steer, a2])
    const turns = rows.filter((r) => r.kind === 'turn') as TurnRow[]
    expect(turns).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(turns[0].children.map((c) => c.key)).toEqual([a1.itemId, steer.itemId, a2.itemId])
  })

  it('still ends a settled turn at the next user message', () => {
    const t = turn('completed')
    const a1 = msg('assistant', 'done')
    const u = msg('user', 'next')
    const { rows } = buildTranscript([t, a1, u])
    expect(rows.map((r) => r.kind)).toEqual(['turn', 'item'])
  })
})

describe('turn clocks', () => {
  it('clamps a host start in the client future to the first sighting', () => {
    expect(liveTurnStart(5_000, 1_000)).toBe(1_000)
    expect(liveTurnStart(500, 1_000)).toBe(500)
    expect(liveTurnStart(undefined, 1_000)).toBe(1_000)
  })

  it('settled turns use host stamps only and never go negative', () => {
    const t = turn('completed', { startedAt: 9_000, completedAt: 4_000, observedAt: 1_000_000 })
    expect(turnStatus(t, 9_999_999).text).toBe('Worked for 0s')
    const u = turn('completed', { startedAt: 1_000, completedAt: 81_000, observedAt: 1_000_000 })
    expect(turnStatus(u, 9_999_999).text).toBe('Worked for 1m 20s')
  })

  it('a running turn counts from the latched client start', () => {
    const t = turn('running', { startedAt: 90_000 })
    expect(turnStatus(t, 12_000, liveTurnStart(t.startedAt, 10_000)).text).toBe('Working for 2s')
  })
})

describe('interrupted calls', () => {
  it('isInterruptedCall agrees with the run summary', () => {
    const calls = [
      tool('Bash', { state: 'failed', endedAs: 'cancelled' }),
      tool('Bash', { state: 'failed' }),
      tool('Bash', { state: 'completed', endedAs: 'interrupted' })
    ]
    const s = summarizeToolRun(calls)
    expect(calls.filter(isInterruptedCall).length).toBe(s.interrupted)
    expect(s.failed).toBe(1)
  })
})

describe('scroll rules', () => {
  it('re-attaches near the bottom and detaches only on a reader gesture', () => {
    expect(nextStick(false, 10, false)).toBe(true)
    expect(nextStick(true, 500, false)).toBe(true) // content grew, no gesture
    expect(nextStick(true, 500, true)).toBe(false) // reader scrolled away
    expect(nextStick(false, 500, false)).toBe(false)
    expect(nextStick(true, 48, true)).toBe(true) // threshold is inclusive
    expect(nextStick(true, 49, true)).toBe(false)
  })

  it('shows jump-to-latest only when detached with content below', () => {
    expect(shouldShowJumpToLatest(false, 300, true)).toBe(true)
    expect(shouldShowJumpToLatest(true, 300, true)).toBe(false)
    expect(shouldShowJumpToLatest(false, 20, true)).toBe(false)
    expect(shouldShowJumpToLatest(false, 300, false)).toBe(false)
  })

  it('detects prepends and computes the anchor delta', () => {
    expect(wasPrepended(['c', 'd'], ['a', 'b', 'c', 'd'])).toBe(true)
    expect(wasPrepended(['c', 'd'], ['c', 'd', 'e'])).toBe(false)
    expect(wasPrepended([], ['a'])).toBe(false)
    expect(wasPrepended(['c', 'd'], ['a', 'c', 'x', 'd'])).toBe(false)
    expect(anchorScrollDelta(120, 620)).toBe(500)
  })
})

describe('row stabilization', () => {
  const clone = <T,>(v: T): T => structuredClone(v)

  it('reuses unchanged rows and children, replaces only the changed ones', () => {
    const t = turn('completed')
    const answer = msg('assistant', 'done')
    const read = tool('Read')
    const user = msg('user', 'go')
    const prev = buildTranscript([user, t, read, answer]).rows
    // A fresh projection: every object is new, one message's text changed.
    const changed = clone(answer)
    changed.text = 'done!'
    const next = stabilizeRows(prev, buildTranscript([clone(user), clone(t), clone(read), changed]).rows)
    expect(next[0]).toBe(prev[0]) // user row
    const prevTurn = prev[1] as TurnRow
    const nextTurn = next[1] as TurnRow
    expect(nextTurn).not.toBe(prevTurn)
    expect(nextTurn.children[0]).toBe(prevTurn.children[0]) // tool run unchanged
    expect(nextTurn.children[1]).not.toBe(prevTurn.children[1]) // answer changed
  })

  it('returns the previous turn row when nothing changed', () => {
    const items = [turn('completed'), tool('Read'), msg('assistant', 'ok')]
    const prev = buildTranscript(items).rows
    const next = stabilizeRows(prev, buildTranscript(clone(items)).rows)
    expect(next[0]).toBe(prev[0])
  })

  it('compares structurally, including sets', () => {
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true)
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false)
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(deepEqual(new Set(['x']), new Set(['x']))).toBe(true)
    expect(deepEqual(new Set(['x']), new Set(['y']))).toBe(false)
  })

  it('carries the action-bar decision on each child', () => {
    const early = msg('assistant', 'early')
    const last = msg('assistant', 'last')
    const row = buildTranscript([turn('completed'), early, tool('Read'), last]).rows[0] as TurnRow
    const flags = row.children.flatMap((c) => (c.kind === 'item' ? [[c.key, c.showActions]] : []))
    expect(flags).toEqual([
      [early.itemId, false],
      [last.itemId, true]
    ])
  })
})

describe('absolute paths inside the worktree', () => {
  const root = '/Users/me/repo'
  it('links them workspace-relative, with and without a line', () => {
    expect(workspaceFilePath('/Users/me/repo/src/a.ts', root)).toBe('src/a.ts')
    expect(workspaceFileLocation('/Users/me/repo/src/a.ts', root)).toEqual({ path: 'src/a.ts' })
    expect(workspaceFileLocation('/Users/me/repo/src/a.ts:12', root)).toEqual({ path: 'src/a.ts', line: 12 })
    expect(workspaceFileLocation('/Users/me/repo/src/a.ts:12:4', `${root}/`)).toEqual({
      path: 'src/a.ts',
      line: 12
    })
    expect(workspaceFileLocation('src/a.ts#L7-L9')).toEqual({ path: 'src/a.ts', line: 7 })
  })

  it('leaves paths outside the root, sharing its prefix, or without a root as text', () => {
    expect(workspaceFilePath('/Users/other/x.ts', root)).toBeNull()
    expect(workspaceFilePath('/repo-other/src/a.ts', '/repo')).toBeNull()
    expect(workspaceFilePath('/repo/../etc/a.ts', '/repo')).toBeNull()
    expect(workspaceFilePath('/Users/me/repo/src/a.ts')).toBeNull()
    expect(workspaceFileLocation('/repo-other/src/a.ts:3', '/repo')).toBeNull()
  })

  it('rejects doubled slashes after the root', () => {
    expect(workspaceFilePath('/repo//src/a.ts', '/repo')).toBeNull()
    expect(workspaceFilePath('/repo/src//a.ts', '/repo')).toBeNull()
    expect(workspaceFilePath('/repo/src/a.ts', '/repo')).toBe('src/a.ts')
  })
})

describe('live-only failure announcements', () => {
  it('treats the opening history as silent and later arrivals as live', () => {
    const t = createLiveTracker()
    trackLiveItems(t, [], false) // first render, before the load starts
    trackLiveItems(t, [], true)
    trackLiveItems(t, ['h1', 'h2'], false)
    trackLiveItems(t, ['h1', 'h2', 'n1'], false)
    expect([...t.live]).toEqual(['n1'])
    trackLiveItems(t, ['h1', 'h2', 'n1', 'n2'], false)
    expect(t.live.has('h1')).toBe(false)
    expect(t.live.has('n2')).toBe(true)
  })

  it('keeps older pages ("Load earlier messages") silent, newer arrivals live', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['h5', 'h6'], false, [5, 6])
    trackLiveItems(t, ['h3', 'h4', 'h5', 'h6'], false, [3, 4, 5, 6]) // prepended page
    expect(t.live.size).toBe(0)
    trackLiveItems(t, ['h3', 'h4', 'h5', 'h6', 'n7'], false, [3, 4, 5, 6, 7])
    expect([...t.live]).toEqual(['n7'])
  })

  it('keeps history that reappears after a reload silent', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['a1', 'a2'], false, [1, 2])
    trackLiveItems(t, [], false, []) // reload clears the projection
    trackLiveItems(t, ['a0', 'a1', 'a2'], false, [0, 1, 2]) // wider page returns, incl. an unseen older id
    expect(t.live.size).toBe(0)
    trackLiveItems(t, ['a0', 'a1', 'a2', 'a3'], false, [0, 1, 2, 3])
    expect([...t.live]).toEqual(['a3'])
  })

  it('does not let an optimistic row hide later live items', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['h1'], false, [1])
    trackLiveItems(t, ['h1', 'opt-x'], false, [1, Number.MAX_SAFE_INTEGER - 1])
    trackLiveItems(t, ['h1', 'opt-x', 'n2'], false, [1, Number.MAX_SAFE_INTEGER - 1, 2])
    expect(t.live.has('n2')).toBe(true)
  })

  it('treats items already present on first sight as history, and an empty load as ready', () => {
    const cached = createLiveTracker()
    trackLiveItems(cached, ['a'], false)
    expect(cached.live.size).toBe(0)
    const empty = createLiveTracker()
    trackLiveItems(empty, [], true)
    trackLiveItems(empty, [], false)
    trackLiveItems(empty, ['x'], false)
    expect(empty.live.has('x')).toBe(true)
  })

  it('orders by (sequence, sequenceIndex): same sequence, later index is live', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['a', 'b'], false, [5, 5], [0, 1])
    trackLiveItems(t, ['a', 'b', 'c'], false, [5, 5, 5], [0, 1, 2])
    expect(t.live.has('c')).toBe(true)
  })

  it('announces a late out-of-order live item but not an older page', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['h5', 'h9'], false, [5, 9], [0, 0])
    trackLiveItems(t, ['h5', 'late7', 'h9'], false, [5, 7, 9], [0, 0, 0])
    expect(t.live.has('late7')).toBe(true)
    trackLiveItems(t, ['old2', 'h5', 'late7', 'h9'], false, [2, 5, 7, 9], [0, 0, 0, 0])
    expect(t.live.has('old2')).toBe(false)
  })

  it('ignores fallback sequences (undefined) when ordering', () => {
    const t = createLiveTracker()
    trackLiveItems(t, ['a', 'b'], false, [undefined, undefined])
    expect(t.maxSequence).toBe(-Infinity)
    expect(t.minSequence).toBe(Infinity)
  })

  it('keys first-seen times by session and refreshes on read', () => {
    expect(firstSeenAt('x', 100, 's1')).toBe(100)
    expect(firstSeenAt('x', 200, 's2')).toBe(200) // same id, other session: own time
    expect(firstSeenAt('x', 999, 's1')).toBe(100)
    // Keep 'keep' hot while flooding past the limit: it must survive eviction.
    firstSeenAt('keep', 1, 'lru')
    for (let i = 0; i < 5100; i++) {
      firstSeenAt(`f${i}`, 2, 'lru')
      if (i % 100 === 0) firstSeenAt('keep', 3, 'lru')
    }
    expect(firstSeenAt('keep', 3, 'lru')).toBe(1)
    expect(firstSeenAt('f0', 7, 'lru')).toBe(7) // cold entry was evicted
  })

  it('never caches projections of items without a real id', () => {
    const a = projectJournalItems([{ kind: 'message', role: 'user', text: 'hi' }], { sessionId: 's' })
    const b = projectJournalItems([{ kind: 'message', role: 'user', text: 'yo' }], { sessionId: 's' })
    expect(a.items).toHaveLength(1)
    expect(b.items).toHaveLength(1)
    expect(a.sequenceMeta?.size).toBe(0)
  })

  it('renders the failure alert only when live', () => {
    const failure = status({ dividerKind: 'failure', text: 'boom' })
    const history = renderToStaticMarkup(createElement(StatusDividerItem, { status: failure }))
    const live = renderToStaticMarkup(createElement(StatusDividerItem, { status: failure, live: true }))
    expect(history).toContain('boom')
    expect(history).not.toContain('role="alert"')
    expect(live).toContain('role="alert"')
  })

  it('announces the working state, never the ticking seconds', () => {
    expect(workingAnnouncement(true, true)).toBe('Working')
    expect(workingAnnouncement(false, true)).toBe('Done')
    expect(workingAnnouncement(false, false)).toBe('')
  })
})
