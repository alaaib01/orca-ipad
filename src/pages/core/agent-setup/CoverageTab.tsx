import React from 'react'
import { AlertTriangle, CheckCircle2, FolderGit2, GitBranch, Info, PackageCheck, Search } from 'lucide-react'
import { Badge, Button, EmptyState, cn } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, ConfirmButton } from './parts'
import type { AgentSetupTab } from './AgentSetupTabs'
import {
  COVERAGE_STATUSES,
  coverageTone,
  groupFilteredCoverage,
  type Coverage,
  type CoverageRepo,
  type CoverageStatus
} from './types'

const STATUS_LABEL: Record<CoverageStatus, string> = {
  enforced: 'enforced',
  stale: 'stale',
  drift: 'drift',
  'not-installed': 'not installed',
  unassigned: 'unassigned',
  orphan: 'orphan',
  missing: 'missing'
}

function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() || path
}

/**
 * Coverage: whether every agent in every Orca repo and worktree runs under the rules. A folder is enforced when it is
 * assigned, installed from the current release and its agent files are present (worktrees: the mirrored links resolve).
 */
export function CoverageTab({ onNavigate }: { onNavigate: (tab: AgentSetupTab) => void }) {
  const coverage = useAgentSetupStore((s) => s.coverage)
  const loading = useAgentSetupStore((s) => s.loading)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const setFocusRepo = useAgentSetupStore((s) => s.setFocusRepo)
  const [filter, setFilter] = React.useState<CoverageStatus | 'all'>('all')
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState<string | null>(null)

  const act = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await work()
    } finally {
      setBusy(null)
      await refresh({ quiet: true })
    }
  }

  if (!coverage) {
    return (
      <EmptyState
        title={loading ? 'Scanning…' : 'No coverage data yet'}
        description="The backend returns the coverage scan with its snapshot. If this stays empty, redeploy the backend on the Backend tab."
        action={
          <Button size="sm" onClick={() => void refresh()}>
            Scan again
          </Button>
        }
      />
    )
  }

  const groups = groupFilteredCoverage(coverage.repos, filter, query)
  const notInstalled = coverage.repos.filter((r) => r.status === 'not-installed' && r.kind === 'main' && r.assignment)
  const installedMains = coverage.repos.filter((r) => r.installed && r.kind === 'main').length

  const installRepo = (r: CoverageRepo) =>
    runJob(`Install ${baseName(r.mainPath)}`, 'setup.run', {
      action: 'install',
      scope: 'repo',
      repo: r.mainPath,
      sets: r.assignment?.sets ?? []
    })

  const installAll = () =>
    act('install-all', async () => {
      for (const r of notInstalled) await installRepo(r)
    })

  const fixButtons = (r: CoverageRepo): React.ReactNode[] => {
    const out: React.ReactNode[] = []
    for (const fix of r.fixes) {
      if (fix === 'assign') {
        out.push(
          <Button
            key={fix}
            size="xs"
            variant="outline"
            onClick={() => {
              setFocusRepo(r.mainPath)
              onNavigate('repos')
            }}
          >
            Assign
          </Button>
        )
      } else if (fix === 'install' || fix === 'reinstall') {
        out.push(
          <Button
            key={fix}
            size="xs"
            variant={fix === 'install' ? 'primary' : 'outline'}
            disabled={busy !== null || !r.assignment}
            loading={busy === `fix:${r.path}:${fix}`}
            onClick={() => void act(`fix:${r.path}:${fix}`, () => installRepo(r))}
          >
            {fix === 'install' ? 'Install' : 'Reinstall'}
          </Button>
        )
      } else if (fix === 'uninstall') {
        out.push(
          <ConfirmButton
            key={fix}
            label="Uninstall"
            confirmLabel="Restore backed-up files"
            disabled={busy !== null}
            onConfirm={() =>
              void act(`fix:${r.path}:${fix}`, () =>
                runJob(`Uninstall ${baseName(r.mainPath)}`, 'setup.run', { action: 'uninstall', scope: 'repo', repo: r.mainPath })
              )
            }
          />
        )
      } else if (fix === 'repair-worktrees') {
        out.push(
          <Button
            key={fix}
            size="xs"
            variant="outline"
            disabled={busy !== null}
            loading={busy === `fix:${r.path}:${fix}`}
            onClick={() =>
              void act(`fix:${r.path}:${fix}`, () =>
                runJob(`Repair worktree links of ${baseName(r.mainPath)}`, 'coverage.repairWorktrees', { repo: r.mainPath })
              )
            }
          >
            Repair worktree links
          </Button>
        )
      }
    }
    return out
  }

  const renderRow = (r: CoverageRepo, indent: boolean) => (
    <li key={r.path} className={cn('px-3 py-2', indent && 'pl-8 bg-surface/30')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {indent ? <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" /> : <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
        <span className="text-xs font-medium">{baseName(r.path)}</span>
        <Badge variant="outline">{r.kind}</Badge>
        <Badge variant={coverageTone(r.status) === 'neutral' ? 'neutral' : coverageTone(r.status)}>{STATUS_LABEL[r.status]}</Badge>
        {r.orcaUtil ? <Badge variant="ai">orca-util</Badge> : null}
        {r.installedRelease !== null ? <span className="text-[10.5px] text-muted-foreground">release #{r.installedRelease}</span> : null}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">{fixButtons(r)}</div>
      </div>
      <div className="text-[10.5px] text-muted-foreground font-mono truncate" title={r.path}>
        {r.path}
      </div>
      {r.assignment ? (
        <div className="text-[10.5px] text-muted-foreground">
          sets: {r.assignment.sets.join(', ') || '—'}
          {r.assignedVia === 'parent' ? ' (via a containing folder)' : ''}
        </div>
      ) : null}
      {r.issues.length ? (
        <ul className="mt-1 list-disc pl-4 text-[11px] text-warning-text">
          {r.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </li>
  )

  return (
    <div className="space-y-4">
      <GlobalCard coverage={coverage} busy={busy !== null} onInstall={() => void act('global', () => runJob('Install global', 'setup.run', { action: 'install', scope: 'global' }))} />

      <Card title="How enforcement works" icon={<Info className="w-3.5 h-3.5" />}>
        <p className="text-[11.5px] text-muted-foreground">
          A folder is <b>enforced</b> when it is assigned rule sets, installed from the current release, and its agent files are present (for a
          worktree: the mirrored links resolve). Claude&apos;s guard hooks run in every folder from the global install; the Codex, Antigravity
          and Gemini guards run only inside installed repos. Worktrees get the agent files through git&apos;s post-checkout hook and the
          SessionStart repair.
        </p>
      </Card>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant={filter === 'all' ? 'secondary' : 'ghost'} onClick={() => setFilter('all')}>
          all {coverage.summary.total}
        </Button>
        {COVERAGE_STATUSES.map((s) => {
          const n = coverage.summary.byStatus?.[s] ?? 0
          return (
            <Button key={s} size="xs" variant={filter === s ? 'secondary' : 'ghost'} disabled={n === 0 && filter !== s} onClick={() => setFilter(filter === s ? 'all' : s)}>
              {STATUS_LABEL[s]} {n}
            </Button>
          )
        })}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            className="w-full h-8 pl-8 pr-3 rounded-xl bg-card border border-border text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search path, set or issue"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant="primary" disabled={busy !== null || notInstalled.length === 0} loading={busy === 'install-all'} onClick={() => void installAll()}>
          Install all not installed ({notInstalled.length})
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={busy !== null || installedMains === 0}
          loading={busy === 'reinstall-all'}
          onClick={() =>
            void act('reinstall-all', () => runJob('Reinstall installed repos', 'setup.run', { action: 'install', scope: 'installed-repos' }))
          }
        >
          Reinstall installed repos ({installedMains})
        </Button>
        <span className="text-[11px] text-muted-foreground">scanned {coverage.scannedAt.slice(0, 16).replace('T', ' ')}</span>
      </div>

      {groups.length === 0 ? (
        <p className="text-xs text-muted-foreground">No folders match.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <ul key={g.mainPath} className="rounded-2xl border border-border divide-y divide-border/60 overflow-hidden">
              {g.main ? (
                renderRow(g.main, false)
              ) : (
                <li className="px-3 py-2 text-[11px] text-muted-foreground font-mono truncate">{g.mainPath}</li>
              )}
              {g.worktrees.map((w) => renderRow(w, true))}
            </ul>
          ))}
        </div>
      )}
    </div>
  )
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? <CheckCircle2 className="w-3.5 h-3.5 text-success-text" /> : <AlertTriangle className="w-3.5 h-3.5 text-warning-text" />}
      {label}
    </li>
  )
}

