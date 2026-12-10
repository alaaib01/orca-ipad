import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  VISUAL_MAX_PER_MESSAGE,
  isVisualFileName,
  parseVisualDirectiveLine,
  parseWebhookDirectiveLine,
  splitVisualDirectives,
  withoutPendingVisualDirectiveTail,
  withoutVisualDirectiveLines
} from '../src/workbench/agent-chat/visuals/visualDirective'
import {
  buildVisualDocument,
  createVisualHeightGovernor,
  readVisualFrameMessage,
  visualCsp,
  visualThemeMessage
} from '../src/workbench/agent-chat/visuals/visualShell'
import {
  buildImageDataUri,
  readVisualDocument,
  resetVisualReaderCaches,
  type VisualTransport
} from '../src/workbench/agent-chat/visuals/visualReader'
import { composeVisualImages, findVisualImageRefs } from '../src/workbench/agent-chat/visuals/visualImages'
import { VisualFrame } from '../src/workbench/agent-chat/visuals/VisualFrame'
import { ProseWithVisuals } from '../src/workbench/agent-chat/visuals/ProseWithVisuals'
import {
  collapseProviderRetryRows,
  projectJournalItems
} from '../src/workbench/agent-chat/journalProjection'
import { MessageBubbleItem } from '../src/workbench/agent-chat/MessageItems'
import { foldTurnChildren, groupTranscriptChildren } from '../src/workbench/agent-chat/transcript/turns'
import type { ProjectedMessage } from '../src/workbench/agent-chat/types'

