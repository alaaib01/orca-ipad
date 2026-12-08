import React, { useMemo, useState } from 'react';
import {
  Check,
  Eye,
  FolderGit2,
  GitBranch,
  Globe,
  Layers,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  SlidersHorizontal,
} from 'lucide-react';
import { Badge, Button, EmptyState, SegmentedControl, cn } from '@/components/ui';
import {
  OVERRIDE_MODES,
  allSkillGroups,
  buildEffectiveSkillRows,
  countSkillModes,
  disableProject,
  enableProject,
  groupMembers,
  setProjectGroup,
  setProjectSkillMode,
  type OverrideMode,
  type SkillsCatalog,
  type SkillsConfig,
  type SkillsContextTarget,
  type SkillsProjectItem,
  type SkillsResolve,
} from './types';

export interface ProjectsTabProps {
  projects: SkillsProjectItem[];
  selectedKey: string;
  onSelectKey: (key: string) => void;
  catalog: SkillsCatalog;
  draft: SkillsConfig;
  resolved: SkillsResolve | null;
  resolving: boolean;
  onChangeDraft: (next: SkillsConfig) => void;
  onOpenPreview: (target: SkillsContextTarget, label: string, path?: string) => void;
}

const MODE_LABELS: Record<OverrideMode, string> = {
  auto: 'Auto',
  'name-only': 'Name only',
  'explicit-only': 'Explicit',
  off: 'Off',
};

function modeBadgeVariant(mode: OverrideMode): 'success' | 'ai' | 'warning' | 'neutral' {
  if (mode === 'auto') return 'success';
  if (mode === 'name-only') return 'ai';
  if (mode === 'explicit-only') return 'warning';
  return 'neutral';
}

