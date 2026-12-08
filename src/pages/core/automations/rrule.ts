const DAYS: Record<string, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun'
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Human-readable summary of a simple RRULE; falls back to the raw string. */
export function humanizeRrule(raw: string | null | undefined): string {
  const input = (raw ?? '').trim()
  if (!input) return ''
  const parts: Record<string, string> = {}
  for (const seg of input.replace(/^RRULE:/i, '').split(';')) {
    const [k, v] = seg.split('=')
    if (k && v) parts[k.toUpperCase()] = v.toUpperCase()
  }
  const freq = parts.FREQ
  if (!freq) return input
  const interval = Math.max(1, Number(parts.INTERVAL ?? '1') || 1)
  const hour = parts.BYHOUR !== undefined ? Number(parts.BYHOUR) : undefined
  const minute = parts.BYMINUTE !== undefined ? Number(parts.BYMINUTE) : 0
  const hasTime = hour !== undefined && Number.isInteger(hour) && Number.isInteger(minute)
  const time = hasTime ? `${pad(hour as number)}:${pad(minute)}` : ''
  const days = (parts.BYDAY ?? '')
    .split(',')
    .map((d) => DAYS[d.slice(-2)])
    .filter(Boolean)

  const unsupported = Object.keys(parts).some(
    (k) => !['FREQ', 'INTERVAL', 'BYHOUR', 'BYMINUTE', 'BYDAY', 'WKST', 'BYSECOND'].includes(k)
  )
  if (unsupported) return input

  const join = (label: string) => (time ? `${label} · ${time}` : label)
  switch (freq) {
    case 'MINUTELY':
      return interval === 1 ? 'Every minute' : `Every ${interval} minutes`
    case 'HOURLY':
      return interval === 1 ? 'Every hour' : `Every ${interval} hours`
    case 'DAILY':
      return join(interval === 1 ? 'Daily' : `Every ${interval} days`)
    case 'WEEKLY': {
      const base = interval === 1 ? 'Weekly' : `Every ${interval} weeks`
      return join(days.length ? `${base} · ${days.join(', ')}` : base)
    }
    case 'MONTHLY':
      return join(interval === 1 ? 'Monthly' : `Every ${interval} months`)
    default:
      return input
  }
}
