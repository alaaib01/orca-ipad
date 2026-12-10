import { describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../src/rpc'
import type { PetPendingDetail } from '../src/components/pet/petBridgeTypes'
import { PET_OPTION_ANSWER_PREFIX } from '../src/components/pet/petInline'
import {
  endedTurns,
  interpretSpokenAnswer,
  nextWaiting,
  speakerName,
  spokenPrompt,
  waitKey
} from '../src/components/handsfree/handsFree'

const session = (over: Partial<AgentSessionStatusSummary>): AgentSessionStatusSummary => ({
  sessionId: 's',
  workspaceId: 'w',
  agent: 'claude',
  status: 'working',
  ...over
})

const approval: PetPendingDetail = {
  kind: 'approval',
  prompt: 'Run tests: pnpm test',
  options: [
    { id: 'allow', label: 'Allow once', destructive: false },
    { id: 'deny', label: 'Deny', destructive: true }
  ],
  allowFreeText: false
}
const question: PetPendingDetail = {
  kind: 'question',
  prompt: 'Which database?',
  options: [
    { id: 'pg', label: 'Postgres', destructive: false },
    { id: 'my', label: 'MySQL', destructive: false }
  ],
  allowFreeText: true
}

describe('waiting chats', () => {
  it('asks the oldest unhandled wait first', () => {
    const a = session({ sessionId: 'a', status: 'attention', statusStartedAt: 20 })
    const b = session({ sessionId: 'b', awaitsApproval: { tool: 'Bash' }, statusStartedAt: 10 })
    const c = session({ sessionId: 'c', status: 'working' })
    expect(nextWaiting([a, b, c], new Set())?.sessionId).toBe('b')
    expect(nextWaiting([a, b, c], new Set([waitKey(b)]))?.sessionId).toBe('a')
    expect(nextWaiting([c], new Set())).toBeNull()
  })

  it('finds turns that ended between snapshots', () => {
    const before = new Map([
      ['a', 'working'],
      ['b', 'idle']
    ])
    const now = [session({ sessionId: 'a', status: 'idle' }), session({ sessionId: 'b', status: 'idle' })]
    expect(endedTurns(before, now).map((s) => s.sessionId)).toEqual(['a'])
  })
})

describe('spoken prompts', () => {
  it('names the agent and place and lists options', () => {
    const who = speakerName({ agent: 'codex', conversationName: '' }, 'api-server')
    expect(who).toBe('Codex in api-server')
    expect(spokenPrompt(who, approval)).toContain('Say approve or deny')
    expect(spokenPrompt(who, question)).toContain('Options: Postgres, or MySQL.')
    expect(spokenPrompt(who, null)).toContain('is waiting for you')
  })
})

describe('interpretSpokenAnswer', () => {
  it('maps approval replies', () => {
    expect(interpretSpokenAnswer('Yes, go ahead.', approval)).toMatchObject({ value: '__approve__' })
    expect(interpretSpokenAnswer('no', approval)).toMatchObject({ value: '__deny__' })
    expect(interpretSpokenAnswer('allow once', approval)).toMatchObject({
      value: `${PET_OPTION_ANSWER_PREFIX}allow`
    })
    expect(interpretSpokenAnswer('banana', approval)).toMatchObject({ kind: 'repeat' })
  })

  it('maps question replies by label, number or ordinal, else free text', () => {
    expect(interpretSpokenAnswer('Postgres', question)).toMatchObject({ value: 'Postgres' })
    expect(interpretSpokenAnswer('option 2', question)).toMatchObject({ value: 'MySQL' })
    expect(interpretSpokenAnswer('the second one', question)).toMatchObject({ value: 'MySQL' })
    expect(interpretSpokenAnswer('Use SQLite instead', question)).toMatchObject({
      kind: 'answer',
      value: 'Use SQLite instead'
    })
  })

  it('understands control words', () => {
    expect(interpretSpokenAnswer('skip', question).kind).toBe('skip')
    expect(interpretSpokenAnswer('say that again', question).kind).toBe('repeat')
    expect(interpretSpokenAnswer('stop listening', null).kind).toBe('stop')
    expect(interpretSpokenAnswer('', null).kind).toBe('repeat')
    expect(interpretSpokenAnswer('Ship it', null)).toMatchObject({ kind: 'answer', value: 'Ship it' })
  })
})
