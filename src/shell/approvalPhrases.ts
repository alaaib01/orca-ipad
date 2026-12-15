/**
 * Approval lines the ai-setup guard hooks accept when the user types them (hooks `user_override.py`,
 * `session_budget.py`). The hooks read only text the user typed, so the app builds the line and copies it;
 * the user pastes it into the agent's prompt themselves.
 */

export type ApprovalKind = 'override' | 'approve-base' | 'allow-read' | 'continue'

export interface ApprovalRule {
  id: string
  summary: string
}

export interface ApprovalDraft {
  kind: ApprovalKind
  rule: string
  target: string
  token: string
  service: string
  reason: string
}

export const APPROVAL_KINDS: Array<{ id: ApprovalKind; label: string; hint: string }> = [
  { id: 'override', label: 'USER-OVERRIDE', hint: 'Lift one overridable rule for a target, for this session' },
  { id: 'approve-base', label: 'USER-APPROVE-BASE', hint: 'Approve the proposed squash into the base branch' },
  { id: 'allow-read', label: 'USER-ALLOW-READ', hint: 'Allow read-only diagnostics on a remote service' },
  { id: 'continue', label: 'USER-CONTINUE', hint: 'Keep a long session going past the budget notice' }
]

/** Hard rules: the hooks never accept an override for them (`user_override.HARD`, plus R-GIT-BASE's token gate). */
export const HARD_RULES = new Set([
  'R-GIT',
  'R-GIT-BASE',
  'R-REMOTE',
  'R-PUBLISH',
  'R-SECRETS',
  'R-LOCAL-DB',
  'R-WEB',
  'R-SANDBOX',
  'R-CODE',
  'R-MODEL'
])

/** Used until the Agent Setup page has loaded the live rule list from the host. */
export const FALLBACK_OVERRIDE_RULES: ApprovalRule[] = [
  { id: 'R-ORCA', summary: 'Orca setup, worktrees and main-checkout edits' },
  { id: 'R-CLEAN', summary: 'Leftover files or debug code at turn end' },
  { id: 'R-DEPS', summary: 'Dependency changes' },
  { id: 'R-CONTRACT', summary: 'Schema or contract changes' },
  { id: 'R-RULESTORE', summary: 'Draft writes to the ai-setup rule store' },
  { id: 'R-LINEAR', summary: 'Issue tracker writes outside the procedure' },
  { id: 'R-BROWSER', summary: 'Browser checks of local pages' },
  { id: 'R-DELETE', summary: 'Deletes outside the project or temp folders' },
  { id: 'R-LOCK', summary: 'Writing a path another agent holds' },
  { id: 'R-LOCAL-STACK', summary: 'Starting or stopping local dev servers' },
  { id: 'R-LOCAL-DATA', summary: 'Hand-made row changes in the local database' },
  { id: 'R-MACHINERY', summary: 'Editing files ai-setup installs' },
  { id: 'R-PLACEMENT', summary: 'Agent state outside Orca' },
  { id: 'R-TEMP', summary: 'Temp, cache or logs in .ai/' },
  { id: 'R-SHELL-EDIT', summary: 'Editing source files through the shell' },
  { id: 'R-SUPPRESS', summary: 'Lint or type suppressions' },
  { id: 'R-ATTRIB', summary: 'AI attribution' },
  { id: 'R-FROZEN-UI', summary: 'Changes to frozen UI' },
  { id: 'R-STAMP', summary: 'Code base stamps on records' }
]

export const READ_SERVICES = ['github', 'databricks'] as const

export const REASON_PRESETS: Record<ApprovalKind, string[]> = {
  override: [
    'needed for the current task',
    'approved after reviewing the change',
    'one-off for this session',
    'intended change, I checked it'
  ],
  'approve-base': [],
  'allow-read': ['diagnose the failing run', 'check the current remote state', 'read logs for the bug'],
  continue: ['task is not finished yet', 'keep going on the same task']
}

/** Rule ids look like `R-ORCA`; anything else would never match the hooks' pattern. */
const RULE_ID = /^R-[A-Z-]+$/
const TOKEN = /^[0-9a-f]{8}$/

/** The hooks split a target at whitespace, so a target must be one word. */
export function normalizeTarget(target: string): string {
  return target.trim().replace(/\s+/g, '')
}

/** One line only: the hooks match a single line, so newlines in the reason would cut it short. */
export function normalizeReason(reason: string): string {
  return reason.replace(/\s+/g, ' ').trim()
}

/** Why the draft cannot be built yet, or null when it is complete. */
export function approvalProblem(draft: ApprovalDraft): string | null {
  const reason = normalizeReason(draft.reason)
  switch (draft.kind) {
    case 'override':
      if (!RULE_ID.test(draft.rule)) return 'Pick a rule'
      if (HARD_RULES.has(draft.rule)) return `${draft.rule} is a hard rule and cannot be overridden`
      if (!normalizeTarget(draft.target)) return 'Enter or pick a target'
      return reason ? null : 'Enter a reason'
    case 'approve-base':
      return TOKEN.test(draft.token.trim().toLowerCase()) ? null : 'The token is 8 hex characters from the proposal'
    case 'allow-read':
      if (!READ_SERVICES.includes(draft.service as (typeof READ_SERVICES)[number])) return 'Pick a service'
      return reason ? null : 'Enter a reason'
    case 'continue':
      return reason ? null : 'Enter a reason'
  }
}

/** The exact line to paste into the agent's prompt, or null while the draft is incomplete. */
export function buildApprovalLine(draft: ApprovalDraft): string | null {
  if (approvalProblem(draft)) return null
  const reason = normalizeReason(draft.reason)
  switch (draft.kind) {
    case 'override':
      return `USER-OVERRIDE: ${draft.rule} ${normalizeTarget(draft.target)} — ${reason}`
    case 'approve-base':
      return `USER-APPROVE-BASE: ${draft.token.trim().toLowerCase()}`
    case 'allow-read':
      return `USER-ALLOW-READ: ${draft.service} — ${reason}`
    case 'continue':
      return `USER-CONTINUE: long-session — ${reason}`
  }
}

/** The live rule list (Agent Setup) without hard rules, else the built-in list. */
export function overridableRules(live: Array<{ id: string; summary: string; hard: boolean }> | null | undefined): ApprovalRule[] {
  const rules = (live ?? [])
    .filter((r) => !r.hard && !HARD_RULES.has(r.id) && RULE_ID.test(r.id))
    .map((r) => ({ id: r.id, summary: r.summary }))
  return rules.length ? rules : FALLBACK_OVERRIDE_RULES
}
