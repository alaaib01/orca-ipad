import React from 'react'
import { FilePlus2, FolderPlus, Layers, Plus, Sparkles } from 'lucide-react'
import { Badge, Button, EmptyState, cn } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, ConfirmButton, Field, FileList, Toggle, inputClass, selectClass, textareaClass } from './parts'
import { CreateSkillForm } from './CreateSkillForm'
import { NAME_PATTERN, updateRuleSet, type RuleSetInfo } from './types'

export function RuleSetsTab({ onOpen }: { onOpen: (path: string) => void }) {
  const overview = useAgentSetupStore((s) => s.overview)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [creating, setCreating] = React.useState(false)
  if (!overview) return null
  const current = overview.sets.find((s) => s.name === selected) ?? overview.sets[0]

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <div className="space-y-2">
        <Button size="xs" variant="primary" icon={<FolderPlus className="w-3.5 h-3.5" />} onClick={() => setCreating(true)}>
          New rule set
        </Button>
        <ul className="space-y-1">
          {overview.sets.map((s) => (
            <li key={s.name}>
              <button
                type="button"
                onClick={() => {
                  setSelected(s.name)
                  setCreating(false)
                }}
                className={cn(
                  'w-full text-left rounded-xl border px-3 py-2 transition-colors',
                  s.name === current?.name && !creating ? 'border-primary/50 bg-primary/8' : 'border-border hover:bg-surface'
                )}
              >
                <div className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-medium text-foreground">{s.name}</span>
                  {s.global ? <Badge variant="ai">global</Badge> : null}
                  {!s.exists ? <Badge variant="danger">missing</Badge> : null}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground truncate">{s.description || 'No description'}</div>
                <div className="mt-1 flex gap-2 text-[10.5px] text-muted-foreground">
                  <span>{s.files.length} files</span>
                  <span>{s.skills.length} skills</span>
                  <span>{s.assignedTo.length} repos</span>
                  {s.extends ? <span>↳ {s.extends}</span> : null}
                </div>
              </button>
            </li>
          ))}
        </ul>
        {overview.orphanFolders.length ? (
          <p className="text-[11px] text-warning-text">
            Undeclared folders in rule-sets/: {overview.orphanFolders.join(', ')}
          </p>
        ) : null}
      </div>
      <div className="min-w-0">
        {creating ? (
          <CreateRuleSet onDone={(name) => { setCreating(false); if (name) setSelected(name) }} />
        ) : current ? (
          <RuleSetDetail key={current.name} set={current} onOpen={onOpen} />
        ) : (
          <EmptyState title="No rule sets" description="Create the first rule set." />
        )}
      </div>
    </div>
  )
}

function CreateRuleSet({ onDone }: { onDone: (name: string | null) => void }) {
  const overview = useAgentSetupStore((s) => s.overview)!
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [parent, setParent] = React.useState('agent-core')
  const [busy, setBusy] = React.useState(false)
  const valid = NAME_PATTERN.test(name) && !overview.sets.some((s) => s.name === name)
  return (
    <Card title="New rule set" icon={<FolderPlus className="w-3.5 h-3.5" />}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" hint="lowercase-with-dashes; becomes rule-sets/<name>/">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="team-backend" />
        </Field>
        <Field label="Extends" hint="Repos assigned this set also get the parent's files">
          <select className={`${selectClass} w-full`} value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">(none)</option>
            {overview.sets.filter((s) => !s.global).map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Description">
        <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What repos get from this set" />
      </Field>
      <p className="text-[11px] text-muted-foreground">
        Creates the folder with a starter <code>.ai/rules/{(name || 'name').toUpperCase()}-RULES.md</code> and declares the set in
        <code> rule-sets.json</code>.
      </p>
      <div className="flex justify-end gap-2">
        <Button size="xs" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
        <Button
          size="xs"
          variant="primary"
          disabled={!valid || busy}
          loading={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await call('ruleSet.create', { name, description, ...(parent ? { extends: parent } : {}) })
              await refresh({ quiet: true })
              onDone(name)
            } catch {
              setBusy(false)
            }
          }}
        >
          Create
        </Button>
      </div>
    </Card>
  )
}

