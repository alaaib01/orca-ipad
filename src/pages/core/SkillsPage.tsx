import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import { skillsApi, type SkillSummary } from '@/rpc';
import { MarkdownView } from '@/components/MarkdownView';
import { Badge, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function SkillsPage() {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [disc, managed] = await Promise.allSettled([
        skillsApi.discover(),
        skillsApi.listManaged(),
      ]);
      const map = new Map<string, SkillSummary>();
      if (disc.status === 'fulfilled') {
        for (const s of extractList<SkillSummary>(disc.value, ['skills', 'items'])) {
          map.set(s.id || s.name, s);
        }
      }
      if (managed.status === 'fulfilled') {
        for (const s of extractList<SkillSummary>(managed.value, ['skills', 'items'])) {
          map.set(s.id || s.name, { ...map.get(s.id || s.name), ...s, installed: true });
        }
      }
      const list = Array.from(map.values());
      setSkills(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id || list[0].name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load skills');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => `${s.name} ${s.description ?? ''} ${s.source ?? ''}`.toLowerCase().includes(q));
  }, [skills, query]);

  const selected = filtered.find((s) => (s.id || s.name) === selectedId) ?? filtered[0] ?? null;

  return (
    <PageFrame
      title="Skills"
      subtitle="Reusable agent instructions & workflows installed on host"
      icon={<Sparkles className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills…"
            className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && skills.length === 0 ? (
            <LoadingState compact label="Discovering skills…" />
          ) : filtered.length === 0 ? (
            <EmptyState compact icon={<Sparkles className="w-4 h-4" />} title="No skills found" />
          ) : (
            filtered.map((s) => {
              const key = s.id || s.name;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedId(key)}
                  className={cn(
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    selected && (selected.id || selected.name) === key
                      ? 'bg-muted border-border'
                      : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">{s.name}</span>
                    {s.installed && <Badge variant="success">Installed</Badge>}
                  </div>
                  {s.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2">{s.description}</p>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          {selected ? (
            <div className="max-w-3xl space-y-4">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-foreground">{selected.name}</h2>
                {selected.source && <Badge variant="outline">{selected.source}</Badge>}
              </div>
              <MarkdownView
                content={
                  typeof selected.content === 'string'
                    ? selected.content
                    : selected.description || 'No skill documentation available.'
                }
              />
            </div>
          ) : (
            <EmptyState icon={<Sparkles className="w-5 h-5" />} title="Select a skill" />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
