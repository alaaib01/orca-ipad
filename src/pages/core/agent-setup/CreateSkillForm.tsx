import React from 'react'
import { Button } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Field, inputClass, selectClass } from './parts'
import { SKILL_MODES, skillDescriptionProblems, type SkillMode } from './types'

/** New skill: folder + SKILL.md with valid frontmatter + skill-catalog.json entry, then opens it in the editor. */
export function CreateSkillForm({
  sets,
  defaultSet,
  onCreated,
  onCancel
}: {
  sets: string[]
  defaultSet?: string
  onCreated: (skillFile: string) => void
  onCancel: () => void
}) {
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const [set, setSet] = React.useState(defaultSet ?? sets[0] ?? '')
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('Use when ')
  const [mode, setMode] = React.useState<SkillMode>('name-only')
  const [busy, setBusy] = React.useState(false)
  const problems = name ? skillDescriptionProblems(name, description) : []

  const submit = async () => {
    setBusy(true)
    try {
      const res = await call<{ skillFile: string }>('skill.create', { set, name, description: description.trim(), defaultMode: mode })
      await refresh({ quiet: true })
      onCreated(res.skillFile)
    } catch {
      // The page banner shows the helper's message.
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface/50 p-3">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Rule set">
          <select className={`${selectClass} w-full`} value={set} onChange={(e) => setSet(e.target.value)}>
            {sets.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Skill name" hint="lowercase-with-dashes, unique across all rule sets">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="my-skill" />
        </Field>
        <Field label="Default mode" hint="auto: matched by description · name-only: listed · explicit-only: on request">
          <select className={`${selectClass} w-full`} value={mode} onChange={(e) => setMode(e.target.value as SkillMode)}>
            {SKILL_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label={`Description (${description.trim().length}/100)`}
        hint={problems.length ? <span className="text-warning-text">{problems.join(' · ')}</span> : "A one-line trigger: 'Use when X: do Y'"}
      >
        <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="flex gap-2 justify-end">
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="xs" disabled={!name || !set || problems.length > 0 || busy} loading={busy} onClick={() => void submit()}>
          Create skill
        </Button>
      </div>
    </div>
  )
}
