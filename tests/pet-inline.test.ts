import { describe, expect, it } from 'vitest'
import {
  PET_BUBBLE_AUTO_DISMISS_MS,
  autoDismissSignatures,
  bubbleSignature,
  buildPendingDetail,
  pruneDismissed,
  selectVisibleBubbles,
} from '../src/components/pet/petInline'
import type { PetAttentionItem } from '../src/components/pet/petBridgeTypes'

const item = (o: Partial<PetAttentionItem>): PetAttentionItem => ({
  id: 'session:1',
  kind: 'working',
  title: 't',
  subtitle: 's',
  ...o,
})

describe('pet bubbles', () => {
  it('auto-dismisses after 3s', () => {
    expect(PET_BUBBLE_AUTO_DISMISS_MS).toBe(3000)
  })

  it('only non-waiting bubbles auto-dismiss', () => {
    const vis = [item({ id: 'a', kind: 'waiting' }), item({ id: 'b', kind: 'done' })]
    expect(autoDismissSignatures(vis)).toEqual(['b|done'])
  })

  it('dismissed bubbles stay hidden until state changes', () => {
    const working = item({ kind: 'working' })
    const dismissed = new Set([bubbleSignature(working)])
    expect(selectVisibleBubbles([working], dismissed)).toEqual([])
    expect(selectVisibleBubbles([item({ kind: 'done' })], dismissed)).toHaveLength(1)
    const q1 = item({ kind: 'waiting', waitingPrompt: 'one' })
    const d2 = new Set([bubbleSignature(q1)])
    expect(selectVisibleBubbles([item({ kind: 'waiting', waitingPrompt: 'two' })], d2)).toHaveLength(1)
  })

  it('prunes dismissals for items that left', () => {
    const a = item({ id: 'a' })
    const d = new Set([bubbleSignature(a), 'gone|working'])
    expect([...pruneDismissed(d, [a])]).toEqual([bubbleSignature(a)])
    expect(pruneDismissed(new Set([bubbleSignature(a)]), [a])).toBeInstanceOf(Set)
  })
})

describe('buildPendingDetail', () => {
  it('maps approvals with destructive options', () => {
    const d = buildPendingDetail({
      pendingApprovals: [
        {
          title: 'Bash',
          detail: 'rm -rf x',
          description: undefined,
          options: [
            { id: 'a', label: 'Allow', intent: 'allow_once' },
            { id: 'r', label: 'Deny', intent: 'reject_once' },
          ],
        },
      ],
      pendingQuestions: [],
    })
    expect(d?.kind).toBe('approval')
    expect(d?.prompt).toBe('Bash: rm -rf x')
    expect(d?.options.map((o) => o.destructive)).toEqual([false, true])
    expect(d?.allowFreeText).toBe(false)
  })

  it('maps questions with free text', () => {
    const d = buildPendingDetail({
      pendingApprovals: [],
      pendingQuestions: [
        {
          question: 'Which?',
          options: [{ id: 'x', label: 'X' }],
          questions: [{ id: 'q1', question: 'Which?', options: [{ id: 'x', label: 'X' }] }],
          freeTextQuestionId: undefined,
        },
      ],
    })
    expect(d).toMatchObject({ kind: 'question', prompt: 'Which?', allowFreeText: true })
    expect(d?.options).toEqual([{ id: 'x', label: 'X', destructive: false }])
  })

  it('returns null with nothing pending', () => {
    expect(buildPendingDetail({ pendingApprovals: [], pendingQuestions: [] })).toBeNull()
  })
})
