import { useMemo } from 'react'
import { Webhook } from 'lucide-react'
import { MarkdownView } from '@/components/MarkdownView'
import { VisualCard } from './VisualCard'
import { splitVisualDirectives } from './visualDirective'

// The desktop's own words where its webhook card can't render (a phone, a connector thread):
// where the URL is, never the URL or its key. Managing hooks stays on the computer.
const WEBHOOK_NOTICE =
  'This webhook is live. Copy its URL from Nexora on a computer, in the bot’s settings under Webhooks. To pause or delete it, ask the bot here.'

function WebhookNotice() {
  return (
    <div className="my-3 rounded-[10px] border border-border bg-card px-3 py-2.5 flex items-start gap-2 text-xs text-muted-foreground">
      <Webhook className="w-3.5 h-3.5 mt-0.5 shrink-0 text-ai-action" aria-hidden />
      <p className="min-w-0">{WEBHOOK_NOTICE}</p>
    </div>
  )
}

/**
 * Assistant markdown with its `::orca-visual` and `::orca-webhook` directive lines lifted out into cards, in place. Keys
 * stay stable while the reply streams (earlier segments never shift), so a mounted frame survives.
 */
export function ProseWithVisuals({
  text,
  streaming,
  sessionId,
  className,
  onOpenFile,
  worktreeRoot
}: {
  text: string
  streaming: boolean
  sessionId?: string | null
  className?: string
  onOpenFile?: (path: string, line?: number) => void
  worktreeRoot?: string | null
}) {
  const segments = useMemo(() => splitVisualDirectives(text, { streaming }), [text, streaming])
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'webhook' ? (
          <WebhookNotice key={`w${index}:${segment.hookId}`} />
        ) : segment.kind === 'visual' ? (
          <VisualCard
            key={`v${index}:${segment.file}`}
            sessionId={sessionId}
            file={segment.file}
            title={segment.title}
          />
        ) : (
          <MarkdownView
            key={`m${index}`}
            className={className}
            content={segment.text}
            onOpenFile={onOpenFile}
            worktreeRoot={worktreeRoot}
          />
        )
      )}
    </>
  )
}
