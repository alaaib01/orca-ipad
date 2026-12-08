import { useMemo, useState, type RefObject } from 'react'
import { Bookmark, Check, Search, Sparkles, Trash2 } from 'lucide-react'
import { Button, Modal, cn } from '@/components/ui'
import type { AgentSessionSlashCommand } from '@/rpc'
import { browserDraftStorage, type DraftSkill } from './draftStorage'
import { addSavedPrompt, MAX_SAVED_PROMPT_CHARS, readSavedPrompts, writeSavedPrompts, type SavedPrompt } from './promptLibrary'

export function ComposerLibraryModal({ open, onClose, draft, commands, selectedSkills, onToggleSkill, onInsert, returnFocusRef }: {
  open: boolean
  onClose: () => void
  draft: string
  commands: readonly AgentSessionSlashCommand[]
  selectedSkills: readonly DraftSkill[]
  onToggleSkill: (skill: DraftSkill) => void
  onInsert: (text: string) => void
  returnFocusRef: RefObject<HTMLElement | null>
}) {
  const [tab, setTab] = useState<'skills' | 'prompts'>('skills')
  const [query, setQuery] = useState('')
  const [prompts, setPrompts] = useState(() => readSavedPrompts(browserDraftStorage()))
  const [storageError, setStorageError] = useState(false)
  const skills = useMemo(() => {
    if (!open) return []
    const unique = new Map<string, DraftSkill & { description?: string }>()
    for (const cmd of commands) {
      if (cmd.kind === 'skill' && cmd.path) unique.set(cmd.path, { name: cmd.name, path: cmd.path, description: cmd.description })
    }
    return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [commands, open])
  const selected = new Set(selectedSkills.map((s) => s.path))
  const search = query.trim().toLowerCase()
  const visibleSkills = skills.filter((s) => !search || `${s.name} ${s.description || ''} ${s.path}`.toLowerCase().includes(search))
  const visiblePrompts = prompts.filter((p) => !search || p.text.toLowerCase().includes(search))
  const persist = (next: SavedPrompt[]) => {
    setPrompts(next)
    setStorageError(!writeSavedPrompts(browserDraftStorage(), next))
  }
  if (!open) return null
  return (
    <Modal open={open} onClose={onClose} title="Skills & saved prompts" maxWidthClass="max-w-lg" returnFocusRef={returnFocusRef}>
      <div className="space-y-3">
        <div className="flex gap-1 rounded-lg bg-surface p-1" aria-label="Composer library">
          {(['skills', 'prompts'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={tab === value} onClick={() => { setTab(value); setQuery('') }}
              className={cn('flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-xs pointer-coarse:min-h-11 cursor-pointer', tab === value ? 'bg-card text-foreground font-medium' : 'text-muted-foreground hover:text-foreground')}>
              {value === 'skills' ? <Sparkles className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
              {value === 'skills' ? `Skills (${skills.length})` : `Saved prompts (${prompts.length})`}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden />
          <input aria-label={tab === 'skills' ? 'Search skills' : 'Search saved prompts'} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'skills' ? 'Search available skills…' : 'Search saved prompts…'} className="w-full min-w-0 h-10 pointer-coarse:min-h-11 text-sm bg-transparent text-foreground focus:outline-none" />
        </label>
        {tab === 'skills' ? (
          <>
            <p className="text-xs text-muted-foreground">{selectedSkills.length} selected. Skills listed by the connected provider can be attached to the next message.</p>
            <div className="divide-y divide-border max-h-[45vh] overflow-y-auto orca-scroll">
              {visibleSkills.map((skill) => (
                <button key={skill.path} type="button" aria-pressed={selected.has(skill.path)} onClick={() => onToggleSkill({ name: skill.name, path: skill.path })}
                  className="w-full flex items-start gap-2 px-2 py-2 text-left hover-surface cursor-pointer pointer-coarse:min-h-11">
                  <span className={cn('mt-0.5 flex items-center justify-center h-4 w-4 rounded border shrink-0', selected.has(skill.path) ? 'bg-ai-action border-ai-action text-white' : 'border-border')}>
                    {selected.has(skill.path) && <Check className="w-3 h-3" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1"><span className="block text-xs font-medium break-words">{skill.name}</span>{skill.description && <span className="block text-xs text-muted-foreground break-words">{skill.description}</span>}</span>
                </button>
              ))}
              {visibleSkills.length === 0 && <p className="p-3 text-xs text-muted-foreground">{skills.length === 0 ? 'The host has not reported selectable skills yet.' : 'No matching skills.'}</p>}
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">Saved prompts stay on this device. Inserting one never sends it or replaces your draft.</p>
            <Button size="sm" variant="secondary" className="w-full pointer-coarse:min-h-11" disabled={!draft.trim() || draft.trim().length > MAX_SAVED_PROMPT_CHARS} onClick={() => persist(addSavedPrompt(prompts, draft))}>Save current draft</Button>
            {draft.trim().length > MAX_SAVED_PROMPT_CHARS && <p className="text-xs text-muted-foreground">Draft exceeds the {MAX_SAVED_PROMPT_CHARS.toLocaleString()} character saved-prompt limit.</p>}
            {storageError && <p role="status" className="text-xs text-warning-text">Device storage is unavailable. Changes are kept only while this library stays mounted.</p>}
            <div className="divide-y divide-border max-h-[40vh] overflow-y-auto orca-scroll">
              {visiblePrompts.map((prompt) => (
                <div key={prompt.text} className="flex items-center gap-1 py-1.5">
                  <button type="button" className="min-w-0 flex-1 text-left text-xs px-2 py-1.5 pointer-coarse:min-h-11 rounded-md hover-surface cursor-pointer" onClick={() => onInsert(prompt.text)}>
                    <span className="block line-clamp-3 whitespace-pre-wrap break-words">{prompt.text}</span>
                    <span className="block mt-1 text-muted-foreground">{new Date(prompt.savedAt).toLocaleDateString()} · Insert</span>
                  </button>
                  <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 shrink-0" aria-label="Remove saved prompt" onClick={() => persist(prompts.filter((p) => p.text !== prompt.text))}><Trash2 className="w-3.5 h-3.5" /></Button>
                </div>
              ))}
              {visiblePrompts.length === 0 && <p className="p-3 text-xs text-muted-foreground">{prompts.length ? 'No matching prompts.' : 'Save a draft to reuse it in other chats.'}</p>}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
