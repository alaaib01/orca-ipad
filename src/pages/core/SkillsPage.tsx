import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import { skillsApi, type SkillSummary } from '@/rpc';
import { MarkdownView } from '@/components/MarkdownView';
import { Badge, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

/** Same skill from discovery and managed lists: prefer path, else name+source. */
function dedupeKey(s: SkillSummary): string {
  const path = typeof s.path === 'string' && s.path ? s.path : '';
  if (path) return `path:${path}`;
  return `name:${s.name || s.id}|${s.source ?? ''}`;
}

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
      const errors: string[] = [];

      if (disc.status === 'fulfilled') {
        for (const s of extractList<SkillSummary>(disc.value, [
          'skills',
          'items',
        ])) {
          map.set(dedupeKey(s), s);
        }
      } else {
        errors.push(
          disc.reason instanceof Error
            ? disc.reason.message
            : 'Skill discovery failed'
        );
      }

      if (managed.status === 'fulfilled') {
        for (const s of extractList<SkillSummary>(managed.value, [
          'skills',
          'items',
          'installs',
        ])) {
          const key = dedupeKey(s);
          map.set(key, {
            ...map.get(key),
            ...s,
            installed: true,
          });
        }
      } else {
        errors.push(
          managed.reason instanceof Error
            ? managed.reason.message
            : 'Managed skills fetch failed'
        );
      }

      const list = Array.from(map.values());
      setSkills(list);
      setSelectedId((prev) => prev ?? (list[0]?.id || list[0]?.name || null));

      if (list.length === 0 && errors.length === 2) {
        setError(errors.join(' · '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load skills');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) =>
      `${s.name} ${s.description ?? ''} ${s.source ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [skills, query]);

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of skills) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
    return counts;
  }, [skills]);

  const selected =
    filtered.find((s) => (s.id || s.name) === selectedId) ??
    filtered[0] ??
    null;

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
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills…"
            className="w-full h-8 pl-8 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && skills.length === 0 ? (
            <LoadingState compact label="Discovering skills…" />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<Sparkles className="w-4 h-4" />}
              title="No skills found"
            />
          ) : (
            filtered.map((s) => {
              const key = s.id || s.name;
              const active =
                selected && (selected.id || selected.name) === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedId(key)}
                  className={cn(
                    'relative w-full text-left p-3 rounded-[12px] border transition-all cursor-pointer space-y-1.5',
                    active
                      ? 'orca-card border-foreground/25'
                      : 'bg-card/45 border-transparent hover-surface'
                  )}
                >
                  {active && (
                    <span className="absolute left-1 top-3 bottom-3 w-[2.5px] rounded-full bg-foreground" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">
                      {s.name}
                      {s.source && (duplicateNames.get(s.name) ?? 0) > 1 && (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          · {s.source}
                        </span>
                      )}
                    </span>
                    {s.installed && <Badge variant="success">Installed</Badge>}
                  </div>
                  {s.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                      {s.description}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          {selected ? (
            <div className="max-w-3xl orca-card rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  {selected.name}
                </h2>
                {selected.source && (
                  <Badge variant="outline">{selected.source}</Badge>
                )}
              </div>
              <MarkdownView
                content={
                  typeof selected.content === 'string'
                    ? selected.content
                    : selected.description ||
                      'No skill documentation available.'
                }
              />
            </div>
          ) : (
            <EmptyState
              icon={<Sparkles className="w-5 h-5" />}
              title="Select a skill"
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
