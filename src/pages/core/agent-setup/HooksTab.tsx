import React from 'react'
import { FileCode2, Workflow } from 'lucide-react'
import { Badge, SegmentedControl } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card } from './parts'
import { formatBytes as formatBytesSafe } from './types'

export function HooksTab({ onOpen }: { onOpen: (path: string) => void }) {
  const overview = useAgentSetupStore((s) => s.overview)
  const [harness, setHarness] = React.useState('claude')
  if (!overview) return null
  const { scripts, wiring } = overview.hooks
  const harnesses = [...new Set(wiring.map((w) => w.harness))]
  const rows = wiring.filter((w) => w.harness === harness)
  const usage = new Map<string, number>()
  for (const w of wiring) usage.set(w.script, (usage.get(w.script) ?? 0) + 1)

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={`Hook wiring (${wiring.length})`} icon={<Workflow className="w-3.5 h-3.5" />}>
        <p className="text-[11px] text-muted-foreground">
          Claude wiring comes from <code>rule-sets/agent-core/.claude/settings.json</code>; Codex and Antigravity from
          <code> rule-sets/global/hooks.manifest.json</code>.
        </p>
        {harnesses.length ? (
          <SegmentedControl size="sm" value={harness} onChange={setHarness} options={harnesses.map((h) => ({ value: h, label: h }))} />
        ) : null}
        <div className="flex gap-2">
          <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => onOpen('rule-sets/agent-core/.claude/settings.json')}>
            Edit settings.json
          </button>
          <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => onOpen('rule-sets/global/hooks.manifest.json')}>
            Edit hooks.manifest.json
          </button>
        </div>
        <div className="rounded-xl border border-border overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-surface/70 text-muted-foreground text-left">
              <tr>
                <th className="px-3 py-1.5 font-medium">Event</th>
                <th className="px-3 py-1.5 font-medium">Matcher</th>
                <th className="px-3 py-1.5 font-medium">Script</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((w, i) => (
                <tr key={`${w.event}-${w.script}-${i}`}>
                  <td className="px-3 py-1.5 font-medium">{w.event}</td>
                  <td className="px-3 py-1.5 font-mono text-[10.5px] text-muted-foreground max-w-[220px] truncate" title={w.matcher}>
                    {w.matcher || '*'}
                  </td>
                  <td className="px-3 py-1.5">
                    {w.script}
                    {w.args ? <span className="text-muted-foreground"> {w.args}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="p-3 text-xs text-muted-foreground">No hooks wired for {harness}.</p> : null}
        </div>
      </Card>

      <Card title={`Hook scripts (${scripts.length})`} icon={<FileCode2 className="w-3.5 h-3.5" />}>
        <ul className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden">
          {scripts.map((s) => (
            <li key={s.path} className="px-3 py-2 hover:bg-surface/50">
              <button type="button" className="w-full text-left" onClick={() => onOpen(s.path)}>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium font-mono">{s.name}</span>
                  {usage.get(s.name) ? <Badge variant="outline">{usage.get(s.name)} wired</Badge> : null}
                  <span className="ml-auto text-[10.5px] text-muted-foreground">{formatBytesSafe(s.size)}</span>
                </div>
                {s.doc ? <div className="text-[11px] text-muted-foreground line-clamp-2">{s.doc}</div> : null}
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
