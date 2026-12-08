import { describe, expect, it } from 'vitest'
import { deriveEffortState, getEffortsForModel, mergeHostModelCatalogs } from '../src/state/effortDerivation'
import type { AgentSessionModelOption } from '../src/rpc'

const model = (o: Partial<AgentSessionModelOption>): AgentSessionModelOption => ({
  id: 'm',
  label: 'M',
  ...o
})

describe('host catalog merge', () => {
  it('unions full and session catalogs and keeps known efforts', () => {
    const full = [model({ id: 'a', efforts: [{ value: 'low' }] }), model({ id: 'b' })]
    const session = [model({ id: 'a', effortsKnown: false }), model({ id: 'c' })]
    const out = mergeHostModelCatalogs('claude', full, session)
    expect(out.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect(getEffortsForModel(out[0]).map((e) => e.id)).toEqual(['low'])
  })

  it('fills codex efforts from orca-new static catalog', () => {
    const out = mergeHostModelCatalogs('codex', [], [model({ id: 'gpt-5.6-luna', effortsKnown: false })])
    const s = deriveEffortState(out[0])
    expect(s.choices.map((c) => c.id)).toEqual([
      'minimal', 'low', 'medium', 'high', 'xhigh', 'max'
    ])
    expect(s.defaultEffort).toBe('medium')
  })
})

describe('effort derivation', () => {
  it('uses only host efforts and never fabricates levels', () => {
    expect(getEffortsForModel(model({}))).toEqual([])
    expect(getEffortsForModel(null)).toEqual([])
    const s = deriveEffortState(model({}))
    expect(s.unavailable).toBe(true)
    expect(s.known).toBe(true)
  })

  it('treats effortsKnown:false as unavailable even if efforts are present', () => {
    const s = deriveEffortState(
      model({ effortsKnown: false, efforts: [{ value: 'low' }] })
    )
    expect(s.known).toBe(false)
    expect(s.unavailable).toBe(true)
  })

  it('chat appends chatEfforts, terminal ignores them, ids are deduped', () => {
    const m = model({
      efforts: [{ value: 'low', label: 'Low' }, { id: 'high' }],
      chatEfforts: [{ value: 'high' }, { value: 'max', label: 'Max' }]
    })
    expect(getEffortsForModel(m, 'chat').map((e) => e.id)).toEqual(['low', 'high', 'max'])
    expect(getEffortsForModel(m, 'terminal').map((e) => e.id)).toEqual(['low', 'high'])
  })

  it('respects the host default effort only when it is a valid choice', () => {
    const efforts = [{ value: 'low' }, { value: 'medium' }]
    expect(deriveEffortState(model({ efforts, defaultEffort: 'medium' })).defaultEffort).toBe(
      'medium'
    )
    expect(
      deriveEffortState(model({ efforts, defaultEffort: 'ultra', declaredDefaultEffort: 'low' }))
        .defaultEffort
    ).toBe('low')
    expect(
      deriveEffortState(model({ efforts, defaultEffort: 'ultra' })).defaultEffort
    ).toBeUndefined()
  })
})