function GlobalCard({ coverage, busy, onInstall }: { coverage: Coverage; busy: boolean; onInstall: () => void }) {
  const g = coverage.global
  const needsInstall = !g.installed || g.stale
  return (
    <Card
      title="Global install"
      icon={<PackageCheck className="w-3.5 h-3.5" />}
      actions={
        <>
          {g.stale ? <Badge variant="warning">stale</Badge> : null}
          {needsInstall ? (
            <Button size="xs" variant="primary" disabled={busy} onClick={onInstall}>
              Install global
            </Button>
          ) : null}
        </>
      }
    >
      <ul className="grid gap-1.5 text-xs sm:grid-cols-2">
        <Check ok={g.installed} label={g.installed ? 'Global install: installed' : 'Global install: not installed'} />
        <li className="flex items-center gap-2 text-muted-foreground">
          <PackageCheck className="w-3.5 h-3.5" />
          Installed release {g.release !== null ? `#${g.release}` : 'unknown'} · latest {coverage.latestRelease !== null ? `#${coverage.latestRelease}` : 'none'}
        </li>
        <Check ok={g.claudeHooks} label={`Claude hooks ${g.claudeHooks ? 'wired' : 'not wired'}`} />
        <Check ok={g.codexHooks} label={`Codex hooks ${g.codexHooks ? 'wired' : 'not wired'}`} />
        <Check ok={g.hooksDir} label={`Hooks folder ${g.hooksDir ? 'present' : 'missing'}`} />
      </ul>
    </Card>
  )
}
