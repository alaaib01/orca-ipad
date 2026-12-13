import React from 'react'
import { AlertTriangle, ShieldCheck, ShieldOff } from 'lucide-react'
import { Badge, Button, cn } from '@/components/ui'
import { useWorkspaceStore } from '@/state'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, Toggle, selectClass } from './parts'
import { ruleOffFor, type RuleInfo } from './types'

/** Switch guard rules on and off, for every repo or one repo. Rules are enforced by ai-setup's hooks. */
export function RulesTab() {
  const rules = useAgentSetupStore((s) => s.rules)
  const overview = useAgentSetupStore((s) => s.overview)
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const [scope, setScope] = React.useState<string>('')
  const [busy, setBusy] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  /** A hard rule the user asked to turn off and has not confirmed yet. */
  const [confirming, setConfirming] = React.useState<string | null>(null)
  const orcaRepos = useWorkspaceStore((s) => s.repos)
  if (!rules || !overview) return null
  const { support, switches } = rules
  const ready = Boolean(support.sourcePatched && support.installedPatched)
  const repoPaths = [
    ...new Set([
      ...overview.assignments.map((a) => a.path),
      ...orcaRepos.filter((r) => r.kind !== 'folder' && r.path).map((r) => r.path)
    ])
  ].sort()
  const q = query.trim().toLowerCase()
  const visible = rules.rules.filter((r) => !q || r.id.toLowerCase().includes(q) || r.summary.toLowerCase().includes(q))

  const setRule = async (rule: RuleInfo, enabled: boolean) => {
    setBusy(rule.id)
    setConfirming(null)
    try {
      await call('rules.setSwitch', {
        rule: rule.id,
        enabled,
        ...(scope ? { project: scope } : {}),
        ...(!enabled && rule.hard ? { confirmHard: true } : {})
      })
      await refresh({ quiet: true })
    } catch {
      // Banner shows the error.
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <Card title="Switch support" icon={<ShieldCheck className="w-3.5 h-3.5" />}>
        <p className="text-xs text-muted-foreground">
          A switched-off rule lets the guard hooks pass the action it would block. The hooks read the switches from
          <code> {rules.switchFile}</code>, inside the hook state folder that agents cannot write. Switching needs a small
          check in <code>user_override.allowed()</code>: add it to the source, then install (global) to put it in the live hooks.
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant={support.sourcePatched ? 'success' : 'warning'}>source {support.sourcePatched ? 'has the check' : 'missing the check'}</Badge>
          <Badge variant={support.installedPatched ? 'success' : 'warning'}>
            installed hooks {support.installedPatched ? 'have the check' : support.installedPatched === null ? 'not installed' : 'missing the check'}
          </Badge>
          {!support.sourcePatched ? (
            <Button
              size="xs"
              variant="primary"
              onClick={() => void call('rules.enableSupport').then(() => refresh({ quiet: true })).catch(() => undefined)}
            >
              Add switch check to source
            </Button>
          ) : null}
          {support.sourcePatched && !support.installedPatched ? (
            <Button
              size="xs"
              variant="primary"
              onClick={() =>
                void runJob('Install global (rule switches)', 'setup.run', { action: 'install', scope: 'global' }).then(() =>
                  refresh({ quiet: true })
                )
              }
            >
              Install global to activate
            </Button>
          ) : null}
        </div>
        {!ready ? (
          <p className="flex items-center gap-1.5 text-[11.5px] text-warning-text">
            <AlertTriangle className="w-3.5 h-3.5" /> Switches are saved but have no effect until both badges are green. Publish the source change in Releases, then install global.
          </p>
        ) : null}
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Scope</span>
        <select className={selectClass} value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">Every repo (global)</option>
          {repoPaths.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input
          className="h-9 px-3 rounded-xl bg-card border border-border text-xs flex-1 min-w-[160px]"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter rules"
        />
        <span className="text-[11px] text-muted-foreground">
          {switches.off.length} off everywhere · {Object.values(switches.projects).flat().length} off per repo
        </span>
      </div>

      <div className="rounded-2xl border border-border overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-surface/70 text-muted-foreground">
            <tr className="text-left">
              <th className="px-3 py-2 font-medium w-[64px]">On</th>
              <th className="px-3 py-2 font-medium">Rule</th>
              <th className="px-3 py-2 font-medium hidden lg:table-cell">Enforced by</th>
              <th className="px-3 py-2 font-medium">Switch</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {visible.map((rule) => {
              const off = ruleOffFor(switches, rule.id, scope || null)
              const offHere = scope ? (switches.projects[scope] ?? []).includes(rule.id) : switches.off.includes(rule.id)
              const inheritedOff = off === 'global' && Boolean(scope)
              return (
                <tr key={rule.id} className={cn('align-top', off && 'bg-destructive/5')}>
                  <td className="px-3 py-2">
                    <Toggle
                      checked={!offHere && !inheritedOff}
                      disabled={busy !== null || rule.switchable === 'none' || inheritedOff}
                      onChange={(next) => {
                        if (!next && rule.hard) setConfirming(rule.id)
                        else void setRule(rule, next)
                      }}
                      label={`${rule.id} ${offHere ? 'off' : 'on'}`}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium">{rule.id}</span>
                      {rule.hard ? <Badge variant="danger">hard</Badge> : <Badge variant="outline">overridable</Badge>}
                      {off ? (
                        <Badge variant="warning">
                          <ShieldOff className="w-3 h-3 inline mr-0.5" />
                          off {off === 'global' ? 'everywhere' : 'in this repo'}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{rule.summary}</div>
                    {confirming === rule.id ? (
                      <div role="alert" className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-destructive">
                        <span>Turn off hard rule?</span>
                        <Button size="xs" variant="danger" disabled={busy !== null} onClick={() => void setRule(rule, false)}>
                          Confirm
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => setConfirming(null)}>
                          Cancel
                        </Button>
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 hidden lg:table-cell text-[11px] text-muted-foreground">{rule.enforcedBy.join(', ') || '—'}</td>
                  <td className="px-3 py-2 text-[11px]">
                    {rule.switchable === 'full' ? (
                      <span className="text-success-text">fully switchable</span>
                    ) : rule.switchable === 'partial' ? (
                      <span className="text-warning-text" title={`Still enforced by: ${rule.notSwitchableBy.join(', ')}`}>
                        partly: {rule.notSwitchableBy.join(', ')} still apply
                      </span>
                    ) : (
                      <span className="text-muted-foreground" title={rule.notSwitchableBy.join(', ')}>
                        not switchable here
                      </span>
                    )}
                    {inheritedOff ? <div className="text-muted-foreground">off globally; switch it in the global scope</div> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
