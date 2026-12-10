import React from 'react'
import { FolderGit2, Plus } from 'lucide-react'
import { Badge, Button, cn } from '@/components/ui'
import { useWorkspaceStore } from '@/state'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, ConfirmButton, Field, inputClass, textareaClass } from './parts'
import { expandSets, relativeTime, removeAssignment, upsertAssignment, type AssignmentInfo } from './types'

interface RepoRow {
  path: string
  name: string
  assignment: AssignmentInfo | null
  inOrca: boolean
}

export function ReposTab() {
  const overview = useAgentSetupStore((s) => s.overview)
  const repos = useWorkspaceStore((s) => s.repos)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [filter, setFilter] = React.useState<'all' | 'assigned' | 'unassigned'>('all')
  const [customPath, setCustomPath] = React.useState('')
  if (!overview) return null
  const rows = new Map<string, RepoRow>()
  for (const a of overview.assignments) {
    rows.set(a.path, { path: a.path, name: a.project ?? a.path.split('/').pop() ?? a.path, assignment: a, inOrca: false })
  }
  for (const r of repos) {
    if (r.kind === 'folder' || !r.path) continue
    const row = rows.get(r.path)
    if (row) row.inOrca = true
    else rows.set(r.path, { path: r.path, name: r.displayName || r.name, assignment: null, inOrca: true })
  }
  const list = [...rows.values()]
    .filter((r) => filter === 'all' || (filter === 'assigned') === Boolean(r.assignment))
    .sort((a, b) => Number(Boolean(b.assignment)) - Number(Boolean(a.assignment)) || a.name.localeCompare(b.name))
  const current: RepoRow | null = selected
    ? rows.get(selected) ?? { path: selected, name: selected.split('/').pop() ?? selected, assignment: null, inOrca: false }
    : list[0] ?? null

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className="space-y-2">
        <div className="flex gap-1">
          {(['all', 'assigned', 'unassigned'] as const).map((f) => (
            <Button key={f} size="xs" variant={filter === f ? 'secondary' : 'ghost'} onClick={() => setFilter(f)}>
              {f}
            </Button>
          ))}
        </div>
        <ul className="space-y-1">
          {list.map((r) => (
            <li key={r.path}>
              <button
                type="button"
                onClick={() => setSelected(r.path)}
                className={cn(
                  'w-full text-left rounded-xl border px-3 py-2',
                  current?.path === r.path ? 'border-primary/50 bg-primary/8' : 'border-border hover:bg-surface'
                )}
              >
                <div className="flex items-center gap-1.5">
                  <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-medium truncate">{r.name}</span>
                  {r.assignment ? (
                    r.assignment.installed ? <Badge variant="success">installed</Badge> : <Badge variant="warning">not installed</Badge>
                  ) : (
                    <Badge variant="outline">unassigned</Badge>
                  )}
                </div>
                <div className="text-[10.5px] text-muted-foreground truncate">{r.path}</div>
                {r.assignment ? <div className="text-[10.5px] text-muted-foreground truncate">{r.assignment.sets.join(', ')}</div> : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-1.5">
          <input className={`${inputClass} h-8`} value={customPath} onChange={(e) => setCustomPath(e.target.value)} placeholder="/abs/path/to/repo" />
          <Button
            size="xs"
            icon={<Plus className="w-3.5 h-3.5" />}
            disabled={!customPath.startsWith('/')}
            onClick={() => {
              const path = customPath.replace(/\/+$/, '')
              setSelected(path)
              setCustomPath('')
            }}
          >
            Add
          </Button>
        </div>
      </div>
      <div className="min-w-0">
        {current ? (
          <RepoDetail key={current.path} row={current} />
        ) : (
          <p className="text-xs text-muted-foreground">Add a Nexora project or type a repo path.</p>
        )}
      </div>
    </div>
  )
}

function RepoDetail({ row }: { row: RepoRow }) {
  const overview = useAgentSetupStore((s) => s.overview)!
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const runJob = useAgentSetupStore((s) => s.runJob)
  const a = row.assignment
  const [sets, setSets] = React.useState<string[]>(a?.sets ?? ['agent-core'])
  const [card, setCard] = React.useState(a?.card ?? '')
  const [workspace, setWorkspace] = React.useState(a?.workspace ?? row.name)
  const [project, setProject] = React.useState(a?.project ?? row.name)
  const [saving, setSaving] = React.useState(false)
  const dirty =
    !a || sets.join() !== a.sets.join() || card !== (a.card ?? '') || workspace !== (a.workspace ?? '') || project !== (a.project ?? '')
  const repoSets = overview.sets.filter((s) => !s.global)
  const effective = expandSets(overview.config, sets)

  const save = async (): Promise<boolean> => {
    setSaving(true)
    try {
      const config = upsertAssignment(overview.config, { workspace, project, path: row.path, sets, card })
      await call('config.save', { config, expectedSha: overview.configSha })
      await refresh({ quiet: true })
      return true
    } catch {
      return false
    } finally {
      setSaving(false)
    }
  }

  const install = async () => {
    if (dirty && !(await save())) return
    await runJob(`Install ${row.name}`, 'setup.run', { action: 'install', scope: 'repo', repo: row.path })
    await refresh({ quiet: true })
  }

  return (
    <div className="space-y-4">
      <Card
        title={row.name}
        icon={<FolderGit2 className="w-3.5 h-3.5" />}
        actions={
          a ? (
            <ConfirmButton
              label="Remove assignment"
              confirmLabel="Remove from rule-sets.json"
              onConfirm={() =>
                void call('config.save', { config: removeAssignment(overview.config, row.path), expectedSha: overview.configSha })
                  .then(() => refresh({ quiet: true }))
                  .catch(() => undefined)
              }
            />
          ) : null
        }
      >
        <div className="text-[11px] text-muted-foreground space-y-0.5">
          <div className="font-mono">{row.path}</div>
          <div>
            {row.inOrca ? 'Nexora project' : 'Not a Nexora project on this host'} ·{' '}
            {a ? (a.exists ? 'folder exists' : 'folder missing on host') : 'not assigned yet'} ·{' '}
            {a?.installed ? `installed ${relativeTime(a.installedAt)} (${a.entries} files)` : 'not installed'}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Workspace" hint="Groups repos that share one workspace (e.g. a multi-repo root)">
            <input className={inputClass} value={workspace} onChange={(e) => setWorkspace(e.target.value)} />
          </Field>
          <Field label="Project">
            <input className={inputClass} value={project} onChange={(e) => setProject(e.target.value)} />
          </Field>
        </div>
        <Field label="Rule sets" hint={`Effective with extends: ${effective.join(' → ') || '—'}`}>
          <div className="flex flex-wrap gap-1.5">
            {repoSets.map((s) => {
              const on = sets.includes(s.name)
              return (
                <button
                  type="button"
                  key={s.name}
                  title={s.description}
                  onClick={() => setSets(on ? sets.filter((x) => x !== s.name) : [...sets, s.name])}
                  className={cn(
                    'rounded-lg border px-2 py-1 text-[11.5px]',
                    on ? 'border-primary/60 bg-primary/12 text-foreground' : 'border-border text-muted-foreground hover:bg-surface'
                  )}
                >
                  {on ? '✓ ' : ''}
                  {s.name}
                </button>
              )
            })}
          </div>
        </Field>
        <Field label="Session start card" hint="Shown to every agent session in this repo (checks, gates, do-nots)">
          <textarea className={textareaClass} rows={3} value={card} onChange={(e) => setCard(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="primary" disabled={!dirty || sets.length === 0} loading={saving} onClick={() => void save()}>
            {a ? 'Save assignment' : 'Assign'}
          </Button>
          <Button size="xs" disabled={sets.length === 0} onClick={() => void install()}>
            {dirty ? 'Save & install' : 'Install'}
          </Button>
          <Button size="xs" variant="outline" disabled={!a} onClick={() => void runJob(`Check ${row.name}`, 'setup.run', { action: 'check', scope: 'repo', repo: row.path })}>
            Check (dry run)
          </Button>
          <ConfirmButton
            label="Uninstall"
            confirmLabel="Restore backed-up files"
            disabled={!a?.installed}
            onConfirm={() =>
              void runJob(`Uninstall ${row.name}`, 'setup.run', { action: 'uninstall', scope: 'repo', repo: row.path }).then(() =>
                refresh({ quiet: true })
              )
            }
          />
        </div>
        <p className="text-[11px] text-muted-foreground">
          Install writes AGENTS.md, CLAUDE.md, rules, skills and hook wiring into the repo (backed up, excluded from Git) and records a manifest;
          uninstall restores the backed-up files.
        </p>
      </Card>
    </div>
  )
}
