import React from 'react'
import { FileDiff, FlaskConical, FolderInput, FolderOutput, GitCompare, History, Rocket, Undo2 } from 'lucide-react'
import { DiffViewer } from '@/components/DiffViewer'
import { Badge, Button, LoadingState, cn } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { ArmedIconButton, Card, ConfirmButton, Field, inputClass, selectClass, textareaClass } from './parts'
import { changeLabel, suggestReleaseMessage, type CompareResult, type ReleaseInfo } from './types'

/** Compare two releases: the changed files, and the diff of one picked file. */
function CompareCard({ releases }: { releases: ReleaseInfo[] }) {
  const call = useAgentSetupStore((s) => s.call)
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [result, setResult] = React.useState<CompareResult | null>(null)
  const [file, setFile] = React.useState<string | null>(null)
  const [diff, setDiff] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  // Releases arrive newest first: default to "previous -> latest".
  React.useEffect(() => {
    if (releases.length < 2) return
    setTo((t) => t || String(releases[0].id))
    setFrom((f) => f || String(releases[1].id))
  }, [releases])

  const compare = async () => {
    setBusy(true)
    setFile(null)
    setDiff(null)
    try {
      setResult(await call<CompareResult>('release.compare', { from: Number(from), to: Number(to) }))
    } catch {
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  const open = (path: string) => {
    setFile(path)
    setDiff(null)
    call<CompareResult>('release.compare', { from: Number(from), to: Number(to), path })
      .then((r) => setDiff(r.diff))
      .catch(() => setDiff(''))
  }

  return (
    <Card title="Compare releases" icon={<GitCompare className="w-3.5 h-3.5" />}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">From</span>
        <select className={selectClass} value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Choose…</option>
          {releases.map((r) => (
            <option key={r.id} value={r.id}>{`#${r.id} ${r.message}`.slice(0, 60)}</option>
          ))}
        </select>
        <span className="text-muted-foreground">to</span>
        <select className={selectClass} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose…</option>
          {releases.map((r) => (
            <option key={r.id} value={r.id}>{`#${r.id} ${r.message}`.slice(0, 60)}</option>
          ))}
        </select>
        <Button size="xs" disabled={!from || !to || from === to} loading={busy} onClick={() => void compare()}>
          Compare
        </Button>
      </div>
      {result ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(260px,380px)_1fr]">
          {result.files.length === 0 ? (
            <p className="text-xs text-muted-foreground">No differences between #{result.from} and #{result.to}.</p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden max-h-[360px] overflow-y-auto orca-scroll">
              {result.files.map((f) => {
                const tag = changeLabel(f.status)
                return (
                  <li key={f.path} className={cn('flex items-center gap-2 px-2 py-1.5', file === f.path ? 'bg-primary/8' : 'hover:bg-surface/50')}>
                    <button type="button" className="flex-1 min-w-0 text-left text-xs truncate" title={f.path} onClick={() => open(f.path)}>
                      {f.path}
                    </button>
                    <Badge variant={tag.tone}>{tag.label}</Badge>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="min-w-0">
            {!file ? (
              <p className="text-xs text-muted-foreground">Pick a file to see its diff.</p>
            ) : diff === null ? (
              <LoadingState compact label="Loading diff…" />
            ) : diff ? (
              <DiffViewer diff={diff} filePath={file} />
            ) : (
              <p className="text-xs text-muted-foreground">No textual diff.</p>
            )}
          </div>
        </div>
      ) : null}
    </Card>
  )
}

/**
 * Releases: review the draft's changes against the latest release, publish them as a new release, install it, roll
 * back to an earlier release, and move ai-setup in and out of a folder (export for an agent, import its work back).
 */
export function PublishTab() {
  const status = useAgentSetupStore((s) => s.status)
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const files = React.useMemo(() => status?.store.files ?? [], [status])
  const latest = status?.store.release ?? null
  const [active, setActive] = React.useState<string | null>(null)
  const [diff, setDiff] = React.useState<string | null>(null)
  const [message, setMessage] = React.useState('')
  const [installGlobal, setInstallGlobal] = React.useState(true)
  const [installRepos, setInstallRepos] = React.useState(true)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [problems, setProblems] = React.useState<string[] | null>(null)
  const [releases, setReleases] = React.useState<ReleaseInfo[] | null>(null)
  const [suites, setSuites] = React.useState<string[]>([])
  const [suite, setSuite] = React.useState('')
  const [exportPath, setExportPath] = React.useState('')
  const [importPath, setImportPath] = React.useState('')
  const [folderNote, setFolderNote] = React.useState<string | null>(null)

  React.useEffect(() => {
    setMessage((m) => m || suggestReleaseMessage(files))
  }, [files])

  React.useEffect(() => {
    void call<{ releases: ReleaseInfo[] }>('release.list', { limit: 20 }).then((r) => setReleases(r.releases)).catch(() => undefined)
    void call<{ suites: string[] }>('tests.run').then((r) => setSuites(r.suites)).catch(() => undefined)
  }, [call, latest?.id])

  React.useEffect(() => {
    if (!active) return
    let cancelled = false
    setDiff(null)
    call<{ diff: string }>('release.diff', { path: active })
      .then((r) => !cancelled && setDiff(r.diff))
      .catch(() => !cancelled && setDiff(''))
    return () => {
      cancelled = true
    }
  }, [active, call])

  if (!status) return null

  const act = async (key: string, work: () => Promise<void>) => {
    setBusy(key)
    try {
      await work()
      await refresh({ quiet: true })
    } catch {
      // Banner shows the error.
    } finally {
      setBusy(null)
    }
  }

  const publish = (alsoInstall: boolean) =>
    act('publish', async () => {
      const check = await call<{ problems: string[] }>('validate')
      setProblems(check.problems)
      if (check.problems.length) return
      await call('release.publish', { message })
      setMessage('')
      setActive(null)
      if (alsoInstall && installGlobal) await runJob('Install global', 'setup.run', { action: 'install', scope: 'global' })
      if (alsoInstall && installRepos) await runJob('Install installed repos', 'setup.run', { action: 'install', scope: 'installed-repos' })
    })

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(300px,420px)_1fr]">
        <Card title={`Unpublished changes (${files.length})`} icon={<FileDiff className="w-3.5 h-3.5" />}>
          {files.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nothing to publish: the draft matches {latest ? `release ${latest.id}` : 'the store'}.
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden max-h-[420px] overflow-y-auto orca-scroll">
              {files.map((f) => {
                const tag = changeLabel(f.status)
                return (
                  <li key={f.path} className={cn('flex items-center gap-2 px-2 py-1.5', active === f.path ? 'bg-primary/8' : 'hover:bg-surface/50')}>
                    <button type="button" className="flex-1 min-w-0 text-left text-xs truncate" title={f.path} onClick={() => setActive(f.path)}>
                      {f.path}
                    </button>
                    <Badge variant={tag.tone}>{tag.label}</Badge>
                    <ArmedIconButton
                      label={`Put ${f.path} back to release ${latest?.id ?? '—'}`}
                      confirmLabel="Discard?"
                      onConfirm={() => {
                        void act('discard', async () => {
                          await call('release.discard', { paths: [f.path] })
                          if (active === f.path) setActive(null)
                        })
                      }}
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                    </ArmedIconButton>
                  </li>
                )
              })}
            </ul>
          )}
          <Field label="Release message">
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
            <Button size="xs" disabled={!files.length || !message.trim() || busy !== null} loading={busy === 'publish'} onClick={() => void publish(false)}>
              Publish
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Rocket className="w-3.5 h-3.5" />}
              disabled={!files.length || !message.trim() || busy !== null}
              onClick={() => void publish(true)}
            >
              Publish &amp; install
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
            Publishing saves the draft as a new numbered release in the database (releases are never changed or deleted) and keeps a
            .tar.gz copy on the host. Installs always run from the latest release. Run the test suites below before publishing hook changes.
          </p>
        </Card>

        <Card title={active ?? 'Diff'}>
          {!active ? (
            <p className="text-xs text-muted-foreground">Pick a changed file to see its diff against the latest release.</p>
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
        <Card title="Releases" icon={<History className="w-3.5 h-3.5" />}>
          {releases === null ? (
            <LoadingState compact />
          ) : releases.length === 0 ? (
            <p className="text-xs text-muted-foreground">No release yet: publish the draft.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {releases.map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <code className="text-muted-foreground">#{r.id}</code>
                  <span className="truncate" title={`${r.message} — ${r.author}, ${r.files} files`}>{r.message}</span>
                  {status.store.installedRelease === r.id ? <Badge variant="success">installed</Badge> : null}
                  <span className="ml-auto shrink-0 text-[10.5px] text-muted-foreground">{r.createdAt.slice(0, 16).replace('T', ' ')}</span>
                  {r.id !== latest?.id ? (
                    <ConfirmButton
                      label="Restore"
                      confirmLabel={`Draft = #${r.id}`}
                      size="xs"
                      disabled={busy !== null}
                      onConfirm={() => void act('restore', async () => void (await call('release.restore', { id: r.id })))}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-muted-foreground">
            Restore makes the draft equal to an earlier release; publish it to roll back, then install.
          </p>
        </Card>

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
              Run on the draft
            </Button>
            <Button size="xs" variant="outline" onClick={() => void runJob('Verify --tests', 'setup.run', { action: 'verify', tests: true })}>
              Verify installed release
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Suites run on a throwaway copy of the draft, so they test unpublished changes.</p>
        </Card>
      </div>

      <CompareCard releases={releases ?? []} />

      <Card title="Work on ai-setup in a folder" icon={<FolderOutput className="w-3.5 h-3.5" />}>
        <p className="text-[11px] text-muted-foreground">
          For larger changes (for example by an agent): export the draft to a new folder, change it there, then import the folder back.
          The import replaces the draft; review its changes above before you publish.
        </p>
        <div className="grid gap-2 md:grid-cols-2">
          <div className="flex gap-2">
            <input className={inputClass} value={exportPath} onChange={(e) => setExportPath(e.target.value)} placeholder="/abs/new/folder" />
            <Button
              size="xs"
              variant="outline"
              icon={<FolderOutput className="w-3.5 h-3.5" />}
              disabled={!exportPath.startsWith('/') || busy !== null}
              onClick={() =>
                void act('export', async () => {
                  const r = await call<{ path: string; files: number }>('store.export', { path: exportPath })
                  setFolderNote(`Exported ${r.files} files to ${r.path}.`)
                })
              }
            >
              Export
            </Button>
          </div>
          <div className="flex gap-2">
            <input className={inputClass} value={importPath} onChange={(e) => setImportPath(e.target.value)} placeholder="/abs/folder/to/import" />
            <ConfirmButton
              label="Import"
              confirmLabel="Replace the draft"
              size="xs"
              disabled={!importPath.startsWith('/') || busy !== null}
              onConfirm={() =>
                void act('import', async () => {
                  const r = await call<{ imported: number }>('store.import', { path: importPath })
                  setFolderNote(`Imported ${r.imported} files into the draft.`)
                })
              }
            />
          </div>
        </div>
        {folderNote ? (
          <p className="text-[11.5px] text-success-text flex items-center gap-1.5">
            <FolderInput className="w-3.5 h-3.5" /> {folderNote}
          </p>
        ) : null}
      </Card>
    </div>
  )
}
