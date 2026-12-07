import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageBubbleItem } from '../src/workbench/agent-chat/MessageItems'
import type { ProjectedMessage } from '../src/workbench/agent-chat/types'

const base = { kind: 'message' as const, sequence: 1, observedAt: 1_700_000_000_000 }
const render = (msg: ProjectedMessage, props = {}) =>
  renderToStaticMarkup(createElement(MessageBubbleItem, { msg, ...props }))

describe('message bubble actions and images', () => {
  it('offers Reply on user and finished assistant messages, not on a working one', () => {
    const user = render({ ...base, itemId: 'u', role: 'user', text: 'hi' })
    expect(user).toContain('aria-label="Reply to your message"')
    const done = render({ ...base, itemId: 'a', role: 'assistant', text: 'ok' }, { agentLabel: 'Claude' })
    expect(done).toContain('aria-label="Reply to Claude"')
    const working = render({ ...base, itemId: 'b', role: 'assistant', text: 'ok' }, { showActions: false })
    expect(working).not.toContain('Reply to')
  })

  it('does not offer Reply on an empty message', () => {
    expect(render({ ...base, itemId: 'e', role: 'user', text: '' })).not.toContain('Reply to')
  })

  it('shows a viewer thumbnail button for host images and a plain chip for remote ones', () => {
    const html = render(
      {
        ...base,
        itemId: 'i',
        role: 'user',
        text: 'look',
        images: [{ path: '/repo/shot.png' }, { url: 'https://evil.example/x.png', alt: 'remote' }]
      },
      { imageOwner: 'tab-1', worktreeSelector: 'id:wt' }
    )
    expect(html).toContain('aria-label="Open image shot.png"')
    expect(html).not.toContain('Open image remote')
    expect(html).toContain('remote')
  })

  it('shows a streaming assistant reply that was not live in full (history is not typed out)', () => {
    const html = render({
      ...base,
      itemId: 's',
      role: 'assistant',
      text: 'complete words here',
      state: 'running'
    })
    expect(html).toContain('complete words here')
  })
})