function RuleSetDetail({ set, onOpen }: { set: RuleSetInfo; onOpen: (path: string) => void }) {
  const overview = useAgentSetupStore((s) => s.overview)!
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const [description, setDescription] = React.useState(set.description ?? '')
  const [parent, setParent] = React.useState(set.extends ?? '')
  const [isGlobal, setIsGlobal] = React.useState(Boolean(set.global))
  const [saving, setSaving] = React.useState(false)
  const [docName, setDocName] = React.useState('')
  const [docLocation, setDocLocation] = React.useState<'rules' | 'root'>('rules')
  const [newSkill, setNewSkill] = React.useState(false)
  const dirty = description !== (set.description ?? '') || parent !== (set.extends ?? '') || isGlobal !== Boolean(set.global)
  const protectedSet = set.name === 'agent-core' || set.name === 'global'
  const deletable = !protectedSet && set.assignedTo.length === 0 && set.extendedBy.length === 0

  const save = async () => {
    setSaving(true)
    try {
      const config = updateRuleSet(overview.config, set.name, {
        description: description.trim() || undefined,
        extends: parent || undefined,
        global: isGlobal || undefined
      })
      await call('config.save', { config, expectedSha: overview.configSha })
      await refresh({ quiet: true })
    } catch {
      // Banner shows the error.
    } finally {
      setSaving(false)
    }
  }

  const createDoc = async () => {
    const name = docName.toLowerCase().endsWith('.md') ? docName : `${docName}.md`
    try {
      const res = await call<{ path: string }>('doc.create', { set: set.name, name, location: docLocation })
      setDocName('')
      await refresh({ quiet: true })
      onOpen(res.path)
    } catch {
      // Banner shows the error.
    }
  }

  return (
    <div className="space-y-4">
      <Card
        title={set.name}
        icon={<Layers className="w-3.5 h-3.5" />}
        actions={
          <>
            {dirty ? (
              <Button size="xs" variant="primary" loading={saving} onClick={() => void save()}>
                Save
              </Button>
            ) : null}
            <ConfirmButton
              label="Delete set"
              confirmLabel="Delete folder and entry"
              disabled={!deletable}
              onConfirm={() => void call('ruleSet.delete', { name: set.name }).then(() => refresh({ quiet: true })).catch(() => undefined)}
            />
          </>
        }
      >
        <Field label="Description">
          <textarea className={textareaClass} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Extends">
            <select className={selectClass} value={parent} onChange={(e) => setParent(e.target.value)} disabled={set.name === 'agent-core'}>
              <option value="">(none)</option>
              {overview.sets
                .filter((s) => s.name !== set.name && !s.global)
                .map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <div className="flex items-center gap-2 pb-2">
            <Toggle checked={isGlobal} onChange={setIsGlobal} label="Installed into every agent home" disabled={protectedSet} />
            <span className="text-xs text-muted-foreground">Global (agent homes, not repos)</span>
          </div>
        </div>
        <div className="text-[11px] text-muted-foreground space-y-0.5">
          <div>Folder: <code>{set.folder}</code></div>
          <div>Assigned to: {set.assignedTo.length ? set.assignedTo.join(', ') : 'no repo'}</div>
          {set.extendedBy.length ? <div>Extended by: {set.extendedBy.join(', ')}</div> : null}
          {!deletable && !protectedSet ? <div>Unassign it from every repo (and from sets that extend it) to delete it.</div> : null}
        </div>
      </Card>

      <Card
        title="Files"
        icon={<FilePlus2 className="w-3.5 h-3.5" />}
        actions={
          <div className="flex items-center gap-1.5">
            <input className={`${inputClass} h-7 w-44`} value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="NEW-RULES.md" />
            <select className={`${selectClass} h-7`} value={docLocation} onChange={(e) => setDocLocation(e.target.value as 'rules' | 'root')}>
              <option value="rules">.ai/rules/</option>
              <option value="root">set root</option>
            </select>
            <Button size="xs" disabled={!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(docName)} onClick={() => void createDoc()}>
              Add doc
            </Button>
          </div>
        }
      >
        <FileList
          files={set.files}
          stripPrefix={`${set.folder}/`}
          onOpen={onOpen}
          onDelete={(path) => {
            if (window.confirm(`Delete ${path}?`)) {
              void call('file.delete', { path }).then(() => refresh({ quiet: true })).catch(() => undefined)
            }
          }}
        />
      </Card>

      <Card
        title={`Skills (${set.skills.length})`}
        icon={<Sparkles className="w-3.5 h-3.5" />}
        actions={
          <Button size="xs" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setNewSkill(true)}>
            New skill
          </Button>
        }
      >
        {newSkill ? (
          <CreateSkillForm
            sets={overview.sets.map((s) => s.name)}
            defaultSet={set.name}
            onCancel={() => setNewSkill(false)}
            onCreated={(file) => {
              setNewSkill(false)
              onOpen(file)
            }}
          />
        ) : null}
        {set.skills.length === 0 ? (
          <p className="text-xs text-muted-foreground">No skills in this set.</p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {set.skills.map((sk) => (
              <li key={sk.name}>
                <button
                  type="button"
                  onClick={() => onOpen(sk.skillFile)}
                  className="w-full text-left rounded-xl border border-border px-3 py-2 hover:bg-surface"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium">{sk.name}</span>
                    {sk.defaultMode ? <Badge variant="outline">{sk.defaultMode}</Badge> : null}
                    {sk.problems.length ? <Badge variant="warning">{sk.problems.length} issue</Badge> : null}
                  </div>
                  <div className="text-[11px] text-muted-foreground line-clamp-2">{sk.description}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
