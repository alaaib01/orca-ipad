import { describe, expect, it } from 'vitest'
import {
  FALLBACK_OVERRIDE_RULES,
  approvalProblem,
  buildApprovalLine,
  overridableRules,
  type ApprovalDraft
} from '../src/shell/approvalPhrases'
import { parseLinearStatus } from '../src/pages/core/settings/LinearConnectionCard'

// The patterns ai-setup's hooks match (user_override.py LINE / APPROVE_BASE / ALLOW_READ, session_budget.py CHOICE).
const PREFIX = String.raw`^\s*(?:(?:\d{1,3}[.)]|[-*+>])\s+)?`
const OVERRIDE = new RegExp(PREFIX + String.raw`USER-OVERRIDE:\s*(R-[A-Z-]+)\s+(\S+)\s+[—–-]+\s*(\S.*)$`)
const APPROVE_BASE = new RegExp(PREFIX + String.raw`USER-APPROVE-BASE:\s*([0-9a-f]{8})\s*$`)
const ALLOW_READ = new RegExp(PREFIX + String.raw`USER-ALLOW-READ:\s*(databricks|github)\s+[—–-]+\s*\S`, 'i')
const CONTINUE = new RegExp(PREFIX + String.raw`USER-CONTINUE:\s*long-session\s+[—–-]+\s*\S`)

const base: ApprovalDraft = { kind: 'override', rule: '', target: '', token: '', service: 'github', reason: '' }

describe('approval lines', () => {
  it('builds a USER-OVERRIDE line the hooks parse', () => {
    const line = buildApprovalLine({
      ...base,
      rule: 'R-ORCA',
      target: ' /Volumes/dev/my repo ',
      reason: 'needed\nfor the task '
    })
    expect(line).toBe('USER-OVERRIDE: R-ORCA /Volumes/dev/myrepo — needed for the task')
    const m = OVERRIDE.exec(line ?? '')
    expect(m?.slice(1)).toEqual(['R-ORCA', '/Volumes/dev/myrepo', 'needed for the task'])
  })

  it('refuses hard rules, missing target and missing reason', () => {
    expect(approvalProblem({ ...base, rule: 'R-GIT', target: 'x', reason: 'r' })).toMatch(/hard rule/)
    expect(approvalProblem({ ...base, rule: 'R-ORCA', reason: 'r' })).toMatch(/target/)
    expect(approvalProblem({ ...base, rule: 'R-ORCA', target: 'x' })).toMatch(/reason/)
    expect(buildApprovalLine({ ...base, rule: 'R-GIT', target: 'x', reason: 'r' })).toBeNull()
  })

  it('builds USER-APPROVE-BASE only for an 8-hex token', () => {
    expect(buildApprovalLine({ ...base, kind: 'approve-base', token: 'ABC' })).toBeNull()
    const line = buildApprovalLine({ ...base, kind: 'approve-base', token: ' 3FA9C21B ' })
    expect(line).toBe('USER-APPROVE-BASE: 3fa9c21b')
    expect(APPROVE_BASE.test(line ?? '')).toBe(true)
  })

  it('builds USER-ALLOW-READ and USER-CONTINUE lines', () => {
    const read = buildApprovalLine({ ...base, kind: 'allow-read', service: 'databricks', reason: 'logs' })
    expect(read).toBe('USER-ALLOW-READ: databricks — logs')
    expect(ALLOW_READ.test(read ?? '')).toBe(true)
    expect(buildApprovalLine({ ...base, kind: 'allow-read', service: 'aws', reason: 'x' })).toBeNull()
    const cont = buildApprovalLine({ ...base, kind: 'continue', reason: 'not done' })
    expect(cont).toBe('USER-CONTINUE: long-session — not done')
    expect(CONTINUE.test(cont ?? '')).toBe(true)
  })

  it('uses live overridable rules and falls back to the built-in list', () => {
    expect(overridableRules(null)).toBe(FALLBACK_OVERRIDE_RULES)
    expect(
      overridableRules([
        { id: 'R-ORCA', summary: 'orca', hard: false },
        { id: 'R-GIT', summary: 'git', hard: true },
        { id: 'R-REMOTE', summary: 'remote', hard: false },
        { id: 'bad id', summary: 'x', hard: false }
      ])
    ).toEqual([{ id: 'R-ORCA', summary: 'orca' }])
  })
})

describe('parseLinearStatus', () => {
  it('reads workspaces, falls back to the viewer, and keeps credential errors', () => {
    expect(
      parseLinearStatus({
        connected: true,
        workspaces: [{ id: 'w1', organizationName: 'Acme', displayName: 'Sam' }, null]
      })
    ).toEqual({ connected: true, accounts: [{ id: 'w1', label: 'Acme · Sam' }], credentialError: null })
    expect(
      parseLinearStatus({ connected: false, viewer: { organizationName: 'Acme' }, credentialError: 'locked' })
    ).toEqual({ connected: false, accounts: [{ id: null, label: 'Acme' }], credentialError: 'locked' })
    expect(parseLinearStatus(null)).toEqual({ connected: false, accounts: [], credentialError: null })
  })
})
