import React from 'react'
import { ScrollText, ShieldAlert } from 'lucide-react'
import { Badge, Button, LoadingState } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card } from './parts'
import type { BlockRow, JournalEntry } from './types'

/** Recent guard blocks recorded by the hooks (rule, agent, workspace; never commands or paths). */
export function ActivityTab() {
  const call = useAgentSetupStore((s) => s.call)
  const [data, setData] = React.useState<{ blocks: BlockRow[]; byRule: Record<string, number> } | null>(null)
  const [rule, setRule] = React.useState<string | null>(null)
  const load = React.useCallback(() => {
    setData(null)
    void call<{ blocks: BlockRow[]; byRule: Record<string, number> }>('blocks.recent', { limit: 400 })
      .then(setData)
      .catch(() => setData({ blocks: [], byRule: {} }))
  }, [call])
  React.useEffect(load, [load])
  if (!data) return <LoadingState label="Reading block logs…" />
  const ranked = Object.entries(data.byRule).sort((a, b) => b[1] - a[1])
  const max = ranked[0]?.[1] ?? 1
  const rows = rule ? data.blocks.filter((b) => b.rule === rule) : data.blocks

  return (
    <div className="space-y-4">
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <Card title="Blocks by rule" icon={<ShieldAlert className="w-3.5 h-3.5" />} actions={<Button size="xs" variant="ghost" onClick={load}>Reload</Button>}>
        {ranked.length === 0 ? (
          <p className="text-xs text-muted-foreground">No blocks recorded.</p>
        ) : (
          <ul className="space-y-1.5">
            {ranked.map(([id, count]) => (
              <li key={id}>
                <button type="button" className="w-full text-left" onClick={() => setRule(rule === id ? null : id)}>
                  <div className="flex justify-between text-xs">
                    <span className={rule === id ? 'font-semibold' : ''}>{id}</span>
                    <span className="text-muted-foreground">{count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-primary/70" style={{ width: `${(count / max) * 100}%` }} />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground">
          Frequent blocks point at rules worth clarifying in the docs, or at a rule to switch off for one repo.
        </p>
      </Card>
      <Card title={rule ? `Recent ${rule} blocks` : 'Recent blocks'}>
        <div className="rounded-xl border border-border overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-surface/70 text-muted-foreground text-left">
              <tr>
                <th className="px-3 py-1.5 font-medium">When</th>
                <th className="px-3 py-1.5 font-medium">Rule</th>
                <th className="px-3 py-1.5 font-medium">Agent</th>
                <th className="px-3 py-1.5 font-medium">Workspace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 200).map((b, i) => (
                <tr key={`${b.at}-${i}`}>
                  <td className="px-3 py-1.5 text-muted-foreground whitespace-nowrap">{b.at?.replace('T', ' ')}</td>
                  <td className="px-3 py-1.5 font-mono">{b.rule}</td>
                  <td className="px-3 py-1.5">
                    <Badge variant="outline">{b.harness ?? '?'}</Badge>
                  </td>
                  <td className="px-3 py-1.5 truncate max-w-[260px]">{b.workspace}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
    <JournalCard />
    </div>
  )
}

/** The backend's change journal: every mutating op (never file contents), newest first. */
function JournalCard() {
  const callQuiet = useAgentSetupStore((s) => s.callQuiet)
  const [entries, setEntries] = React.useState<JournalEntry[] | null>(null)
  const load = React.useCallback(() => {
    setEntries(null)
    // An older backend does not know `journal.list`: show the empty state instead of an error banner.
    void callQuiet<{ entries: JournalEntry[] }>('journal.list', { limit: 300 })
      .then((r) => setEntries(r.entries ?? []))
      .catch(() => setEntries([]))
  }, [callQuiet])
  React.useEffect(load, [load])
  return (
    <Card title="Change journal" icon={<ScrollText className="w-3.5 h-3.5" />} actions={<Button size="xs" variant="ghost" onClick={load}>Reload</Button>}>
      {entries === null ? (
        <LoadingState compact label="Reading the journal…" />
      ) : entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">No journal entries (or the backend predates the journal: redeploy it on the Backend tab).</p>
      ) : (
        <div className="rounded-xl border border-border overflow-hidden max-h-[420px] overflow-y-auto orca-scroll">
          <table className="w-full text-xs">
            <thead className="bg-surface/70 text-muted-foreground text-left sticky top-0">
              <tr>
                <th className="px-3 py-1.5 font-medium">When</th>
                <th className="px-3 py-1.5 font-medium">Op</th>
                <th className="px-3 py-1.5 font-medium">Summary</th>
                <th className="px-3 py-1.5 font-medium">User</th>
                <th className="px-3 py-1.5 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {entries.map((e, i) => (
                <tr key={`${e.at}-${i}`} className="align-top">
                  <td className="px-3 py-1.5 text-muted-foreground whitespace-nowrap">{e.at.slice(0, 19).replace('T', ' ')}</td>
                  <td className="px-3 py-1.5 font-mono">{e.op}</td>
                  <td className="px-3 py-1.5 break-words max-w-[420px]">
                    {e.summary}
                    {e.error ? <div className="text-destructive">{e.error}</div> : null}
                  </td>
                  <td className="px-3 py-1.5">{e.user}</td>
                  <td className="px-3 py-1.5">
                    <Badge variant={e.ok ? 'success' : 'danger'}>{e.ok ? 'ok' : 'failed'}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
