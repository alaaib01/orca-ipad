import React from 'react'
import { ExternalLink, Plus, Search, Star, Tags, Trash2, X } from 'lucide-react'
import { Badge, Button, IconButton, cn } from '@/components/ui'
import { useUiStore } from '@/state'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, ConfirmButton, inputClass, selectClass } from './parts'
import { CreateSkillForm } from './CreateSkillForm'
import { NAME_PATTERN, SKILL_MODES, type SkillCatalog, type SkillInfo, type SkillMode } from './types'

export function SkillsTab({ onOpen }: { onOpen: (path: string) => void }) {
  const overview = useAgentSetupStore((s) => s.overview)
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const setActiveView = useUiStore((s) => s.setActiveView)
  const [query, setQuery] = React.useState('')
  const [setFilter, setSetFilter] = React.useState('')
  const [modeFilter, setModeFilter] = React.useState('')
  const [onlyProblems, setOnlyProblems] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [busy, setBusy] = React.useState<string | null>(null)
  if (!overview) return null
  const catalog = overview.catalog
  const core = new Set(catalog.globalCore ?? [])
  const all: SkillInfo[] = overview.sets.flatMap((s) => s.skills)
  const q = query.trim().toLowerCase()
  const visible = all.filter(
    (s) =>
      (!q || s.name.includes(q) || s.description.toLowerCase().includes(q)) &&
      (!setFilter || s.set === setFilter) &&
      (!modeFilter || (s.defaultMode ?? '') === modeFilter) &&
      (!onlyProblems || s.problems.length > 0)
  )
  const groupsOf = (name: string) =>
    Object.entries(catalog.groups ?? {})
      .filter(([, g]) => g.skills?.includes(name))
      .map(([k]) => k)

  const saveCatalog = async (next: SkillCatalog, key: string) => {
    setBusy(key)
    try {
      await call('catalog.save', { catalog: next, expectedSha: overview.catalogSha })
      await refresh({ quiet: true })
    } catch {
      // Banner shows the error.
    } finally {
      setBusy(null)
    }
  }

  const setMode = (skill: SkillInfo, mode: SkillMode) =>
    saveCatalog(
      { ...catalog, skills: { ...catalog.skills, [skill.name]: { ...(catalog.skills[skill.name] ?? { origin: skill.set }), defaultMode: mode } } },
      skill.name
    )

  const toggleCore = (skill: SkillInfo) => {
    const list = catalog.globalCore ?? []
    const next = core.has(skill.name) ? list.filter((n) => n !== skill.name) : [...list, skill.name]
    return saveCatalog({ ...catalog, globalCore: next }, skill.name)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input className={`${inputClass} pl-8`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${all.length} skills`} />
        </div>
        <select className={selectClass} value={setFilter} onChange={(e) => setSetFilter(e.target.value)}>
          <option value="">All rule sets</option>
          {overview.sets.filter((s) => s.skills.length).map((s) => (
            <option key={s.name} value={s.name}>
              {s.name} ({s.skills.length})
            </option>
          ))}
        </select>
        <select className={selectClass} value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
          <option value="">All modes</option>
          {SKILL_MODES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" className="accent-primary" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
          With issues
        </label>
        <Button size="xs" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setCreating(true)}>
          New skill
        </Button>
        <Button size="xs" variant="outline" icon={<ExternalLink className="w-3.5 h-3.5" />} onClick={() => setActiveView('fork:skills-context')}>
          Per-project selection
        </Button>
      </div>
      {creating ? (
        <CreateSkillForm
          sets={overview.sets.map((s) => s.name)}
          onCancel={() => setCreating(false)}
          onCreated={(file) => {
            setCreating(false)
            onOpen(file)
          }}
        />
      ) : null}

      <div className="rounded-2xl border border-border overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-surface/70 text-muted-foreground">
            <tr className="text-left">
              <th className="px-3 py-2 font-medium">Skill</th>
              <th className="px-3 py-2 font-medium">Rule set</th>
              <th className="px-3 py-2 font-medium">Default mode</th>
              <th className="px-3 py-2 font-medium" title="Global core skills stay loaded in every project">Core</th>
              <th className="px-3 py-2 font-medium hidden xl:table-cell">Groups</th>
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {visible.map((sk) => (
              <tr key={sk.name} className="align-top hover:bg-surface/40">
                <td className="px-3 py-2 max-w-[420px]">
                  <button type="button" className="font-medium text-foreground hover:underline" onClick={() => onOpen(sk.skillFile)}>
                    {sk.name}
                  </button>
                  <div className="text-[11px] text-muted-foreground">{sk.description || '—'}</div>
                  {sk.problems.length ? <div className="text-[11px] text-warning-text">{sk.problems.join(' · ')}</div> : null}
                </td>
                <td className="px-3 py-2">
                  <select
                    className={`${selectClass} h-7`}
                    value={sk.set}
                    disabled={busy !== null}
                    onChange={(e) => {
                      const to = e.target.value
                      setBusy(sk.name)
                      void call('skill.move', { name: sk.name, from: sk.set, to })
                        .then(() => refresh({ quiet: true }))
                        .catch(() => undefined)
                        .finally(() => setBusy(null))
                    }}
                  >
                    {overview.sets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <select
                    className={cn(`${selectClass} h-7`, !sk.defaultMode && 'border-warning')}
                    value={sk.defaultMode ?? ''}
                    disabled={busy !== null}
                    onChange={(e) => void setMode(sk, e.target.value as SkillMode)}
                  >
                    {!sk.defaultMode ? <option value="">(not in catalog)</option> : null}
                    {SKILL_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <IconButton label={core.has(sk.name) ? 'Remove from global core' : 'Add to global core'} size="xs" onClick={() => void toggleCore(sk)}>
                    <Star className={cn('w-3.5 h-3.5', core.has(sk.name) ? 'fill-current text-warning-text' : 'text-muted-foreground')} />
                  </IconButton>
                </td>
                <td className="px-3 py-2 hidden xl:table-cell">
                  <div className="flex flex-wrap gap-1">
                    {groupsOf(sk.name).map((g) => (
                      <Badge key={g} variant="outline">
                        {g}
                      </Badge>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  <Button size="xs" variant="ghost" onClick={() => onOpen(sk.skillFile)}>
                    Edit
                  </Button>
                  <ConfirmButton
                    label={<Trash2 className="w-3.5 h-3.5" />}
                    confirmLabel="Delete skill"
                    onConfirm={() =>
                      void call('skill.delete', { name: sk.name, set: sk.set }).then(() => refresh({ quiet: true })).catch(() => undefined)
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {visible.length === 0 ? <p className="p-4 text-xs text-muted-foreground">No skill matches.</p> : null}
      </div>

      <GroupsEditor all={all} onSave={saveCatalog} busy={busy !== null} />
    </div>
  )
}

function GroupsEditor({
  all,
  onSave,
  busy
}: {
  all: SkillInfo[]
  onSave: (next: SkillCatalog, key: string) => Promise<void>
  busy: boolean
}) {
  const overview = useAgentSetupStore((s) => s.overview)!
  const catalog = overview.catalog
  const groups = catalog.groups ?? {}
  const [newName, setNewName] = React.useState('')
  const [newDescription, setNewDescription] = React.useState('')
  const withGroup = (name: string, group: { description?: string; skills?: string[] } | null) => {
    const next = { ...groups }
    if (group) next[name] = group
    else delete next[name]
    return onSave({ ...catalog, groups: next }, `group:${name}`)
  }
  return (
    <Card title="Skill groups" icon={<Tags className="w-3.5 h-3.5" />}>
      <p className="text-[11px] text-muted-foreground">
        Groups bundle skills for per-project selection (Skills &amp; Context). Changes are saved to rule-sets/skill-catalog.json.
      </p>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {Object.entries(groups).map(([name, group]) => (
          <div key={name} className="rounded-xl border border-border p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium flex-1">{name}</span>
              <IconButton label={`Delete group ${name}`} size="xs" disabled={busy} onClick={() => void withGroup(name, null)}>
                <Trash2 className="w-3.5 h-3.5" />
              </IconButton>
            </div>
            <div className="text-[11px] text-muted-foreground">{group.description}</div>
            <div className="flex flex-wrap gap-1">
              {(group.skills ?? []).map((sk) => (
                <span key={sk} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px]">
                  {sk}
                  <button
                    type="button"
                    aria-label={`Remove ${sk} from ${name}`}
                    disabled={busy}
                    onClick={() => void withGroup(name, { ...group, skills: (group.skills ?? []).filter((s) => s !== sk) })}
                  >
                    <X className="w-3 h-3 text-muted-foreground" />
                  </button>
                </span>
              ))}
            </div>
            <select
              className={`${selectClass} h-7 w-full`}
              value=""
              disabled={busy}
              onChange={(e) => e.target.value && void withGroup(name, { ...group, skills: [...(group.skills ?? []), e.target.value] })}
            >
              <option value="">Add a skill…</option>
              {all
                .filter((s) => !(group.skills ?? []).includes(s.name))
                .map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
            </select>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputClass} h-7 w-48`} value={newName} onChange={(e) => setNewName(e.target.value.toLowerCase())} placeholder="new-group" />
        <input className={`${inputClass} h-7 flex-1 min-w-[200px]`} value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Description" />
        <Button
          size="xs"
          disabled={busy || !NAME_PATTERN.test(newName) || newName in groups}
          onClick={() => {
            void withGroup(newName, { description: newDescription.trim(), skills: [] })
            setNewName('')
            setNewDescription('')
          }}
        >
          Add group
        </Button>
      </div>
    </Card>
  )
}
