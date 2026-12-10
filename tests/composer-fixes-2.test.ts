import { describe, expect, it } from 'vitest'
import { mergeRefusedText } from '../src/workbench/agent-chat/composer/refusedSend'
import { rankSlashItems } from '../src/workbench/agent-chat/composer/pickerLogic'
import { collectUserHistory } from '../src/workbench/agent-chat/composer/historyRecall'
import { withReplyContext } from '../src/workbench/agent-chat/composer/replyQuote'
import { loadDraft, saveDraft } from '../src/workbench/agent-chat/composer/draftStorage'

describe('refused sends never lose words', () => {
  it('puts the refused text first and keeps what was typed meanwhile', () => {
    expect(mergeRefusedText('next idea', 'long prompt')).toBe('long prompt\n\nnext idea')
    expect(mergeRefusedText('', 'long prompt')).toBe('long prompt')
    expect(mergeRefusedText('long prompt', 'long prompt')).toBe('long prompt')
  })
})

describe('slash picker', () => {
  it('ranks a fully typed command above longer commands it prefixes', () => {
    const cmds = [
      { name: '/review-pr', description: 'PR', kind: 'command' as const },
      { name: '/review', description: 'Review', kind: 'command' as const }
    ]
    expect(rankSlashItems(cmds, 'review').map((c) => c.name)).toEqual(['/review', '/review-pr'])
    expect(rankSlashItems(cmds, 'rev').map((c) => c.name)).toEqual(['/review-pr', '/review'])
  })
})

describe('draft storage under quota', () => {
  it('evicts the oldest drafts and keeps the newest when storage is full', () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      removeItem: (k: string) => void data.delete(k),
      setItem: (k: string, v: string) => {
        if (v.length > 200) throw new Error('QuotaExceededError')
        data.set(k, v)
      }
    }
    saveDraft(storage, 'session:a', { text: 'a'.repeat(60), skills: [] }, 1)
    saveDraft(storage, 'session:b', { text: 'b'.repeat(60), skills: [] }, 2)
    saveDraft(storage, 'session:c', { text: 'c'.repeat(60), skills: [] }, 3)
    expect(loadDraft(storage, 'session:c')?.text).toBe('c'.repeat(60))
    expect(loadDraft(storage, 'session:a')).toBeNull()
  })
})

describe('history recall', () => {
  it('recalls a reply without its quote block', () => {
    const quoted = withReplyContext('yes, do that', { author: 'agent', text: 'Shall I?' }, 'Claude')
    expect(quoted).not.toBe('yes, do that')
    expect(collectUserHistory([{ kind: 'message', role: 'user', text: quoted }])).toEqual(['yes, do that'])
  })
})
