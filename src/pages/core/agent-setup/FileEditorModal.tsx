import React from 'react'
import { AlertTriangle, Eye, Pencil } from 'lucide-react'
import { filesApi } from '@/rpc'
import { CodeViewer } from '@/components/CodeViewer'
import { MarkdownView } from '@/components/MarkdownView'
import { Badge, Button, ErrorBanner, LoadingState, Modal, SegmentedControl } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { skillDescriptionProblems } from './types'

function contentOf(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && typeof (raw as { content?: unknown }).content === 'string') {
    return (raw as { content: string }).content
  }
  return ''
}

function frontmatterValue(text: string, key: string): string | null {
  if (!text.startsWith('---\n')) return null
  const end = text.indexOf('\n---', 4)
  if (end < 0) return null
  const match = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(text.slice(4, end))
  if (!match) return null
  const value = match[1].trim()
  return /^(["']).*\1$/.test(value) ? value.slice(1, -1).replace(/\\"/g, '"') : value
}

/** Opens one ai-setup draft file for reading and editing (saves through the backend's `file.write` into the database). */
export function FileEditorModal({ path, onClose }: { path: string | null; onClose: () => void }) {
  const target = useAgentSetupStore((s) => s.target)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const [original, setOriginal] = React.useState<string | null>(null)
  const [current, setCurrent] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [conflict, setConflict] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [savedAt, setSavedAt] = React.useState<number | null>(null)
  const isMarkdown = Boolean(path?.toLowerCase().endsWith('.md'))
  const [mode, setMode] = React.useState<'edit' | 'preview'>('edit')

  React.useEffect(() => {
    if (!path || !target) return
    let cancelled = false
    setOriginal(null)
    setError(null)
    setConflict(null)
    setSavedAt(null)
    setMode('edit')
    filesApi
      .read(target.selector, path)
      .then((raw) => {
        if (cancelled) return
        const text = contentOf(raw)
        setOriginal(text)
        setCurrent(text)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [path, target])

  const save = React.useCallback(
    async (next: string, force = false) => {
      if (!path || !target || original === null) return
      setSaving(true)
      setError(null)
      try {
        if (!force) {
          const onHost = contentOf(await filesApi.read(target.selector, path))
          if (onHost !== original) {
            setConflict(next)
            return
          }
        }
        await filesApi.write(target.selector, path, next)
        setOriginal(next)
        setCurrent(next)
        setConflict(null)
        setSavedAt(Date.now())
        void refresh({ quiet: true })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSaving(false)
      }
    },
    [original, path, refresh, target]
  )

  // Closing with unsaved edits asks first, inline, with Save as one of the answers.
  const dirty = original !== null && current !== original
  const [closeArmed, setCloseArmed] = React.useState(false)
  React.useEffect(() => setCloseArmed(false), [path, current, original])
  const requestClose = () => {
    if (dirty && !closeArmed) {
      setCloseArmed(true)
      return
    }
    setCloseArmed(false)
    onClose()
  }

  const skillName = path?.endsWith('/SKILL.md') ? path.split('/').slice(-2, -1)[0] : null
  const description = skillName ? frontmatterValue(current, 'description') : null
  const skillProblems = skillName ? skillDescriptionProblems(skillName, description ?? '') : []

  return (
    <Modal
      open={Boolean(path)}
      onClose={requestClose}
      blockClose={saving}
      title={path?.split('/').pop() ?? ''}
      subtitle={path ?? undefined}
      maxWidthClass="max-w-6xl"
    >
      <div className="flex flex-col gap-3 min-h-[60vh]">
        {closeArmed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-warning-text"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="flex-1 min-w-0">This file has unsaved changes.</span>
            <Button size="xs" variant="primary" loading={saving} onClick={() => void save(current)}>
              Save
            </Button>
            <Button size="xs" variant="danger" onClick={requestClose}>
              Discard and close
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setCloseArmed(false)}>
              Keep editing
            </Button>
          </div>
        ) : null}
        <div className="flex items-center gap-2 flex-wrap">
          {isMarkdown ? (
            <SegmentedControl
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'edit', label: 'Edit', icon: <Pencil className="w-3 h-3" /> },
                { value: 'preview', label: 'Preview', icon: <Eye className="w-3 h-3" /> }
              ]}
            />
          ) : null}
          <span className="text-[11px] text-muted-foreground">⌘S / Ctrl+S saves to the draft</span>
          {savedAt ? <Badge variant="success">Saved</Badge> : null}
          {skillName && skillProblems.length === 0 ? <Badge variant="success">Skill frontmatter OK</Badge> : null}
        </div>
        {skillProblems.length > 0 ? (
          <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-warning-text">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>Skill description: {skillProblems.join(' · ')}</span>
          </div>
        ) : null}
        {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
        {conflict !== null ? (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
            <span className="flex-1">This file changed on the host after you opened it.</span>
            <Button size="xs" variant="danger" onClick={() => void save(conflict, true)}>
              Overwrite
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setConflict(null)
                setOriginal(null)
                if (target && path) {
                  void filesApi.read(target.selector, path).then((raw) => {
                    const text = contentOf(raw)
                    setOriginal(text)
                    setCurrent(text)
                  })
                }
              }}
            >
              Reload theirs
            </Button>
          </div>
        ) : null}
        {original === null && !error ? <LoadingState label="Loading file…" /> : null}
        {original !== null ? (
          mode === 'preview' ? (
            <div className="orca-scroll flex-1 overflow-auto rounded-xl border border-border bg-surface/40 p-4 max-h-[70vh]">
              <MarkdownView content={current} />
            </div>
          ) : (
            <div className="h-[60vh] flex flex-col rounded-xl border border-border overflow-hidden">
              <CodeViewer
                key={`${path}:${original.length}:${savedAt ?? 0}`}
                content={current}
                filePath={path ?? undefined}
                editable
                initialEditing
                saving={saving}
                onSave={(next) => {
                  setCurrent(next)
                  return save(next)
                }}
                className="flex-1 min-h-0"
              />
            </div>
          )
        ) : null}
      </div>
    </Modal>
  )
}