describe('::orca-visual directive grammar', () => {
  it('parses file and optional title', () => {
    expect(parseVisualDirectiveLine('::orca-visual{file="x.html" title="Usage"}')).toEqual({
      file: 'x.html',
      title: 'Usage'
    })
    expect(parseVisualDirectiveLine('   ::orca-visual{file="x.html"}  \r')).toEqual({
      file: 'x.html',
      title: null
    })
    // Unknown keys are ignored for newer agents.
    expect(parseVisualDirectiveLine('::orca-visual{file="a.html" extra="1"}')?.file).toBe('a.html')
  })

  it('rejects malformed lines', () => {
    const bad = [
      '    ::orca-visual{file="x.html"}', // four-space indent is code
      'text ::orca-visual{file="x.html"}',
      '::orca-visual{file="x.html"} trailing',
      '::orca-visual{title="t"}',
      '::orca-visual{file="x.html" file="y.html"}',
      '::orca-visual{file="../x.html"}',
      '::orca-visual{file="dir/x.html"}',
      '::orca-visual{file="x.txt"}',
      '::orca-visual{file="con.html"}',
      '::orca-visual{FILE="x.html"}',
      '::orca-visual{file="x.html" title="a\\b"}',
      `::orca-visual{file="x.html" title="${'t'.repeat(121)}"}`,
      `::orca-visual{file="x.html" title="${'t'.repeat(600)}"}`
    ]
    for (const line of bad) expect(parseVisualDirectiveLine(line), line).toBeNull()
    expect(isVisualFileName('.hidden.html')).toBe(false)
  })

  it('splits text into markdown runs and cards in order, leaving fenced directives as code', () => {
    const text = [
      'Intro',
      '',
      '::orca-visual{file="a.html" title="A"}',
      '',
      'Middle',
      '```',
      '::orca-visual{file="fenced.html"}',
      '```',
      '::orca-visual{file="b.html"}'
    ].join('\n')
    const segments = splitVisualDirectives(text)
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'visual', 'markdown', 'visual'])
    expect(segments[1]).toEqual({ kind: 'visual', file: 'a.html', title: 'A' })
    expect(segments[2]).toMatchObject({ kind: 'markdown' })
    expect((segments[2] as { text: string }).text).toContain('fenced.html')
    expect(segments[3]).toEqual({ kind: 'visual', file: 'b.html', title: null })
    expect(segments.some((s) => s.kind === 'markdown' && /^::orca-visual\{file="a/m.test(s.text))).toBe(false)
  })

  it('mounts at most eight per message and keeps the rest as authored text', () => {
    const text = Array.from({ length: 10 }, (_, i) => `::orca-visual{file="v${i}.html"}`).join('\n')
    const segments = splitVisualDirectives(text)
    expect(segments.filter((s) => s.kind === 'visual')).toHaveLength(VISUAL_MAX_PER_MESSAGE)
    const rest = segments.at(-1)
    expect(rest).toMatchObject({ kind: 'markdown' })
    expect((rest as { text: string }).text).toContain('v8.html')
  })

  it('holds a partial directive tail back only while streaming', () => {
    expect(withoutPendingVisualDirectiveTail('Hello\n::orca-vis')).toBe('Hello\n')
    expect(withoutPendingVisualDirectiveTail('Hello\n::orca-visual{file="a.h')).toBe('Hello\n')
    expect(withoutPendingVisualDirectiveTail('Hello\nplain')).toBe('Hello\nplain')
    expect(splitVisualDirectives('Hello\n::orca-vis', { streaming: true })).toEqual([
      { kind: 'markdown', text: 'Hello\n' }
    ])
    expect(splitVisualDirectives('Hello\n::orca-vis')[0]).toMatchObject({ kind: 'markdown' })
  })

  it('strips directive lines for copy but keeps fenced code', () => {
    const text = 'A\n\n::orca-visual{file="a.html"}\n\nB\n```\n::orca-visual{file="c.html"}\n```'
    const stripped = withoutVisualDirectiveLines(text)
    expect(stripped).not.toContain('a.html')
    expect(stripped).toContain('c.html')
    expect(stripped.startsWith('A')).toBe(true)
  })

  it('renders cards instead of raw directive text, and never an img tag from the text', () => {
    const html = renderToStaticMarkup(
      createElement(ProseWithVisuals, {
        text: 'Hi\n\n::orca-visual{file="chart.html" title="Usage"}\n\n![x](https://e.example/a.png)',
        streaming: false,
        sessionId: 's1'
      })
    )
    expect(html).not.toContain('::orca-visual')
    expect(html).toContain('Usage')
    expect(html).toContain('data-orca-visual="chart.html"')
    expect(html).not.toContain('<img')
  })
})

describe('visual sandbox', () => {
  const theme = { colorScheme: 'dark' as const, tokens: { '--background': '#000' } }

  it('uses an opaque srcdoc iframe without allow-same-origin', () => {
    const html = renderToStaticMarkup(
      createElement(VisualFrame, {
        html: '<p>hi</p>',
        revision: 'abc',
        hasLocalImages: false,
        title: 'T',
        onRetired: () => {}
      })
    )
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('allow-same-origin')
    expect(html).toContain('srcDoc=')
  })

  it('isolates pages with local images: no external origins, only the nonce script', () => {
    const channel = 'a'.repeat(32)
    const isolated = buildVisualDocument({ html: '<p>x</p>', channel, theme, allowExternalOrigins: false })
    expect(isolated).not.toContain('cdn.jsdelivr.net')
    expect(isolated).toMatch(/script-src 'nonce-[A-Za-z0-9]{32}'/)
    const open = buildVisualDocument({ html: '<p>x</p>', channel, theme, allowExternalOrigins: true })
    expect(open).toContain('https://cdn.jsdelivr.net')
    for (const csp of [visualCsp({ allowExternalOrigins: true }), visualCsp({ allowExternalOrigins: false })]) {
      expect(csp).toContain("connect-src 'none'")
      expect(csp).toContain("frame-src 'none'")
      expect(csp).toContain("base-uri 'none'")
    }
    // Fail closed: omitted means isolated.
    expect(buildVisualDocument({ html: '', channel, theme })).not.toContain('cdn.jsdelivr.net')
  })

  it('accepts only same-channel size/pong messages and clamps the height', () => {
    expect(readVisualFrameMessage({ channel: 'c', type: 'orca-visual-size', height: 300 }, 'c')).toEqual({
      kind: 'size',
      height: 300
    })
    expect(readVisualFrameMessage({ channel: 'x', type: 'orca-visual-size', height: 300 }, 'c')).toBeNull()
    expect(readVisualFrameMessage({ channel: 'c', type: 'orca-visual-size', height: -1 }, 'c')).toBeNull()
    const governor = createVisualHeightGovernor()
    expect(governor.decide(99_999, 0)).toEqual({ kind: 'apply', height: 2000 })
    expect(governor.decide(10, 1)).toEqual({ kind: 'apply', height: 80 })
  })

  it('accepts only same-channel http(s) link requests', () => {
    const link = (url: unknown, channel = 'c') =>
      readVisualFrameMessage({ channel, type: 'orca-visual-open-link', url }, 'c')
    expect(link('https://example.com/a?b=1')).toEqual({ kind: 'open-link', url: 'https://example.com/a?b=1' })
    expect(link('javascript:alert(1)')).toBeNull()
    expect(link('data:text/html,x')).toBeNull()
    expect(link('file:///etc/passwd')).toBeNull()
    expect(link(`https://e.example/${'a'.repeat(3000)}`)).toBeNull()
    expect(link(42)).toBeNull()
    expect(link('https://example.com', 'other')).toBeNull()
  })

  it('restyles a live page through a channel-tagged theme message the shell listens for', () => {
    const message = visualThemeMessage({ colorScheme: 'light', tokens: { '--background': '#fff;}</style>' } }, 'c')
    expect(message).toMatchObject({ type: 'orca-visual-theme', channel: 'c', colorScheme: 'light' })
    expect(message.css).toContain('--background:#fff')
    expect(message.css).not.toContain('</style>')
    const page = buildVisualDocument({ html: '', channel: 'c', theme })
    expect(page).toContain('"theme":"orca-visual-theme"')
    expect(page).toContain('"link":"orca-visual-open-link"')
  })
})

describe('::orca-webhook directive', () => {
  const hook = 'wh_' + 'A1b2C3d4E5f6G7h8'

  it('parses a whole-line hook id and rejects malformed ids', () => {
    expect(parseWebhookDirectiveLine(`::orca-webhook{hook="${hook}"}`)).toEqual({ hookId: hook })
    expect(parseWebhookDirectiveLine('::orca-webhook{hook="wh_short"}')).toBeNull()
    expect(parseWebhookDirectiveLine(`text ::orca-webhook{hook="${hook}"}`)).toBeNull()
  })

  it('renders the notice instead of raw syntax, keeps fenced ones as code and strips them for copy', () => {
    const text = `Done.\n\n::orca-webhook{hook="${hook}"}\n\n\`\`\`\n::orca-webhook{hook="${hook}"}\n\`\`\``
    expect(splitVisualDirectives(text).map((s) => s.kind)).toEqual(['markdown', 'webhook', 'markdown'])
    expect(withoutVisualDirectiveLines(text).split(hook)).toHaveLength(2)
    expect(withoutPendingVisualDirectiveTail('Hi\n::orca-web')).toBe('Hi\n')
    const html = renderToStaticMarkup(createElement(ProseWithVisuals, { text: `Done.\n\n::orca-webhook{hook="${hook}"}`, streaming: false }))
    expect(html).not.toContain('::orca-webhook')
    expect(html).toContain('This webhook is live.')
  })
})

describe('visual reads and images', () => {
  beforeEach(() => resetVisualReaderCaches())

  const rev = 'a'.repeat(16)
  const transport = (overrides: Partial<VisualTransport> = {}): VisualTransport & { calls: unknown[][] } => {
    const calls: unknown[][] = []
    return {
      calls,
      readVisual: async (sessionId, file, known) => {
        calls.push(['readVisual', sessionId, file, known])
        return { ok: true, revision: rev, sizeBytes: 5, html: '<p>hello</p>' }
      },
      readVisualImage: async () => 'unsupported',
      ...overrides
    }
  }

  it('reads a page, then revalidates with the known revision', async () => {
    const t = transport()
    const first = await readVisualDocument(t, 's1', 'a.html')
    expect(first).toEqual({
      ok: true,
      document: { revision: rev, html: '<p>hello</p>', hasLocalImages: false }
    })
    t.readVisual = async (_s, _f, known) => {
      t.calls.push(['again', known])
      return { ok: true, revision: rev, sizeBytes: 5, unchanged: true }
    }
    const second = await readVisualDocument(t, 's1', 'a.html')
    expect(second.ok && second.document.html).toBe('<p>hello</p>')
    expect(t.calls.at(-1)).toEqual(['again', rev])
  })

  it('maps host refusals and transport failures to a placeholder reason', async () => {
    expect(
      await readVisualDocument(transport({ readVisual: async () => ({ ok: false, error: 'not_found' }) }), 's', 'b.html')
    ).toEqual({ ok: false, reason: 'not_found' })
    expect(
      await readVisualDocument(
        transport({ readVisual: async () => ({ ok: false, error: 'newer_host_reason' as never }) }),
        's',
        'c.html'
      )
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(
      await readVisualDocument(
        transport({
          readVisual: async () => {
            throw new Error('forbidden')
          }
        }),
        's',
        'd.html'
      )
    ).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('finds image refs and inlines paged images as data URIs, with placeholders for failures', async () => {
    const html = '<img src="chart.png"><div style="background:url(missing.png)"></div><a href="x.png">l</a>'
    expect(findVisualImageRefs(html).map((r) => r.src)).toEqual(['chart.png', 'missing.png'])
    const pngRev = 'b'.repeat(16)
    const t = transport({
      readVisual: async () => ({ ok: true, revision: rev, sizeBytes: html.length, html }),
      readVisualImage: async (_sid, params) => {
        if (params.src === 'missing.png') return { ok: false, error: 'not_found' }
        // 6 bytes in two 3-byte pages.
        return params.offset
          ? { ok: true, revision: pngRev, mimeType: 'image/png', sizeBytes: 6, offset: 3, base64: 'BAUG' }
          : { ok: true, revision: pngRev, mimeType: 'image/png', sizeBytes: 6, offset: 0, base64: 'AQID' }
      }
    })
    const out = await readVisualDocument(t, 's', 'img.html')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.document.hasLocalImages).toBe(true)
    expect(out.document.html).toContain('src="data:image/png;base64,AQIDBAUG"')
    expect(out.document.html).toContain('data:image/svg+xml')
    expect(out.document.html).toContain('href="x.png"')
  })

  it('renders without images when the host lacks the image method', async () => {
    const html = '<img src="chart.png">'
    const out = await readVisualDocument(
      transport({ readVisual: async () => ({ ok: true, revision: rev, sizeBytes: 3, html }) }),
      's',
      'e.html'
    )
    expect(out.ok && out.document.html).toContain('data:image/svg+xml')
  })

  it('refuses an image larger than its budget and unsafe base64', async () => {
    expect(buildImageDataUri('image/png', 'AA"onload=x')).toBeNull()
    expect(buildImageDataUri('text/html', 'AAAA')).toBeNull()
    expect(composeVisualImages('<img src="a.png">', findVisualImageRefs('<img src="a.png">'), new Map())).toContain(
      'data:image/svg+xml'
    )
  })
})

describe('provider retry rows', () => {
  const retry = (id: number, extra: Record<string, unknown> = {}, body: Record<string, unknown> = {}) => ({
    itemId: `r${id}`,
    sequence: id,
    ...extra,
    body: {
      kind: 'status',
      text: `Retrying ${id}`,
      failure: { kind: 'providerRetrying' },
      ...body
    }
  })
  const msg = (id: number, extra: Record<string, unknown> = {}) => ({
    itemId: `m${id}`,
    sequence: id,
    ...extra,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'hi' }] }
  })
  const ids = (items: Array<Record<string, unknown>>) => items.map((i) => i.itemId)

  it('hides root rows already shown on the live line, keeps subagent ones', () => {
    const out = collapseProviderRetryRows([
      retry(1, {}, { liveRetryShown: true }),
      retry(2, { agentId: 'sub' }, { liveRetryShown: true })
    ])
    expect(ids(out)).toEqual(['r2'])
  })

  it('collapses a run of consecutive retries per agent to the latest', () => {
    const out = collapseProviderRetryRows([retry(1), retry(2), retry(3, { agentId: 'sub' }), retry(4)])
    expect(ids(out)).toEqual(['r3', 'r4'])
  })

  it('starts a new run after another row for that agent, or a context clear', () => {
    expect(ids(collapseProviderRetryRows([retry(1), msg(2), retry(3)]))).toEqual(['r1', 'm2', 'r3'])
    // A sub agent's row does not break the root run.
    expect(ids(collapseProviderRetryRows([retry(1), msg(2, { agentId: 'sub' }), retry(3)]))).toEqual([
      'm2',
      'r3'
    ])
    const clear = { itemId: 'c', sequence: 2, body: { kind: 'status', text: 'cleared', contextClear: { kind: 'clear' } } }
    expect(ids(collapseProviderRetryRows([retry(1), clear, retry(3)]))).toEqual(['r1', 'c', 'r3'])
  })

  it('projects a single status divider for a repeated retry', () => {
    const { items } = projectJournalItems([retry(1), retry(2), retry(3, {}, { liveRetryShown: true })])
    expect(items.filter((i) => i.kind === 'status').map((i) => i.itemId)).toEqual(['r2'])
  })

  it('leaves other items and unchanged lists alone', () => {
    const list = [msg(1), msg(2)]
    expect(collapseProviderRetryRows(list)).toBe(list)
  })
})

