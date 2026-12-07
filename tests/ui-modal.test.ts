import { describe, expect, it } from 'vitest'
import {
  isTopModal,
  modalKeyAction,
  modalStackSize,
  pushModal,
  setPendingReturnFocus,
  shouldCloseOnBackdrop,
  takePendingReturnFocus
} from '../src/components/modalStack'

describe('modal key action (what Modal calls on keydown)', () => {
  it('Escape closes only the top, unblocked modal', () => {
    expect(modalKeyAction({ isTop: true, key: 'Escape', blockClose: false })).toBe('close')
    expect(modalKeyAction({ isTop: false, key: 'Escape', blockClose: false })).toBe('ignore')
    expect(modalKeyAction({ isTop: true, key: 'Escape', blockClose: true })).toBe('ignore')
  })
  it('Tab is trapped by the top modal only', () => {
    expect(modalKeyAction({ isTop: true, key: 'Tab', blockClose: true })).toBe('trap-tab')
    expect(modalKeyAction({ isTop: false, key: 'Tab', blockClose: false })).toBe('ignore')
    expect(modalKeyAction({ isTop: true, key: 'a', blockClose: false })).toBe('ignore')
  })
})

describe('pending return focus', () => {
  const el = {} as HTMLElement
  it('is consumed once by the next modal', () => {
    setPendingReturnFocus(el, 1000)
    expect(takePendingReturnFocus(1500)).toBe(el)
    expect(takePendingReturnFocus(1500)).toBeNull()
  })
  it('expires when no modal opened', () => {
    setPendingReturnFocus(el, 1000)
    expect(takePendingReturnFocus(5000)).toBeNull()
  })
})

describe('backdrop click without a pointerdown (assistive tap)', () => {
  const backdrop = {}
  it('closes on a bare click on the backdrop', () => {
    expect(shouldCloseOnBackdrop({ downOnBackdrop: null, clickTarget: backdrop, backdrop })).toBe(true)
  })
  it('still ignores a bare click inside the dialog', () => {
    expect(shouldCloseOnBackdrop({ downOnBackdrop: null, clickTarget: {}, backdrop })).toBe(false)
  })
})

describe('modal stack', () => {
  it('only the topmost modal is active', () => {
    const a = Symbol('a')
    const b = Symbol('b')
    const popA = pushModal(a)
    expect(isTopModal(a)).toBe(true)
    const popB = pushModal(b)
    expect(isTopModal(a)).toBe(false)
    expect(isTopModal(b)).toBe(true)
    popB()
    expect(isTopModal(a)).toBe(true)
    popA()
    expect(modalStackSize()).toBe(0)
  })

  it('closing a lower modal first keeps the upper one on top', () => {
    const a = Symbol('a')
    const b = Symbol('b')
    const popA = pushModal(a)
    const popB = pushModal(b)
    popA()
    expect(isTopModal(b)).toBe(true)
    expect(isTopModal(a)).toBe(false)
    popB()
    expect(modalStackSize()).toBe(0)
  })

  it('removal is idempotent', () => {
    const a = Symbol('a')
    const b = Symbol('b')
    const popA = pushModal(a)
    pushModal(b)
    popA()
    popA()
    expect(modalStackSize()).toBe(1)
    expect(isTopModal(b)).toBe(true)
  })

  it('an empty stack has no top', () => {
    expect(isTopModal(Symbol('x'))).toBe(false)
  })
})

describe('backdrop close', () => {
  const backdrop = {}
  it('closes when pointerdown and click both land on the backdrop', () => {
    expect(shouldCloseOnBackdrop({ downOnBackdrop: true, clickTarget: backdrop, backdrop })).toBe(true)
  })
  it('does not close a selection drag that started inside the dialog', () => {
    expect(shouldCloseOnBackdrop({ downOnBackdrop: false, clickTarget: backdrop, backdrop })).toBe(false)
  })
  it('does not close when the click lands inside the dialog', () => {
    expect(shouldCloseOnBackdrop({ downOnBackdrop: true, clickTarget: {}, backdrop })).toBe(false)
  })
})
