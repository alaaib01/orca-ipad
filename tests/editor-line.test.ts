import { describe, expect, it } from 'vitest'
import {
  centeredScrollTop,
  jumpRowHasLayout,
  lineJumpKey,
  requestedLine,
  requestedLineNonce
} from '../src/components/CodeViewer'
import { lineRequestMetadata } from '../src/workbench/agent-chat/transcript/filePath'

describe('editor line jump', () => {
  it('a new request nonce is a new jump for the same file and line', () => {
    expect(lineJumpKey('a.ts', 5, 1)).not.toBe(lineJumpKey('a.ts', 5, 2))
    expect(lineJumpKey('a.ts', 5, 1)).toBe(lineJumpKey('a.ts', 5, 1))
    expect(lineJumpKey('a.ts', undefined, 1)).toBeNull()
  })

  it('the opener issues a fresh nonce each time and keeps other metadata', () => {
    const a = lineRequestMetadata({ keep: 'x' }, 7)
    const b = lineRequestMetadata(a, 7)
    expect(b.keep).toBe('x')
    expect(b.line).toBe(7)
    expect(requestedLineNonce(b.lineRequest)).not.toBe(requestedLineNonce(a.lineRequest))
    expect(requestedLineNonce('x')).toBeUndefined()
  })

  it('treats a row without layout (hidden pane) as not jumpable', () => {
    expect(jumpRowHasLayout({ getClientRects: () => ({ length: 0 }) })).toBe(false)
    expect(jumpRowHasLayout({ getClientRects: () => ({ length: 1 }) })).toBe(true)
  })

  it('centres the row inside its own container', () => {
    // row at y=500 (h 20) in a container at y=100 (h 400) scrolled by 50 -> 50 + 400 - 200 + 10
    expect(centeredScrollTop(500, 20, 100, 400, 50)).toBe(260)
    expect(centeredScrollTop(100, 20, 100, 400, 0)).toBe(0)
  })
})

describe('editor tab line request', () => {
  it('accepts positive integer lines only', () => {
    expect(requestedLine(42)).toBe(42)
    expect(requestedLine(1)).toBe(1)
    for (const bad of [undefined, null, 0, -3, 1.5, NaN, '12', {}]) {
      expect(requestedLine(bad)).toBeUndefined()
    }
  })
})