export function ProjectsTab({
  projects,
  selectedKey,
  onSelectKey,
  catalog,
  draft,
  resolved,
  resolving,
  onChangeDraft,
  onOpenPreview,
}: ProjectsTabProps) {
  const [projectSearch, setProjectSearch] = useState('');
  const [skillSearch, setSkillSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | OverrideMode>('all');
  const [onlyOverridden, setOnlyOverridden] = useState(false);

  const selected = useMemo(
    () => projects.find((p) => p.key === selectedKey) ?? projects[0] ?? null,
    [projects, selectedKey],
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) => p.label.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  }, [projects, projectSearch]);

  const groups = useMemo(() => allSkillGroups(catalog, draft), [catalog, draft]);
  const groupNames = useMemo(() => Object.keys(groups).sort(), [groups]);

  const selectedEntry =
    selected && selected.kind === 'project' ? draft.projects?.[selected.path] : undefined;
  const isCustomSelection = Boolean(selectedEntry);

  const resolvedProject = useMemo(() => {
    if (!selected || selected.kind !== 'project' || !resolved) return undefined;
    return resolved.projects.find((p) => p.project === selected.path);
  }, [resolved, selected]);

  const effectiveRows = useMemo(() => {
    if (!selected || selected.kind !== 'project' || !isCustomSelection) return [];
    return buildEffectiveSkillRows(catalog, draft, selected.path, resolvedProject);
  }, [catalog, draft, selected, isCustomSelection, resolvedProject]);

  const modeCounts = useMemo(() => countSkillModes(effectiveRows), [effectiveRows]);

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    return effectiveRows.filter((row) => {
      if (modeFilter !== 'all' && row.mode !== modeFilter) return false;
      if (onlyOverridden && !row.overridden) return false;
      if (!q) return true;
      return (
        row.skill.toLowerCase().includes(q) ||
        (row.origin ?? '').toLowerCase().includes(q) ||
        row.via.some((v) => v.toLowerCase().includes(q))
      );
    });
  }, [effectiveRows, skillSearch, modeFilter, onlyOverridden]);

  const globalCoreRows = useMemo(() => {
    return [...catalog.globalCore]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        name,
        info: catalog.skills[name] ?? { origin: null, defaultMode: 'auto' as const },
      }));
  }, [catalog]);

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
      {/* Left Master List */}
      <aside className="w-full md:w-[290px] lg:w-[310px] shrink-0 border-b md:border-b-0 md:border-r border-border bg-sidebar/40 flex flex-col min-h-0 max-h-[34vh] md:max-h-none">
        <div className="p-3 border-b border-border/80 space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Targets
            </span>
            <Badge variant="neutral" className="orca-tabular">
              {projects.length}
            </Badge>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
              placeholder="Filter workspaces…"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2 space-y-1">
          {filteredProjects.map((item) => {
            const active = selected?.key === item.key;
            const inSelection = item.kind === 'project' && Boolean(draft.projects?.[item.path]);
            const groupCount =
              item.kind === 'project' ? (draft.projects?.[item.path]?.groups?.length ?? 0) : 0;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectKey(item.key)}
                className={cn(
                  'w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer flex items-start gap-2.5',
                  active
                    ? 'bg-card border-border [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                    : 'border-transparent hover-surface',
                )}
              >
                <div
                  className={cn(
                    'w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
                    item.kind === 'global'
                      ? 'bg-ai-action/14 text-ai-action'
                      : inSelection
                        ? 'bg-success/12 text-success'
                        : 'bg-surface text-muted-foreground',
                  )}
                >
                  {item.kind === 'global' ? (
                    <Globe className="w-3.5 h-3.5" />
                  ) : (
                    <FolderGit2 className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {item.label}
                    </span>
                    {item.kind === 'global' ? (
                      <Badge variant="ai">Global</Badge>
                    ) : inSelection ? (
                      <Badge variant="success">Selection</Badge>
                    ) : (
                      <Badge variant="neutral">Legacy</Badge>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="text-[11px] font-mono text-muted-foreground truncate">
                      {item.kind === 'global'
                        ? `${catalog.globalCore.length} core skills`
                        : item.path}
                    </span>
                    {inSelection && groupCount > 0 && (
                      <span className="text-[10px] text-muted-foreground orca-tabular shrink-0">
                        {groupCount}g
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Detail Pane */}
      <section className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5 space-y-5">
        {!selected ? (
          <EmptyState
            icon={<Layers className="w-6 h-6" />}
            title="Select a workspace or Global target"
            description="Configure skill groups and per-skill activation modes for each project."
          />
        ) : selected.kind === 'global' ? (
          /* Global Target View */
          <div className="space-y-5 max-w-4xl">
            <div className="orca-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-ai-action/14 text-ai-action flex items-center justify-center shrink-0">
                  <Globe className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      Global Agent Context
                    </h3>
                    <Badge variant="ai">{catalog.globalCore.length} Global Core</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Global core skills are always installed into host-wide agent directories and
                    inherited by every project unless explicitly turned off.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Eye className="w-3.5 h-3.5" />}
                  onClick={() => onOpenPreview({ kind: 'global' }, 'Global')}
                >
                  Preview Global
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play className="w-3.5 h-3.5" />}
                  onClick={() => onOpenPreview({ kind: 'global' }, 'Global')}
                >
                  Apply Global
                </Button>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Global Core Skills
                </h4>
                <span className="text-xs text-muted-foreground orca-tabular">
                  {globalCoreRows.length} skills
                </span>
              </div>
              {globalCoreRows.length === 0 ? (
                <EmptyState compact title="No global core skills defined in catalog" />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {globalCoreRows.map(({ name, info }) => (
                    <div
                      key={name}
                      className="orca-card rounded-xl px-3.5 py-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-foreground truncate">{name}</div>
                        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {info.origin || 'ai-setup'}
                        </div>
                      </div>
                      <Badge variant={modeBadgeVariant(info.defaultMode)}>
                        {MODE_LABELS[info.defaultMode]}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Project Detail View */
          <div className="space-y-5 max-w-5xl">
            {/* Project Header Card */}
            <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-semibold tracking-tight text-foreground truncate">
                      {selected.label}
                    </h3>
                    <Badge variant={isCustomSelection ? 'success' : 'neutral'}>
                      {isCustomSelection ? 'Custom Selection' : 'Legacy Plan'}
                    </Badge>
                    {selected.unsupportedReason && (
                      <Badge variant="warning">{selected.unsupportedReason}</Badge>
                    )}
                  </div>
                  <p className="text-[11.5px] font-mono text-muted-foreground break-all mt-1">
                    {selected.path}
                  </p>
                </div>

                {selected.target && (
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<Eye className="w-3.5 h-3.5" />}
                      onClick={() =>
                        selected.target &&
                        onOpenPreview(selected.target, selected.label, selected.path)
                      }
                    >
                      Preview
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Play className="w-3.5 h-3.5" />}
                      onClick={() =>
                        selected.target &&
                        onOpenPreview(selected.target, selected.label, selected.path)
                      }
                    >
                      Apply
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/80">
                <div className="text-xs text-muted-foreground leading-relaxed">
                  {isCustomSelection
                    ? 'This project uses declarative skill groups and per-skill mode overrides.'
                    : 'Not in projects.json — uses the host legacy install plan until opted into Custom Selection.'}
                </div>
                <SegmentedControl<'selection' | 'legacy'>
                  size="sm"
                  value={isCustomSelection ? 'selection' : 'legacy'}
                  onChange={(val) => {
                    if (val === 'selection' && !isCustomSelection) {
                      onChangeDraft(enableProject(draft, selected.path));
                    } else if (val === 'legacy' && isCustomSelection) {
                      onChangeDraft(disableProject(draft, selected.path));
                    }
                  }}
                  options={[
                    { value: 'selection', label: 'Custom Selection' },
                    { value: 'legacy', label: 'Legacy Plan' },
                  ]}
                />
              </div>
            </div>

            {!isCustomSelection ? (
              <div className="orca-card rounded-2xl p-6 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-surface border border-border flex items-center justify-center mx-auto text-muted-foreground">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <h4 className="text-sm font-semibold text-foreground">
                    Using Legacy Install Plan
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Switch to Custom Selection to pick specific skill groups and tailor auto,
                    name-only, explicit-only, or off modes for {selected.label}.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => onChangeDraft(enableProject(draft, selected.path))}
                >
                  Enable Custom Selection
                </Button>
              </div>
            ) : (
              <>
                {/* Skill Groups Grid */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Skill Groups
                      </h4>
                      <p className="text-[11.5px] text-muted-foreground mt-0.5">
                        Tap groups to include their skills in this project.
                      </p>
                    </div>
                    <Badge variant="outline" className="orca-tabular">
                      {selectedEntry?.groups?.length ?? 0} selected
                    </Badge>
                  </div>

                  {groupNames.length === 0 ? (
                    <EmptyState compact title="No skill groups in catalog" />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5">
                      {groupNames.map((gName) => {
                        const group = groups[gName]!;
                        const checked = Boolean(selectedEntry?.groups?.includes(gName));
                        const memberCount = groupMembers(gName, groups).size;

                        return (
                          <button
                            key={gName}
                            type="button"
                            onClick={() =>
                              onChangeDraft(setProjectGroup(draft, selected.path, gName, !checked))
                            }
                            className={cn(
                              'text-left rounded-xl p-3.5 border transition-all cursor-pointer flex flex-col justify-between gap-2 min-h-[84px] active:scale-[0.99]',
                              checked
                                ? 'bg-ai-action/10 border-ai-action/40 [box-shadow:var(--shadow-card)]'
                                : 'bg-card border-border hover-surface',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={cn(
                                    'w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors',
                                    checked
                                      ? 'bg-ai-action border-ai-action text-white'
                                      : 'border-border bg-surface',
                                  )}
                                >
                                  {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                                </span>
                                <span
                                  className="text-xs font-semibold text-foreground line-clamp-2 break-words"
                                  title={gName}
                                >
                                  {gName}
                                </span>
                              </div>
                              <Badge
                                variant={checked ? 'ai' : 'neutral'}
                                className="orca-tabular shrink-0"
                              >
                                {memberCount}
                              </Badge>
                            </div>

                            {group.description && (
                              <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                                {group.description}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {group.isCustom && <Badge variant="ai">Custom</Badge>}
                              {group.extends && (
                                <Badge variant="outline">
                                  <GitBranch className="w-2.5 h-2.5" />
                                  extends {group.extends}
                                </Badge>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Effective Skills List */}
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Effective Skills
                      </h4>
                      <Badge variant="neutral" className="orca-tabular">
                        {effectiveRows.length}
                      </Badge>
                      {resolving && (
                        <span className="text-[11px] text-muted-foreground">Resolving…</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {OVERRIDE_MODES.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setModeFilter((cur) => (cur === m ? 'all' : m))}
                          className={cn(
                            'px-2 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer orca-tabular',
                            modeFilter === m
                              ? 'bg-card border-foreground/30 text-foreground [box-shadow:var(--shadow-card)]'
                              : 'bg-surface/60 border-border text-muted-foreground hover-text-fg',
                          )}
                        >
                          {MODE_LABELS[m]} ({modeCounts[m]})
                        </button>
                      ))}
                    </div>
                  </div>

                  {resolvedProject?.error && (
                    <div className="rounded-xl bg-destructive/10 border border-destructive/25 px-3.5 py-2.5 text-xs text-destructive">
                      Resolve error: {resolvedProject.error}
                    </div>
                  )}

                  {/* Search & Filter Row */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={skillSearch}
                        onChange={(e) => setSkillSearch(e.target.value)}
                        placeholder="Search skills, origins, or groups…"
                        className="w-full h-9 pl-8 pr-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setOnlyOverridden((v) => !v)}
                      className={cn(
                        'h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                        onlyOverridden
                          ? 'bg-ai-action/14 border-ai-action/35 text-ai-action'
                          : 'bg-card border-border text-muted-foreground hover-text-fg',
                      )}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Overridden only
                    </button>
                  </div>

                  {filteredSkills.length === 0 ? (
                    <EmptyState
                      compact
                      title={
                        effectiveRows.length === 0
                          ? 'No skills selected yet'
                          : 'No skills match your filters'
                      }
                      description={
                        effectiveRows.length === 0
                          ? 'Select one or more skill groups above to populate this project.'
                          : 'Clear the search or mode filter to view all resolved skills.'
                      }
                    />
                  ) : (
                    <div className="orca-card rounded-2xl divide-y divide-border/75 overflow-hidden">
                      {filteredSkills.map((row) => (
                        <div
                          key={row.skill}
                          className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 hover-surface transition-colors"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={cn(
                                  'text-xs font-semibold',
                                  row.mode === 'off'
                                    ? 'line-through text-muted-foreground'
                                    : 'text-foreground',
                                )}
                              >
                                {row.skill}
                              </span>
                              {row.isGlobalCore && <Badge variant="ai">Global Core</Badge>}
                              {row.origin && <Badge variant="neutral">{row.origin}</Badge>}
                              {row.overridden && <Badge variant="warning">Overridden</Badge>}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-muted-foreground">
                              {row.via.length > 0 && (
                                <span>via {row.via.join(', ')}</span>
                              )}
                              {row.defaultMode && row.overridden && (
                                <span>· default: {MODE_LABELS[row.defaultMode]}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            {row.overridden && row.defaultMode && (
                              <button
                                type="button"
                                title={`Reset to default (${row.defaultMode})`}
                                onClick={() =>
                                  onChangeDraft(
                                    setProjectSkillMode(
                                      draft,
                                      selected.path,
                                      row.skill,
                                      row.defaultMode!,
                                      row.defaultMode,
                                    ),
                                  )
                                }
                                className="h-7 px-2 rounded-lg text-[11px] text-muted-foreground hover-surface hover-text-fg inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Default
                              </button>
                            )}
                            <div
                              role="group"
                              aria-label={`Mode for ${row.skill}`}
                              className="inline-flex items-center p-0.5 rounded-[9px] bg-surface border border-border"
                            >
                              {OVERRIDE_MODES.map((m) => {
                                const active = row.mode === m;
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() =>
                                      onChangeDraft(
                                        setProjectSkillMode(
                                          draft,
                                          selected.path,
                                          row.skill,
                                          m,
                                          row.defaultMode,
                                        ),
                                      )
                                    }
                                    className={cn(
                                      'h-6 px-2 rounded-[6px] text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap',
                                      active
                                        ? m === 'off'
                                          ? 'bg-destructive/15 text-destructive'
                                          : 'bg-card text-foreground [box-shadow:var(--shadow-card)]'
                                        : 'text-muted-foreground hover-text-fg',
                                    )}
                                  >
                                    {MODE_LABELS[m]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
