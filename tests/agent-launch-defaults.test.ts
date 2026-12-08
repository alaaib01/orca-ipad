import { describe, expect, it } from 'vitest'
import { parseAgentLaunchDefaults, resolveAgentDefault } from '../src/state/agentLaunchDefaults'
import type { AgentSessionModelOption } from '../src/rpc'

const model = (o: Partial<AgentSessionModelOption>): AgentSessionModelOption => ({
  id: 'm',
  label: 'M',
  ...o
})

const catalog = [
  model({ id: 'opus', isDefault: true, efforts: [{ value: 'low' }, { value: 'high' }] }),
  model({ id: 'haiku', efforts: [{ value: 'low' }] })
]

describe('parseAgentLaunchDefaults', () => {
  it('reads model and options.effort from agentChoices.defaults', () => {
    const out = parseAgentLaunchDefaults({
      agentChoices: {
        defaults: {
          claude: { model: ' opus ', options: { effort: 'high', other: 'x' } },
          codex: { options: { effort: 'medium' } },
          junk: 5,
          empty: {}
        },
        userArgs: {}
      }
    })
    expect(out).toEqual({
      claude: { model: 'opus', effort: 'high' },
      codex: { effort: 'medium' }
    })
  })

  it('tolerates missing or malformed payloads', () => {
    expect(parseAgentLaunchDefaults(undefined)).toEqual({})
    expect(parseAgentLaunchDefaults({})).toEqual({})
    expect(parseAgentLaunchDefaults({ agentChoices: { defaults: [] } })).toEqual({})
  })
})

describe('resolveAgentDefault', () => {
  it('returns empty when nothing is saved', () => {
    expect(resolveAgentDefault(undefined, catalog)).toEqual({ model: '', effort: '' })
  })

  it('keeps a valid model and effort', () => {
    expect(resolveAgentDefault({ model: 'opus', effort: 'high' }, catalog)).toEqual({
      model: 'opus',
      effort: 'high'
    })
  })

  it('falls back to the host default model with a warning when the model is unknown', () => {
    const r = resolveAgentDefault({ model: 'gone', effort: 'high' }, catalog)
    expect(r.model).toBe('')
    expect(r.effort).toBe('high') // valid for the host default model
    expect(r.warning).toMatch(/gone/)
  })

  it('drops an effort that is not a stop of the selected model', () => {
    const r = resolveAgentDefault({ model: 'haiku', effort: 'high' }, catalog)
    expect(r.model).toBe('haiku')
    expect(r.effort).toBe('')
    expect(r.warning).toMatch(/high/)
  })

  it('validates a saved effort against the default model when no model is saved', () => {
    expect(resolveAgentDefault({ effort: 'low' }, catalog).effort).toBe('low')
    expect(resolveAgentDefault({ effort: 'max' }, catalog).effort).toBe('')
  })

  it('trusts saved values while the catalog is not loaded', () => {
    expect(resolveAgentDefault({ model: 'x', effort: 'y' }, [])).toEqual({
      model: 'x',
      effort: 'y'
    })
  })

  it('honors chat-only efforts only on the chat surface', () => {
    const m = [model({ id: 'a', isDefault: true, efforts: [{ value: 'low' }], chatEfforts: [{ value: 'ultracode' }] })]
    expect(resolveAgentDefault({ effort: 'ultracode' }, m, 'chat').effort).toBe('ultracode')
    expect(resolveAgentDefault({ effort: 'ultracode' }, m, 'terminal').effort).toBe('')
  })
})
