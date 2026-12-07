import { describe, expect, it, vi } from 'vitest'
import {
  HOST_FIND_CAPABILITY,
  hostFindAvailable,
  isFindUnsupportedError
} from '../src/workbench/agent-chat/session/hostFind'
import { isPermanentReadRefusal, retryDelayMs } from '../src/workbench/agent-chat/session/currentRequests'
import { continueAccepted, continueOutcomeAccepted } from '../src/workbench/agent-chat/session/continuation'
import { applyRefusedSend } from '../src/workbench/agent-chat/session/sendRefusal'

describe('host find gate', () => {
  it('is only available when the host advertises the capability', () => {
    expect(hostFindAvailable(() => false)).toBe(false)
    expect(hostFindAvailable((c) => c === HOST_FIND_CAPABILITY)).toBe(true)
  })

  it('matches a refusal by error code only, never by message text', () => {
    expect(isFindUnsupportedError({ code: 'method_not_allowed' })).toBe(true)
    expect(isFindUnsupportedError({ response: { error: { code: 'method_not_found' } } })).toBe(true)
    expect(isFindUnsupportedError(new Error('method not allowed'))).toBe(false)
    expect(isFindUnsupportedError({ code: 'timeout', message: 'unknown method' })).toBe(false)
    expect(isFindUnsupportedError(null)).toBe(false)
  })
})

describe('current-requests retry rules (orca-new)', () => {
  const journal = (reason: string) => ({
    code: 'rpc_error',
    data: { refusal: { code: 'agent_session_journal_unreadable', details: { reason } } }
  })

  it('stops for a missing method or a journal that can never be read', () => {
    expect(isPermanentReadRefusal({ code: 'method_not_found' })).toBe(true)
    expect(isPermanentReadRefusal({ code: 'method_not_supported' })).toBe(true)
    expect(isPermanentReadRefusal(journal('journalCorrupt'))).toBe(true)
    expect(isPermanentReadRefusal(journal('journalWrittenByNewerOrca'))).toBe(true)
  })

  it('keeps retrying transport failures, a still-attaching session and other unreadable reasons', () => {
    expect(isPermanentReadRefusal({ code: 'session_not_found' })).toBe(false)
    expect(isPermanentReadRefusal({ code: 'structured_agent_session_unsupported' })).toBe(false)
    expect(isPermanentReadRefusal(journal('someTransientReason'))).toBe(false)
    expect(isPermanentReadRefusal(new Error('socket closed'))).toBe(false)
  })

  it('backs off 750 ms doubling to 30 s, with jitter that only shortens by up to a quarter', () => {
    expect(retryDelayMs(0, () => 1)).toBe(750)
    expect(retryDelayMs(0, () => 0)).toBe(Math.round(750 * 0.75))
    expect(retryDelayMs(3, () => 1)).toBe(6000)
    expect(retryDelayMs(20, () => 1)).toBe(30_000)
    expect(retryDelayMs(2, () => 0.2)).not.toBe(retryDelayMs(2, () => 0.9))
  })
})

describe('continue outcomes', () => {
  it('refused and superseded are not accepted', async () => {
    expect(continueOutcomeAccepted('refused')).toBe(false)
    expect(continueOutcomeAccepted('superseded')).toBe(false)
    expect(continueOutcomeAccepted('accepted')).toBe(true)
    expect(continueOutcomeAccepted(undefined)).toBe(true)
    expect(await continueAccepted(Promise.resolve({ outcome: 'superseded' }))).toBe(false)
    expect(await continueAccepted(Promise.reject(new Error('x')))).toBe(false)
    expect(await continueAccepted(Promise.resolve({ outcome: 'accepted' }))).toBe(true)
  })
})

describe('refused send', () => {
  const run = (restoreInput: boolean, withHook: boolean) => {
    const calls: string[] = []
    applyRefusedSend({
      restoreInput,
      onRefused: withHook ? () => calls.push('refused') : undefined,
      restoreText: () => calls.push('text'),
      restoreAttachments: () => calls.push('attachments')
    })
    return calls
  }

  it('restores text only when asked, always the attachments', () => {
    expect(run(true, false)).toEqual(['text', 'attachments'])
    expect(run(false, false)).toEqual(['attachments'])
  })

  it('calls onRefused on every refusal, and the caller owns the text when restoreInput is false', () => {
    expect(run(false, true)).toEqual(['attachments', 'refused'])
    expect(run(true, true)).toEqual(['text', 'attachments', 'refused'])
    const hook = vi.fn()
    applyRefusedSend({ restoreInput: false, onRefused: hook, restoreText: vi.fn(), restoreAttachments: vi.fn() })
    expect(hook).toHaveBeenCalledOnce()
  })
})
