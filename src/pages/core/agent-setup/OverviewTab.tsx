import React from 'react'
import { AlertTriangle, CheckCircle2, Database, Info, PackageCheck, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, FileList, Stat } from './parts'
import type { AgentSetupTab } from './AgentSetupTabs'
import { attentionItems, type AttentionItem, type AttentionTone } from './types'

const TONE_ICON: Record<AttentionTone, React.ReactNode> = {
  danger: <ShieldAlert className="w-3.5 h-3.5 text-destructive shrink-0" />,
  warning: <AlertTriangle className="w-3.5 h-3.5 text-warning-text shrink-0" />,
  info: <Info className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
}

export function OverviewTab({ onOpen, onNavigate }: { onOpen: (path: string) => void; onNavigate: (tab: AgentSetupTab) => void }) {
  const status = useAgentSetupStore((s) => s.status)
  const overview = useAgentSetupStore((s) => s.overview)
  const rules = useAgentSetupStore((s) => s.rules)
  const coverage = useAgentSetupStore((s) => s.coverage)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const call = useAgentSetupStore((s) => s.call)
  const [problems, setProblems] = React.useState<string[] | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  if (!status || !overview) return null
  const skills = overview.sets.reduce((n, s) => n + s.skills.length, 0)
  const installedRepos = overview.assignments.filter((a) => a.installed).length
  const switchedOff = (rules?.switches.off.length ?? 0) + Object.values(rules?.switches.projects ?? {}).flat().length
  const changes = status.store.files.length
  const release = status.store.release
  const attention = attentionItems(status, overview, rules, coverage)

  const run = async (item: AttentionItem) => {
    const action = item.action
    if (!action) return
    if (action.job) {
      setBusy(item.id)
      try {
        await runJob(action.job.title, action.job.op, action.job.params)
        await refresh({ quiet: true })
      } finally {
        setBusy(null)
      }
    } else if (action.tab) onNavigate(action.tab)
  }

  return (
    <div className="space-y-4">
      <Card title="Needs attention" icon={<ShieldAlert className="w-3.5 h-3.5" />} actions={<Badge variant={attention.length ? 'warning' : 'success'}>{attention.length}</Badge>}>
        {attention.length === 0 ? (
          <p className="text-xs text-success-text flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Everything enforced
            {coverage ? `: ${coverage.summary.enforced} of ${coverage.summary.total} folders` : ''}.
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {attention.map((item) => (
              <li key={item.id} className="flex items-start gap-2 py-1.5">
                <span className="mt-0.5">{TONE_ICON[item.tone]}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium">{item.title}</div>
                  {item.detail ? <div className="text-[11px] text-muted-foreground truncate" title={item.detail}>{item.detail}</div> : null}
                </div>
                {item.action ? (
                  <Button
                    size="xs"
                    variant={item.tone === 'danger' ? 'primary' : 'outline'}
                    loading={busy === item.id}
                    disabled={busy !== null}
                    onClick={() => void run(item)}
                  >
                    {item.action.label}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        <Stat label="Rule sets" value={overview.sets.length} />
        <Stat label="Skills" value={skills} />
        <Stat label="Assigned repos" value={overview.assignments.length} />
        <Stat label="Installed repos" value={`${installedRepos}/${overview.assignments.length}`} />
        {coverage ? (
          <Stat
            label="Enforced repos"
            value={`${coverage.summary.enforced}/${coverage.summary.total}`}
            tone={coverage.summary.attention ? 'warning' : 'success'}
          />
        ) : null}
        <Stat label="Unpublished changes" value={changes} tone={changes ? 'warning' : 'success'} />
        <Stat label="Rules switched off" value={switchedOff} tone={switchedOff ? 'warning' : 'success'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Database store" icon={<Database className="w-3.5 h-3.5" />}>
          <dl className="grid grid-cols-[96px_1fr] gap-y-1 text-xs">
            <dt className="text-muted-foreground">Latest release</dt>
            <dd className="truncate">{release ? `#${release.id} ${release.message}` : 'none yet'}</dd>
            <dt className="text-muted-foreground">Published</dt>
            <dd>{release ? `${release.createdAt.slice(0, 16).replace('T', ' ')} by ${release.author}` : '—'}</dd>
            <dt className="text-muted-foreground">Draft</dt>
            <dd>
              {status.store.draftFiles} files{' '}
              {changes ? <Badge variant="warning">{changes} unpublished</Badge> : <Badge variant="success">published</Badge>}
            </dd>
            <dt className="text-muted-foreground">Installed</dt>
            <dd>
              {status.store.installedRelease ? `release #${status.store.installedRelease}` : 'not installed from the store yet'}{' '}
              {release && status.store.installedRelease && status.store.installedRelease !== release.id ? (
                <Badge variant="warning">older than latest</Badge>
              ) : null}
            </dd>
            <dt className="text-muted-foreground">Host</dt>
            <dd className="truncate">{status.user}@{status.platform} · Python {status.python}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => onNavigate('publish')}>
              Review {changes} change{changes === 1 ? '' : 's'}
            </Button>
          </div>
        </Card>

        <Card title="Installation" icon={<PackageCheck className="w-3.5 h-3.5" />}>
          <ul className="space-y-1 text-xs">
            <li className="flex items-center gap-2">
              {status.installed.global ? <CheckCircle2 className="w-3.5 h-3.5 text-success-text" /> : <AlertTriangle className="w-3.5 h-3.5 text-warning-text" />}
              Global install: {status.installed.global ? 'installed' : 'not installed'}
              {status.installed.globalRelease ? ` (release #${status.installed.globalRelease})` : ''}
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" />
              {status.installed.repoManifests} repo install manifest{status.installed.repoManifests === 1 ? '' : 's'}
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-muted-foreground" />
              Rule switches: source {status.switchSupport.sourcePatched ? 'ready' : 'not added'}, installed hooks{' '}
              {status.switchSupport.installedPatched ? 'ready' : 'not ready'}
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => void runJob('Check global', 'setup.run', { action: 'check', scope: 'global' })}>
              Check global
            </Button>
            <Button size="xs" onClick={() => void runJob('Install global', 'setup.run', { action: 'install', scope: 'global' }).then(() => refresh({ quiet: true }))}>
              Install global
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('Check installed repos', 'setup.run', { action: 'check', scope: 'installed-repos' })}>
              Check repos
            </Button>
            <Button size="xs" onClick={() => void runJob('Install installed repos', 'setup.run', { action: 'install', scope: 'installed-repos' }).then(() => refresh({ quiet: true }))}>
              Install repos
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('Verify', 'setup.run', { action: 'verify' })}>
              Verify
            </Button>
          </div>
        </Card>
      </div>

      <Card
        title="Health"
        icon={<ShieldCheck className="w-3.5 h-3.5" />}
        actions={
          <Button
            size="xs"
            variant="outline"
            onClick={() => void call<{ problems: string[] }>('validate').then((r) => setProblems(r.problems)).catch(() => undefined)}
          >
            Validate
          </Button>
        }
      >
        {(problems ?? overview.skillProblems).length === 0 && overview.orphanFolders.length === 0 ? (
          <p className="text-xs text-success-text flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> No problems found{problems ? ' (full validation)' : ''}.
          </p>
        ) : (
          <ul className="space-y-1 text-xs text-warning-text list-disc pl-5">
            {(problems ?? [...overview.skillProblems, ...overview.orphanFolders.map((o) => `${o}: folder not declared in rule-sets.json`)]).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="ai-setup documents">
        <FileList files={overview.topDocs} onOpen={onOpen} />
      </Card>
    </div>
  )
}
