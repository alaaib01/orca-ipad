import { beforeEach, describe, expect, it } from 'vitest'
import {
  REPLY_EXCERPT_MAX,
  replyExcerpt,
  replyQuoteOf,
  sendCarriesReply,
  withReplyContext
} from '../src/workbench/agent-chat/composer/replyQuote'
import {
  clearReplyTarget,
  getReplyTarget,
  setReplyTarget
} from '../src/workbench/agent-chat/composer/replyStore'

describe('reply quote', () => {
  it('quotes an agent message ahead of the words, matching orca-new', () => {
    const body = withReplyContext('yes, do it', { text: 'Shall I refactor?\nIt touches 3 files.' }, 'Claude')
    expect(body).toBe(
      '> Replying to the earlier message from Claude:\n> Shall I refactor?\n> It touches 3 files.\n\nyes, do it'
    )
  })

  it('uses the own-message head for a user target and a bare reply when no words', () => {
    expect(withReplyContext('', { author: 'user', text: 'hi' }, 'Claude')).toBe(
      '> Replying to my earlier message:\n> hi'
    )
  })

  it('reads a sent quote back out', () => {
    const sent = withReplyContext('ok', { text: 'a\n\nb' }, 'Codex')
    expect(replyQuoteOf(sent)).toEqual({ author: 'agent', label: 'Codex', excerpt: 'a\n\nb', rest: 'ok' })
    expect(replyQuoteOf('plain text')).toBeNull()
    expect(replyQuoteOf('> Replying to my earlier message:\nno quote')).toBeNull()
  })

  it('caps the excerpt, strips markdown markers and an earlier quote', () => {
    const long = 'x'.repeat(REPLY_EXCERPT_MAX + 50)
    const cut = replyExcerpt(long)
    expect(Array.from(cut)).toHaveLength(REPLY_EXCERPT_MAX)
    expect(cut.endsWith('…')).toBe(true)
    expect(replyExcerpt('## Title\n- item\n```\ncode\n```')).toBe('Title\nitem\ncode')
    const nested = withReplyContext('mine', { text: 'old' }, 'Claude')
    expect(replyExcerpt(nested)).toBe('mine')
  })

  it('keeps the reply for commands but not for messages with images', () => {
    expect(sendCarriesReply('/compact', 0)).toBe(false)
    expect(sendCarriesReply('/compact', 1)).toBe(true)
    expect(sendCarriesReply('hello', 0)).toBe(true)
  })
})

describe('reply store', () => {
  beforeEach(() => clearReplyTarget())
  it('sets and clears the single target', () => {
    setReplyTarget({ itemId: 'm1', text: 'hello' })
    expect(getReplyTarget()?.itemId).toBe('m1')
    setReplyTarget({ itemId: 'm2', text: 'again' })
    expect(getReplyTarget()?.itemId).toBe('m2')
    clearReplyTarget()
    expect(getReplyTarget()).toBeNull()
    setReplyTarget(null)
    expect(getReplyTarget()).toBeNull()
  })
})
