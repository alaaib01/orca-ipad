import React from 'react'
import { FlaskConical, GitCommitHorizontal, History, Rocket, Undo2 } from 'lucide-react'
import { DiffViewer } from '@/components/DiffViewer'
import { Badge, Button, IconButton, LoadingState, cn } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, Field, selectClass, textareaClass } from './parts'
import { gitStatusLabel, suggestCommitMessage, type CommitInfo } from './types'

export function PublishTab() {
  const status = useAgentSetupStore((s) => s.status)
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const files = React.useMemo(() => status?.git.files ?? [], [status])
  const [picked, setPicked] = React.useState<Set<string>>(new Set())
  const [active, setActive] = React.useState<string | null>(null)
  const [diff, setDiff] = React.useState<string | null>(null)
  const [message, setMessage] = React.useState('')
  const [installGlobal, setInstallGlobal] = React.useState(true)
  const [installRepos, setInstallRepos] = React.useState(true)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [problems, setProblems] = React.useState<string[] | null>(null)
  const [commits, setCommits] = React.useState<CommitInfo[] | null>(null)
  const [suites, setSuites] = React.useState<string[]>([])
  const [suite, setSuite] = React.useState('')

  React.useEffect(() => {
    setPicked(new Set(files.map((f) => f.path)))
    setMessage((m) => m || suggestCommitMessage(files))
  }, [files])

  React.useEffect(() => {
    void call<{ commits: CommitInfo[] }>('git.log', { limit: 15 }).then((r) => setCommits(r.commits)).catch(() => undefined)
    void call<{ suites: string[] }>('tests.run').then((r) => setSuites(r.suites)).catch(() => undefined)
  }, [call, status?.git.head?.hash])

  React.useEffect(() => {
    if (!active) return
    let cancelled = false
    setDiff(null)
    call<{ diff: string }>('git.diff', { path: active })
      .then((r) => !cancelled && setDiff(r.diff))
      .catch(() => !cancelled && setDiff(''))
    return () => {
      cancelled = true
    }
  }, [active, call])

  if (!status) return null
  const chosen = files.filter((f) => picked.has(f.path)).map((f) => f.path)

  const publish = async (alsoInstall: boolean) => {
    setBusy('commit')
    try {
      const check = await call<{ problems: string[] }>('validate')
      setProblems(check.problems)
      if (check.problems.length && !window.confirm(`Validation found ${check.problems.length} problem(s). Commit anyway?`)) return
      await call('git.commit', { message, paths: chosen })
      setMessage('')
      if (alsoInstall && installGlobal) await runJob('Install global', 'setup.run', { action: 'install', scope: 'global' })
      if (alsoInstall && installRepos) await runJob('Install installed repos', 'setup.run', { action: 'install', scope: 'installed-repos' })
      await refresh({ quiet: true })
      setActive(null)
    } catch {
      // Banner shows the error.
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(300px,420px)_1fr]">
        <Card
          title={`Changes (${files.length})`}
          icon={<GitCommitHorizontal className="w-3.5 h-3.5" />}
          actions={
            files.length ? (
              <Button size="xs" variant="ghost" onClick={() => setPicked(picked.size === files.length ? new Set() : new Set(files.map((f) => f.path)))}>
                {picked.size === files.length ? 'None' : 'All'}
              </Button>
            ) : null
          }
        >
          {files.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nothing to publish: the checkout matches its last commit.</p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden max-h-[420px] overflow-y-auto orca-scroll">
              {files.map((f) => {
                const tag = gitStatusLabel(f.status)
                return (
                  <li key={f.path} className={cn('flex items-center gap-2 px-2 py-1.5', active === f.path ? 'bg-primary/8' : 'hover:bg-surface/50')}>
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={picked.has(f.path)}
                      aria-label={`Include ${f.path}`}
                      onChange={(e) => {
                        const next = new Set(picked)
                        if (e.target.checked) next.add(f.path)
                        else next.delete(f.path)
                        setPicked(next)
                      }}
                    />
                    <button type="button" className="flex-1 min-w-0 text-left text-xs truncate" title={f.path} onClick={() => setActive(f.path)}>
                      {f.path}
                    </button>
                    <Badge variant={tag.tone}>{tag.label}</Badge>
                    <IconButton
                      label={`Discard ${f.path}`}
                      size="xs"
                      onClick={() => {
                        if (window.confirm(`Discard your changes to ${f.path}?`)) {
                          void call('git.discard', { paths: [f.path] }).then(() => refresh({ quiet: true })).catch(() => undefined)
                        }
                      }}
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                    </IconButton>
                  </li>
                )
              })}
            </ul>
          )}
          <Field label="Commit message (Conventional Commits)">
            <textarea className={textareaClass} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-primary" checked={installGlobal} onChange={(e) => setInstallGlobal(e.target.checked)} />
              then install global
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-primary" checked={installRepos} onChange={(e) => setInstallRepos(e.target.checked)} />
              then reinstall installed repos
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" disabled={!chosen.length || !message.trim() || busy !== null} loading={busy === 'commit'} onClick={() => void publish(false)}>
              Commit
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Rocket className="w-3.5 h-3.5" />}
              disabled={!chosen.length || !message.trim() || busy !== null}
              onClick={() => void publish(true)}
            >
              Commit &amp; publish
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void call<{ problems: string[] }>('validate').then((r) => setProblems(r.problems)).catch(() => undefined)}
            >
              Validate
            </Button>
          </div>
          {problems ? (
            problems.length ? (
              <ul className="list-disc pl-5 text-[11.5px] text-warning-text">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            ) : (
              <p className="text-[11.5px] text-success-text">Validation passed.</p>
            )
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            Publishing commits in <code>{status.root}</code> ({status.git.branch}) with your Git identity, then runs ai-setup&apos;s installer so
            agent homes and repos get the new rules. Nothing is pushed.
          </p>
        </Card>

        <Card title={active ?? 'Diff'}>
          {!active ? (
            <p className="text-xs text-muted-foreground">Pick a changed file to see its diff.</p>
          ) : diff === null ? (
            <LoadingState compact label="Loading diff…" />
          ) : diff ? (
            <DiffViewer diff={diff} filePath={active} />
          ) : (
            <p className="text-xs text-muted-foreground">No textual diff.</p>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="ai-setup test suites" icon={<FlaskConical className="w-3.5 h-3.5" />}>
          <div className="flex flex-wrap gap-2">
            <select className={selectClass} value={suite} onChange={(e) => setSuite(e.target.value)}>
              <option value="">Choose a suite…</option>
              {suites.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <Button size="xs" disabled={!suite} onClick={() => void runJob(suite, 'tests.run', { suite })}>
              Run
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('Verify --tests', 'setup.run', { action: 'verify', tests: true })}>
              Verify with tests
            </Button>
          </div>
        </Card>
        <Card title="Recent commits" icon={<History className="w-3.5 h-3.5" />}>
          {commits === null ? (
            <LoadingState compact />
          ) : (
            <ul className="space-y-1 text-xs">
              {commits.map((c) => (
                <li key={c.hash} className="flex gap-2">
                  <code className="text-muted-foreground">{c.hash}</code>
                  <span className="truncate">{c.subject}</span>
                  <span className="ml-auto shrink-0 text-[10.5px] text-muted-foreground">{c.date.slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
