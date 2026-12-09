import React from 'react'
import { AlertTriangle, CheckCircle2, GitBranch, PackageCheck, ShieldCheck } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, FileList, Stat } from './parts'
import type { AgentSetupTab } from './AgentSetupTabs'

export function OverviewTab({ onOpen, onNavigate }: { onOpen: (path: string) => void; onNavigate: (tab: AgentSetupTab) => void }) {
  const status = useAgentSetupStore((s) => s.status)
  const overview = useAgentSetupStore((s) => s.overview)
  const rules = useAgentSetupStore((s) => s.rules)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const call = useAgentSetupStore((s) => s.call)
  const [problems, setProblems] = React.useState<string[] | null>(null)
  if (!status || !overview) return null
  const skills = overview.sets.reduce((n, s) => n + s.skills.length, 0)
  const installedRepos = overview.assignments.filter((a) => a.installed).length
  const switchedOff = (rules?.switches.off.length ?? 0) + Object.values(rules?.switches.projects ?? {}).flat().length
  const changes = status.git.files.length

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Rule sets" value={overview.sets.length} />
        <Stat label="Skills" value={skills} />
        <Stat label="Assigned repos" value={overview.assignments.length} />
        <Stat label="Installed repos" value={`${installedRepos}/${overview.assignments.length}`} />
        <Stat label="Unpublished changes" value={changes} tone={changes ? 'warning' : 'success'} />
        <Stat label="Rules switched off" value={switchedOff} tone={switchedOff ? 'warning' : 'success'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Source checkout" icon={<GitBranch className="w-3.5 h-3.5" />}>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
            <dt className="text-muted-foreground">Path</dt>
            <dd className="font-mono truncate" title={status.root}>{status.root}</dd>
            <dt className="text-muted-foreground">Branch</dt>
            <dd>
              {status.git.branch}{' '}
              {status.git.ahead ? <Badge variant="warning">{status.git.ahead} ahead</Badge> : null}{' '}
              {status.git.behind ? <Badge variant="warning">{status.git.behind} behind</Badge> : null}
              {status.git.isLinkedWorktree ? <Badge variant="outline">worktree</Badge> : null}
            </dd>
            <dt className="text-muted-foreground">Last commit</dt>
            <dd className="truncate">{status.git.head ? `${status.git.head.hash} ${status.git.head.subject}` : '—'}</dd>
            <dt className="text-muted-foreground">Installed from</dt>
            <dd className="truncate">
              {status.sourceLink ?? 'not installed yet'}{' '}
              {status.isActiveSource ? <Badge variant="success">this checkout</Badge> : status.sourceLink ? <Badge variant="warning">other checkout</Badge> : null}
            </dd>
            <dt className="text-muted-foreground">Host</dt>
            <dd>{status.user}@{status.platform} · Python {status.python}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => onNavigate('publish')}>
              Review {changes} change{changes === 1 ? '' : 's'}
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('git pull --ff-only', 'git.pull')}>
              Pull
            </Button>
          </div>
        </Card>

        <Card title="Installation" icon={<PackageCheck className="w-3.5 h-3.5" />}>
          <ul className="space-y-1.5 text-xs">
            <li className="flex items-center gap-2">
              {status.installed.global ? <CheckCircle2 className="w-3.5 h-3.5 text-success-text" /> : <AlertTriangle className="w-3.5 h-3.5 text-warning-text" />}
              Global install (agent homes, hooks, orca-util): {status.installed.global ? 'installed' : 'not installed'}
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
            <Button size="xs" onClick={() => void runJob('Install global', 'setup.run', { action: 'install', scope: 'global' })}>
              Install global
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('Check installed repos', 'setup.run', { action: 'check', scope: 'installed-repos' })}>
              Check repos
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
