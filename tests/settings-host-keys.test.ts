import { describe, expect, it } from 'vitest'
import { IDLE_STOP_CHOICES, formatIdleStop } from '../src/pages/core/settings/AgentsSection'
import { normalizeGiteaServerInput } from '../src/pages/core/settings/HostGeneralSection'
import { SETTINGS_SECTIONS } from '../src/pages/core/settings/types'

describe('host settings parity with orca-new', () => {
  it('formats idle-stop choices like the host (0 = Never)', () => {
    expect(IDLE_STOP_CHOICES).toEqual([15, 30, 60, 120, 240, 480, 1440, 0])
    expect(IDLE_STOP_CHOICES.map(formatIdleStop)).toEqual([
      '15 minutes',
      '30 minutes',
      '1 hour',
      '2 hours',
      '4 hours',
      '8 hours',
      '1 day',
      'Never',
    ])
  })

  it('normalizes the Gitea server URL and rejects non-http(s)', () => {
    expect(normalizeGiteaServerInput('https://git.example.com/')).toBe('https://git.example.com')
    expect(normalizeGiteaServerInput('http://host:3000/gitea//')).toBe('http://host:3000/gitea')
    expect(normalizeGiteaServerInput('ftp://git.example.com')).toBeNull()
    expect(normalizeGiteaServerInput('not a url')).toBeNull()
  })

  it('makes the new settings reachable through settings search keywords', () => {
    const text = (id: string) => {
      const s = SETTINGS_SECTIONS.find((x) => x.id === id)
      return `${s?.label} ${s?.shortDesc} ${s?.keywords}`.toLowerCase()
    }
    expect(text('agents')).toContain('idle')
    expect(text('agents')).toContain('antigravity chat titles')
    expect(text('providers')).toContain('minimax')
    expect(text('host')).toContain('gitea')
  })
})
