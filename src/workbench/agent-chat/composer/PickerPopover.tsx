import { useEffect, type RefObject } from 'react'
import { Badge } from '@/components/ui'
import type { AgentSessionSlashCommand } from '@/rpc'

interface BaseProps {
  menuRef: RefObject<HTMLDivElement | null>
  listId: string
  activeIndex: number
  onHover: (index: number) => void
}

export const optionId = (listId: string, index: number) => `${listId}-opt-${index}`

/** Keep the highlighted row visible inside the popover's scroll area. */
function useScrollActiveIntoView(
  menuRef: RefObject<HTMLDivElement | null>,
  listId: string,
  activeIndex: number
) {
  useEffect(() => {
    const el = menuRef.current?.querySelector(`[id="${optionId(listId, activeIndex)}"]`)
    if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest' })
  }, [menuRef, listId, activeIndex])
}

/** Keep focus and caret in the textarea when a row is pressed. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault()

export function SlashPickerPopover({
  menuRef,
  listId,
  activeIndex,
  onHover,
  items,
  onPick
}: BaseProps & {
  items: AgentSessionSlashCommand[]
  onPick: (cmd: AgentSessionSlashCommand) => void
}) {
  useScrollActiveIntoView(menuRef, listId, activeIndex)
  const firstSkill = items.findIndex((c) => c.kind === 'skill')
  return (
    <div
      ref={menuRef}
      className="absolute left-4 bottom-full mb-2 w-72 max-w-[calc(100%-2rem)] max-h-64 overflow-y-auto orca-scroll rounded-[12px] bg-card border border-border shadow-lg p-1.5 z-30 animate-orca-in"
    >
      <div id={listId} role="listbox" aria-label="Commands and skills" className="space-y-0.5">
        {items.length === 0 && (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">
            No matching commands or skills
          </div>
        )}
        {items.map((cmd, i) => (
          <div key={`${i}-${cmd.kind ?? 'cmd'}-${cmd.name}`}>
            {i === firstSkill && firstSkill > 0 && (
              <div className="mt-1 px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Skills
              </div>
            )}
            <div
              id={optionId(listId, i)}
              role="option"
              aria-selected={i === activeIndex}
              onMouseDown={keepFocus}
              onMouseEnter={() => onHover(i)}
              onClick={() => onPick(cmd)}
              className={`w-full text-left px-2.5 py-2 min-h-[36px] pointer-coarse:min-h-[44px] rounded-[8px] cursor-pointer flex items-start justify-between gap-2 ${
                i === activeIndex ? 'bg-muted' : 'hover-surface'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-mono font-medium text-foreground">
                  /{cmd.name}
                  {cmd.argumentHint && (
                    <span className="text-muted-foreground font-normal"> {cmd.argumentHint}</span>
                  )}
                </div>
                {cmd.description && (
                  <div className="text-[11px] text-muted-foreground truncate">
                    {cmd.description}
                  </div>
                )}
              </div>
              {cmd.kind === 'skill' && <Badge variant="ai">skill</Badge>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function MentionPickerPopover({
  menuRef,
  listId,
  activeIndex,
  onHover,
  files,
  query,
  onPick
}: BaseProps & { files: string[]; query: string; onPick: (path: string) => void }) {
  useScrollActiveIntoView(menuRef, listId, activeIndex)
  return (
    <div
      ref={menuRef}
      className="absolute left-4 bottom-full mb-2 w-80 max-w-[calc(100%-2rem)] max-h-60 overflow-y-auto orca-scroll rounded-[12px] bg-card border border-border shadow-lg p-1.5 z-30 animate-orca-in"
    >
      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Workspace Files {query ? `· "${query}"` : ''}
      </div>
      <div id={listId} role="listbox" aria-label="Workspace files" className="space-y-0.5">
        {files.length === 0 && (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">No matching files</div>
        )}
        {files.map((fp, i) => (
          <div
            key={`${i}-${fp}`}
            id={optionId(listId, i)}
            role="option"
            aria-selected={i === activeIndex}
            onMouseDown={keepFocus}
            onMouseEnter={() => onHover(i)}
            onClick={() => onPick(fp)}
            className={`w-full text-left px-2.5 py-1.5 min-h-[32px] pointer-coarse:min-h-[44px] flex items-center rounded-[8px] text-xs font-mono text-foreground cursor-pointer truncate ${
              i === activeIndex ? 'bg-muted' : 'hover-surface'
            }`}
          >
            {fp}
          </div>
        ))}
      </div>
    </div>
  )
}
