import { describe, expect, it } from 'vitest'
import { renderMarkdownHtml, segmentMarkdown } from '../src/components/MarkdownView'
import { classifyOption, isRejectOption } from '../src/workbench/agent-chat/PromptCards'
import {
  canEditQueuedMessage,
  describePauseReason,
  isClampable
} from '../src/workbench/agent-chat/QueuedMessagesRail'
import { contextChipLabel } from '../src/workbench/agent-chat/ChatHeader'
import type { AgentSessionPromptOption, AgentSessionQueuedMessage } from '../src/rpc'

const opt = (o: Partial<AgentSessionPromptOption> & { id: string; label: string }) =>
  o as AgentSessionPromptOption
const queued = (o: Partial<AgentSessionQueuedMessage>) => o as AgentSessionQueuedMessage

describe('markdown rendering', () => {
  it('never renders an <img>; shows alt text and an http(s) link instead', () => {
    const html = renderMarkdownHtml('![a <b> cat](https://evil.example/?d=secret)')
    expect(html).not.toMatch(/<img/i)
    expect(html).toContain('a &lt;b&gt; cat')
    expect(html).toContain('href="https://evil.example/?d=secret"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('renders a non-http image as alt text only', () => {
    const html = renderMarkdownHtml('![pic](data:image/png;base64,AAAA)')
    expect(html).not.toMatch(/<img|href=|src=/i)
    expect(html).toContain('pic')
  })

  it.each(['javascript:alert(1)', 'data:text/html,hi', 'vbscript:msgbox(1)'])(
    'drops %s links',
    (url) => {
      const html = renderMarkdownHtml(`[click](${url})`)
      expect(html).not.toMatch(/href=/i)
      expect(html).not.toMatch(/<a[\s>]/i)
    }
  )

  it('keeps http(s) links with target and rel', () => {
    const html = renderMarkdownHtml('[ok](https://example.com/a)')
    expect(html).toContain('href="https://example.com/a"')
    expect(html).toContain('target="_blank"')
  })

  it('never nests anchors for an image inside a link', () => {
    const html = renderMarkdownHtml('[![a <b> logo](https://img.example/x.png)](https://example.com/p)')
    expect(html.match(/<a\b/g)).toHaveLength(1)
    expect(html).toContain('href="https://example.com/p"')
    expect(html).toContain('a &lt;b&gt; logo')
    expect(html).not.toContain('[image link]')
    // A bare image after the link is back to the image-link form.
    const after = renderMarkdownHtml('[t](https://example.com/p) ![pic](https://img.example/x.png)')
    expect(after.match(/<a\b/g)).toHaveLength(2)
    expect(after).toContain('[image link]')
  })

  it('escapes raw html', () => {
    const html = renderMarkdownHtml('<script>alert(1)</script> <img src=x onerror=y>')
    expect(html).not.toContain('<script')
    expect(html).not.toMatch(/<img/i)
    expect(html).toContain('&lt;script&gt;')
  })

  it('splits top-level fences into code segments with stable keys', () => {
    const md = 'intro\n\n```ts\nconst a = 1\n```\n\nmiddle\n\n```\nplain\n```\n'
    const segs = segmentMarkdown(md)
    expect(segs.map((s) => s.kind)).toEqual(['html', 'code', 'html', 'code'])
    const code = segs.filter((s) => s.kind === 'code')
    expect(code[0]).toMatchObject({ lang: 'ts', code: 'const a = 1\n' })
    expect(code[1]).toMatchObject({ lang: '', code: 'plain\n' })
    // Streaming more text keeps earlier segment keys (React keeps CodeBlock state).
    const more = segmentMarkdown(md + '\nafter')
    expect(more.slice(0, 4).map((s) => s.key)).toEqual(segs.map((s) => s.key))
  })

  it('does not put fenced code inside html segments', () => {
    const segs = segmentMarkdown('```js\nx<y\n```')
    expect(segs).toHaveLength(1)
    expect(segs[0].kind).toBe('code')
  })
})

describe('classifyOption', () => {
  it('uses host intent first', () => {
    expect(classifyOption(opt({ id: 'x', label: 'Whatever', intent: 'allow_once' }))).toBe('allow')
    expect(classifyOption(opt({ id: 'x', label: 'Yes', intent: 'reject_once' }))).toBe('reject')
  })

  it('treats "Yes, and don\'t ask again" as allow without a decline note', () => {
    const o = opt({ id: 'allow_always', label: "Yes, and don't ask again" })
    expect(classifyOption(o)).toBe('allow')
    expect(isRejectOption(o)).toBe(false)
  })

  it('classifies plain reject, allow and neutral options', () => {
    expect(classifyOption(opt({ id: 'deny', label: 'Deny' }))).toBe('reject')
    expect(isRejectOption(opt({ id: 'deny', label: 'Deny' }))).toBe(true)
    expect(classifyOption(opt({ id: 'a', label: 'Allow once' }))).toBe('allow')
    expect(classifyOption(opt({ id: 'a', label: 'Maybe later' }))).toBe('neutral')
  })

  it('only intent or id make a decline note apply', () => {
    expect(isRejectOption(opt({ id: 'x', label: 'Deny', intent: 'allow_once' }))).toBe(false)
    expect(isRejectOption(opt({ id: 'x', label: 'Deny', intent: 'reject_always' }))).toBe(true)
  })
})

describe('queued messages rail logic', () => {
  it('describes pause reasons', () => {
    expect(describePauseReason({ reason: 'usage-limit' } as never)).toBe('usage limit reached')
    expect(describePauseReason({ reason: 'weird_code' } as never)).toBe('weird code')
    expect(describePauseReason({ reason: 'failed', message: ' Boom ' } as never)).toBe('Boom')
    expect(describePauseReason({} as never)).toBe('')
  })

  it('edits only waiting, non-steering cards with a body', () => {
    const body = { kind: 'message' as const, blocks: [{ type: 'text', text: 'x' }] }
    expect(canEditQueuedMessage(queued({ body, state: 'waiting' }))).toBe(true)
    expect(canEditQueuedMessage(queued({ body }))).toBe(true)
    expect(canEditQueuedMessage(queued({ body, state: 'returned' }))).toBe(false)
    expect(canEditQueuedMessage(queued({ body, steers: true }))).toBe(false)
    expect(canEditQueuedMessage(queued({ state: 'waiting' }))).toBe(false)
  })

  it('flags long or multi-line text as clampable', () => {
    expect(isClampable('short')).toBe(false)
    expect(isClampable('x'.repeat(161))).toBe(true)
    expect(isClampable('a\nb\nc\nd')).toBe(true)
  })
})

describe('markdown file links with a worktree root', () => {
  const root = '/Users/me/repo'
  it('links absolute inline-code paths inside the root as relative, with the line', () => {
    const html = renderMarkdownHtml('see `/Users/me/repo/src/a.ts:12:3` now', true, root)
    expect(html).toContain('data-open-file="src/a.ts"')
    expect(html).toContain('data-open-line="12"')
    expect(renderMarkdownHtml('`/Users/me/repo/src/a.ts`', true, root)).not.toContain('data-open-line')
  })

  it('links an explicit absolute href inside the root', () => {
    const html = renderMarkdownHtml('[x](/Users/me/repo/src/a.ts:7)', true, root)
    expect(html).toContain('data-open-file="src/a.ts"')
    expect(html).toContain('data-open-line="7"')
    expect(html).not.toContain('href=')
  })

  it('keeps outside, prefix-sharing and rootless absolute paths as plain text', () => {
    expect(renderMarkdownHtml('`/Users/other/a.ts`', true, root)).not.toContain('data-open-file')
    expect(renderMarkdownHtml('`/repo-other/a.ts`', true, '/repo')).not.toContain('data-open-file')
    expect(renderMarkdownHtml('`/Users/me/repo/src/a.ts`', true)).not.toContain('data-open-file')
  })

  it('still treats http(s) links by the shared safeHttpUrl rule', () => {
    const html = renderMarkdownHtml('[a](https://x.example/p) [b](ftp://h.example/f)', true, root)
    expect(html).toContain('href="https://x.example/p"')
    expect(html).not.toContain('ftp:')
  })
})

describe('nested code blocks', () => {
  const nested = '1. Run:\n\n   ```sh\n   pnpm test <b>\n   ```\n\n> ```\n> quoted\n> ```\n'
  it('render a Copy control inside lists and quotes', () => {
    const html = renderMarkdownHtml(nested)
    expect(html.match(/data-copy-nested-code/g)).toHaveLength(2)
    expect(html).toContain('pnpm test &lt;b&gt;')
    // segmentMarkdown leaves nested fences inside the prose segment (top-level ones become CodeBlock)
    const segs = segmentMarkdown(nested)
    expect(segs.every((s) => s.kind === 'html')).toBe(true)
    expect(segs.map((s) => (s.kind === 'html' ? s.html : '')).join('')).toContain('data-copy-nested-code')
  })

  it('cannot be forged by agent-supplied HTML or markdown', () => {
    const forged = [
      '<button data-copy-nested-code>Copy</button>',
      '`<button data-copy-nested-code>`',
      '- <button type="button" class="orca-md-nested-copy" data-copy-nested-code>x</button>',
      '[x](https://a.example "data-copy-nested-code")',
      'plain data-copy-nested-code text'
    ]
    for (const src of forged) {
      expect(renderMarkdownHtml(src)).not.toMatch(/<[a-z][^>]*\sdata-copy-nested-code[\s>=]/)
    }
  })
})

describe('chat header', () => {
  it('labels the context chip descriptively', () => {
    expect(contextChipLabel(42)).toContain('Context 42% used')
    expect(contextChipLabel(0)).toContain('Context 0% used')
    expect(contextChipLabel(null)).toContain('Context usage unavailable')
  })
})