describe('background-task blocks', () => {
  const task = {
    type: 'background-task',
    taskId: 't1',
    kind: 'command',
    label: 'npm run dev',
    state: 'done',
    summary: 'Exited cleanly',
    error: 'boom'
  }
  const item = (blocks: unknown[]) => ({
    itemId: 'bt',
    sequence: 1,
    body: { kind: 'message', role: 'assistant', blocks }
  })

  it('projects a block-only message instead of dropping it', () => {
    const { items } = projectJournalItems([item([task])])
    expect(items).toHaveLength(1)
    const message = items[0] as ProjectedMessage
    expect(message.text).toBe('')
    expect(message.backgroundTasks).toEqual([
      {
        taskId: 't1',
        kind: 'command',
        label: 'npm run dev',
        state: 'done',
        summary: 'Exited cleanly',
        error: 'boom'
      }
    ])
  })

  it('falls back to the task id for an empty label and skips blocks without one', () => {
    const { items } = projectJournalItems([
      item([{ ...task, label: '', summary: undefined, error: undefined }, { type: 'background-task', label: 'no id' }])
    ])
    const tasks = (items[0] as ProjectedMessage).backgroundTasks
    expect(tasks).toHaveLength(1)
    expect(tasks?.[0].label).toBe('t1')
  })

  it('renders label, state, summary and error inline', () => {
    const { items } = projectJournalItems([item([task])])
    const html = renderToStaticMarkup(createElement(MessageBubbleItem, { msg: items[0] as ProjectedMessage }))
    expect(html).toContain('npm run dev')
    expect(html).toContain('done')
    expect(html).toContain('Exited cleanly')
    expect(html).toContain('boom')
  })

  it('keeps a settled turn from folding the row away', () => {
    const { items } = projectJournalItems([item([task])])
    const children = groupTranscriptChildren(items, () => 0)
    expect(foldTurnChildren(children, 'completed').size).toBe(0)
  })
})
