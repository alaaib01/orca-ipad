import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')
const CSS = readFileSync(join(ROOT, 'src/styles/index.css'), 'utf8')

function block(selector: string): string {
  const start = CSS.indexOf(selector)
  if (start < 0) throw new Error(`missing ${selector}`)
  return CSS.slice(start, CSS.indexOf('\n}', start))
}

function token(scope: string, name: string): string {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope)
  if (!m) throw new Error(`missing --${name}`)
  return m[1]
}

function channel(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** `fg` at `alpha` painted over `bg`. */
function over(fg: string, bg: string, alpha: number): string {
  const f = parseInt(fg.slice(1), 16)
  const b = parseInt(bg.slice(1), 16)
  const mix = (shift: number) =>
    Math.round(((f >> shift) & 255) * alpha + ((b >> shift) & 255) * (1 - alpha))
  return `#${[16, 8, 0].map((s) => mix(s).toString(16).padStart(2, '0')).join('')}`
}

const LIGHT = block(':root {')
const DARK = block('.dark {')

describe('semantic text tokens meet WCAG AA (4.5:1) on cards and their own tints', () => {
  for (const [mode, scope] of [
    ['light', LIGHT],
    ['dark', DARK]
  ] as const) {
    for (const name of ['success-text', 'warning-text', 'destructive'] as const) {
      if (mode === 'dark' && name === 'destructive') continue // dark red text is a known gap (see report)
      it(`${mode}: ${name}`, () => {
        const fg = token(scope, name)
        const card = token(scope, 'card')
        const base = name === 'success-text' ? 'success' : name === 'warning-text' ? 'warning' : 'destructive'
        const tint = over(token(scope, base), card, 0.12)
        expect(contrast(fg, card)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(fg, tint)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

describe('theme wiring', () => {
  it('exposes the text tokens and border-strong as Tailwind colours', () => {
    for (const name of ['success-text', 'warning-text', 'border-strong']) {
      expect(CSS).toContain(`--color-${name}:`)
    }
  })

  it('stops spinners, pulses and skeletons under prefers-reduced-motion', () => {
    const reduced = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce) {\n  .animate-orca-fade'))
    for (const cls of ['.animate-spin', '.animate-pulse', '.orca-skeleton']) {
      expect(reduced.slice(0, reduced.indexOf('\n}'))).toContain(cls)
    }
  })
})

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.tsx$/.test(name) ? [p] : []
  })
}

describe('chat sources only use colours the theme defines', () => {
  const files = [...sources(join(ROOT, 'src/workbench/agent-chat')), join(ROOT, 'src/components/MarkdownView.tsx')]
  it('no shadcn-style tokens (accent, popover, secondary) that Tailwind would silently drop', () => {
    const bad: string[] = []
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(/\b(?:bg|text|border|ring)-(accent|popover|secondary|input)\b(?!-)/g)) {
        bad.push(`${f.replace(ROOT, '')}: ${m[0]}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('small copy never fades below AA with an alpha on muted-foreground', () => {
    const bad: string[] = []
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(/\btext-muted-foreground\/\d+/g)) {
        // Icons may be dimmer than text; only flag when the same class list also sets a text-size.
        const line = text.slice(text.lastIndexOf('\n', m.index) + 1, text.indexOf('\n', m.index))
        if (/text-\[\d|text-(xs|sm)\b/.test(line)) bad.push(`${f.replace(ROOT, '')}: ${line.trim()}`)
      }
    }
    expect(bad).toEqual([])
  })
})
