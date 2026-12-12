import { useCallback, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, X } from 'lucide-react'
import {
  accountLabel,
  accountSwitchApi,
  describeAccountSwitch,
  readHostRunningSessionsMove,
  readRunningSessionsChoice,
  writeRunningSessionsChoice,
  type AccountSwitchNotice,
  type RunningSessionsChoice,
  type SwitchProvider
} from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { Button, SegmentedControl, cn } from './ui'

export interface SwitchableAccount {
  id: string
  label: string
}

/**
 * Switches Claude/Codex/Antigravity accounts on the host the way orca-new's paired clients do:
 * the host moves its running terminals per this device's running-sessions choice, and a left-open
 * Ask is answered from the notice's Restart button.
 */
export function useAccountSwitch(onSwitched: () => void | Promise<void>) {
  const [switchingKey, setSwitchingKey] = useState<string | null>(null)
  const [notice, setNotice] = useState<AccountSwitchNotice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  const [choice, setChoiceState] = useState<RunningSessionsChoice>(() => readRunningSessionsChoice())
  const labelsRef = useRef({ previous: 'the previous account', next: 'the new account' })

  const setChoice = useCallback((next: RunningSessionsChoice) => {
    writeRunningSessionsChoice(next)
    setChoiceState(next)
  }, [])

  const switchAccount = useCallback(
    async (
      provider: SwitchProvider,
      accountId: string | null,
      roster: { accounts: SwitchableAccount[]; activeAccountId: string | null }
    ) => {
      setSwitchingKey(`${provider}:${accountId ?? 'system-default'}`)
      setError(null)
      setNotice(null)
      const labels = {
        previous: accountLabel(roster.accounts, roster.activeAccountId),
        next: accountLabel(roster.accounts, accountId)
      }
      labelsRef.current = labels
      try {
        let result: unknown
        if (provider === 'claude') {
          result = await accountSwitchApi.selectClaude(accountId, choice)
        } else if (provider === 'codex') {
          result = await accountSwitchApi.selectCodex(accountId)
        } else {
          if (accountId === null) throw new Error('Antigravity has no System default account.')
          result = await accountSwitchApi.selectAntigravityAccount(accountId, choice)
        }
        setNotice(describeAccountSwitch(provider, accountId, readHostRunningSessionsMove(result), labels))
        nativeBridge.haptic('success')
        await onSwitched()
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to switch ${provider} account`)
      } finally {
        setSwitchingKey(null)
      }
    },
    [choice, onSwitched]
  )

  const restartAsked = useCallback(async () => {
    const ask = notice?.ask
    if (!ask) return
    setRestarting(true)
    setError(null)
    try {
      const result =
        ask.provider === 'claude'
          ? await accountSwitchApi.restartClaudeSessions(ask.accountId, ask.askId)
          : ask.accountId !== null
            ? await accountSwitchApi.restartAntigravitySessions(ask.accountId)
            : undefined
      const move = readHostRunningSessionsMove(result)
      setNotice(
        move
          ? describeAccountSwitch(
              ask.provider,
              ask.accountId,
              { ...move, canRestart: 0 },
              labelsRef.current
            )
          : null
      )
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `${ask.provider === 'claude' ? 'Claude' : 'Antigravity'} account update failed.`
      )
    } finally {
      setRestarting(false)
    }
  }, [notice])

  return {
    switchingKey,
    notice,
    error,
    restarting,
    choice,
    setChoice,
    switchAccount,
    restartAsked,
    dismissNotice: () => setNotice(null),
    dismissError: () => setError(null)
  }
}

export function AccountSwitchNoticeBanner({
  notice,
  restarting,
  onRestart,
  onDismiss
}: {
  notice: AccountSwitchNotice
  restarting: boolean
  onRestart: () => void
  onDismiss: () => void
}) {
  const warn = notice.tone === 'warning'
  const Icon = warn ? AlertTriangle : CheckCircle2
  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-2.5 px-3.5 py-2.5 rounded-[10px] border text-xs',
        warn ? 'border-warning/40 bg-warning/10' : 'border-success/40 bg-success/10'
      )}
    >
      <Icon
        className={cn('w-4 h-4 shrink-0 mt-0.5', warn ? 'text-warning-text' : 'text-success-text')}
        aria-hidden
      />
      <div className="flex-1 min-w-0">
        <div className="font-medium text-foreground">{notice.message}</div>
        {notice.detail && <div className="text-muted-foreground mt-0.5">{notice.detail}</div>}
      </div>
      {notice.ask && (
        <Button size="xs" variant="secondary" loading={restarting} onClick={onRestart}>
          Restart
        </Button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="shrink-0 p-1 -m-1 rounded text-muted-foreground hover-text-fg cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}

const CHOICE_OPTIONS: Array<{ value: RunningSessionsChoice; label: string }> = [
  { value: 'ask', label: 'Ask' },
  { value: 'restart', label: 'Restart' },
  { value: 'keep', label: 'Keep running' }
]

/** orca-new's "When you switch accounts while Claude is running in terminals" setting, per device. */
export function RunningSessionsChoiceControl({
  value,
  onChange
}: {
  value: RunningSessionsChoice
  onChange: (next: RunningSessionsChoice) => void
}) {
  return <SegmentedControl value={value} onChange={onChange} options={CHOICE_OPTIONS} />
}
