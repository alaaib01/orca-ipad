import { describe, expect, it } from 'vitest'
import { humanizeRrule } from '../src/pages/core/automations/rrule'

describe('humanizeRrule', () => {
  it('formats weekly, daily and interval rules', () => {
    expect(humanizeRrule('FREQ=WEEKLY;BYDAY=SA;BYHOUR=7;BYMINUTE=0')).toBe('Weekly · Sat · 07:00')
    expect(humanizeRrule('FREQ=DAILY;BYHOUR=9;BYMINUTE=30')).toBe('Daily · 09:30')
    expect(humanizeRrule('FREQ=HOURLY;INTERVAL=2')).toBe('Every 2 hours')
  })
  it('falls back to the raw string', () => {
    expect(humanizeRrule('FREQ=YEARLY;BYMONTH=3')).toBe('FREQ=YEARLY;BYMONTH=3')
    expect(humanizeRrule('every tuesday')).toBe('every tuesday')
    expect(humanizeRrule(undefined)).toBe('')
  })
})
