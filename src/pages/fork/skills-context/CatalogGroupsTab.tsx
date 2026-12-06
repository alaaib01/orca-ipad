import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderGit2,
  GitBranch,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Badge, Button, EmptyState, ErrorBanner, Modal, cn } from '@/components/ui';
import {
  GROUP_NAME_PATTERN,
  SKILL_MODES,
  allSkillGroups,
  deleteGroup,
  extendsGroup,
  groupMembers,
  groupUsedBy,
  renameGroup,
  upsertGroup,
  type CustomGroup,
  type SkillMode,
  type SkillsCatalog,
  type SkillsConfig,
} from './types';

export interface CatalogGroupsTabProps {
  catalog: SkillsCatalog;
  draft: SkillsConfig;
  savingGroup: boolean;
  onSaveConfigImmediate: (nextConfig: SkillsConfig, summary: string) => Promise<boolean>;
}

const MODE_LABELS: Record<SkillMode, string> = {
  auto: 'Auto',
  'name-only': 'Name only',
  'explicit-only': 'Explicit only',
};

function modeVariant(mode: SkillMode): 'success' | 'ai' | 'warning' {
  if (mode === 'auto') return 'success';
  if (mode === 'name-only') return 'ai';
  return 'warning';
}

interface EditorState {
  mode: 'create' | 'edit' | 'duplicate';
  originalName: string | null;
  name: string;
  description: string;
  extendsGroup: string;
  skills: string[];
}

export function CatalogGroupsTab({
  catalog,
  draft,
  savingGroup,
  onSaveConfigImmediate,
}: CatalogGroupsTabProps) {
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | SkillMode>('all');
  const [originFilter, setOriginFilter] = useState<string>('all');
  const [ungroupedOnly, setUngroupedOnly] = useState(false);
  const [expandedSkills, setExpandedSkills] = useState<Record<string, boolean>>({});

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorSkillSearch, setEditorSkillSearch] = useState('');
  const [editorError, setEditorError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const groups = useMemo(() => allSkillGroups(catalog, draft), [catalog, draft]);
  const groupNames = useMemo(() => Object.keys(groups).sort(), [groups]);
  const allSkillNames = useMemo(() => Object.keys(catalog.skills).sort(), [catalog]);
  const coreSet = useMemo(() => new Set(catalog.globalCore), [catalog]);

  const origins = useMemo(() => {
    const set = new Set<string>();
    for (const s of Object.values(catalog.skills)) {
      if (s.origin) set.add(s.origin);
    }
    return [...set].sort();
  }, [catalog]);

  // Precompute member groups & referencing projects per skill
  const skillMeta = useMemo(() => {
    const groupsBySkill = new Map<string, string[]>();
    for (const gName of groupNames) {
      for (const s of groupMembers(gName, groups)) {
        const list = groupsBySkill.get(s) ?? [];
        list.push(gName);
        groupsBySkill.set(s, list);
      }
    }

    const projectsBySkill = new Map<string, string[]>();
    for (const [projPath, entry] of Object.entries(draft.projects ?? {})) {
      const projSkills = new Set<string>(catalog.globalCore);
      for (const gName of entry.groups ?? []) {
        for (const s of groupMembers(gName, groups)) projSkills.add(s);
      }
      for (const s of entry.skills ?? []) projSkills.add(s);
      for (const [s, m] of Object.entries(entry.overrides ?? {})) {
        if (m === 'off') projSkills.delete(s);
      }
      for (const s of projSkills) {
        const list = projectsBySkill.get(s) ?? [];
        list.push(projPath);
        projectsBySkill.set(s, list);
      }
    }

    return { groupsBySkill, projectsBySkill };
  }, [groupNames, groups, draft, catalog.globalCore]);

  const selectedGroupMembers = useMemo(() => {
    if (!selectedGroup) return null;
    return groupMembers(selectedGroup, groups);
  }, [selectedGroup, groups]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSkillNames.filter((name) => {
      const info = catalog.skills[name]!;
      const memberGroups = skillMeta.groupsBySkill.get(name) ?? [];
      if (selectedGroupMembers && !selectedGroupMembers.has(name)) return false;
      if (modeFilter !== 'all' && info.defaultMode !== modeFilter) return false;
      if (originFilter !== 'all' && (info.origin ?? '') !== originFilter) return false;
      if (ungroupedOnly && memberGroups.length > 0) return false;
      if (!q) return true;
      return (
        name.toLowerCase().includes(q) ||
        (info.origin ?? '').toLowerCase().includes(q) ||
        memberGroups.some((g) => g.toLowerCase().includes(q))
      );
    });
  }, [
    allSkillNames,
    catalog.skills,
    skillMeta.groupsBySkill,
    selectedGroupMembers,
    modeFilter,
    originFilter,
    ungroupedOnly,
    search,
  ]);

  const openNewGroup = () => {
    setEditorError(null);
    setEditorSkillSearch('');
    setEditor({
      mode: 'create',
      originalName: null,
      name: '',
      description: '',
      extendsGroup: '',
      skills: [],
    });
  };

  const openEditGroup = (name: string) => {
    const g = groups[name];
    if (!g) return;
    setEditorError(null);
    setEditorSkillSearch('');
    setEditor({
      mode: 'edit',
      originalName: name,
      name,
      description: g.description ?? '',
      extendsGroup: g.extends ?? '',
      skills: [...g.skills],
    });
  };

  const openDuplicateGroup = (name: string) => {
    const g = groups[name];
    if (!g) return;
    let candidate = `${name}-custom`;
    let n = 2;
    while (groups[candidate]) {
      candidate = `${name}-custom-${n}`;
      n += 1;
    }
    setEditorError(null);
    setEditorSkillSearch('');
    setEditor({
      mode: 'duplicate',
      originalName: null,
      name: candidate,
      description: g.description ?? '',
      extendsGroup: g.extends ?? '',
      skills: [...g.skills],
    });
  };

  const availableParents = useMemo(() => {
    if (!editor) return [];
    const curName = editor.originalName ?? editor.name.trim();
    return groupNames.filter((candidate) => {
      if (candidate === curName) return false;
      if (curName && extendsGroup(groups, candidate, curName)) return false;
      return true;
    });
  }, [editor, groupNames, groups]);

  const editorFilteredSkills = useMemo(() => {
    const q = editorSkillSearch.trim().toLowerCase();
    if (!q) return allSkillNames;
    return allSkillNames.filter(
      (s) =>
        s.toLowerCase().includes(q) ||
        (catalog.skills[s]?.origin ?? '').toLowerCase().includes(q),
    );
  }, [allSkillNames, catalog.skills, editorSkillSearch]);

  const handleSaveGroup = async () => {
    if (!editor) return;
    const trimmedName = editor.name.trim();
    if (!GROUP_NAME_PATTERN.test(trimmedName)) {
      setEditorError(
        'Name must start with a letter or digit and use only letters, digits, ".", "_", or "-".',
      );
      return;
    }
    const isBuiltInConflict =
      Boolean(catalog.groups[trimmedName]) &&
      !draft.groups?.[trimmedName] &&
      trimmedName !== editor.originalName;
    if (isBuiltInConflict) {
      setEditorError(`"${trimmedName}" is already a built-in catalog group. Pick another name.`);
      return;
    }
    if (
      editor.mode !== 'edit' &&
      Boolean(draft.groups?.[trimmedName])
    ) {
      setEditorError(`Custom group "${trimmedName}" already exists.`);
      return;
    }
    if (
      editor.mode === 'edit' &&
      editor.originalName &&
      trimmedName !== editor.originalName &&
      Boolean(draft.groups?.[trimmedName])
    ) {
      setEditorError(`Custom group "${trimmedName}" already exists.`);
      return;
    }

    const customGroup: CustomGroup = {
      skills: [...new Set(editor.skills)].sort(),
      ...(editor.extendsGroup ? { extends: editor.extendsGroup } : {}),
      ...(editor.description.trim() ? { description: editor.description.trim() } : {}),
    };

    let nextConfig = draft;
    if (editor.mode === 'edit' && editor.originalName && trimmedName !== editor.originalName) {
      nextConfig = renameGroup(nextConfig, editor.originalName, trimmedName);
    }
    nextConfig = upsertGroup(nextConfig, trimmedName, customGroup);

    const ok = await onSaveConfigImmediate(
      nextConfig,
      `${editor.mode === 'edit' ? 'Update' : 'Create'} skill group "${trimmedName}" (${customGroup.skills.length} skills)`,
    );
    if (ok) {
      setSelectedGroup(trimmedName);
      setEditor(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const nextConfig = deleteGroup(draft, deleteTarget);
    const ok = await onSaveConfigImmediate(
      nextConfig,
      `Delete custom skill group "${deleteTarget}"`,
    );
    if (ok) {
      if (selectedGroup === deleteTarget) setSelectedGroup(null);
      setDeleteTarget(null);
    }
  };

  const deleteRefs = useMemo(
    () => (deleteTarget ? groupUsedBy(draft, deleteTarget) : []),
    [draft, deleteTarget],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
      {/* Left / Top Skill Groups Panel */}
      <aside className="w-full lg:w-[320px] xl:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-border bg-sidebar/40 flex flex-col min-h-0 max-h-[36vh] lg:max-h-none">
        <div className="p-3 border-b border-border/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Skill Groups
            </span>
            <Badge variant="neutral" className="orca-tabular">
              {groupNames.length}
            </Badge>
          </div>
          <Button
            size="xs"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={openNewGroup}
          >
            New Group
          </Button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1.5">
          {/* All Skills item */}
          <button
            type="button"
            onClick={() => setSelectedGroup(null)}
            className={cn(
              'w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2',
              selectedGroup === null
                ? 'bg-card border-border [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                : 'border-transparent hover-surface',
            )}
          >
            <span className="text-xs font-semibold text-foreground flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-ai-action" />
              All Catalog Skills
            </span>
            <Badge variant="neutral" className="orca-tabular">
              {allSkillNames.length}
            </Badge>
          </button>

          {groupNames.map((name) => {
            const g = groups[name]!;
            const active = selectedGroup === name;
            const totalSkills = groupMembers(name, groups).size;

            return (
              <div
                key={name}
                className={cn(
                  'rounded-xl border transition-colors p-3 space-y-2',
                  active
                    ? 'bg-card border-border [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                    : 'border-transparent hover-surface',
                )}
              >
                <button
                  type="button"
                  onClick={() => setSelectedGroup(active ? null : name)}
                  className="w-full text-left cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground truncate">{name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {g.isCustom && <Badge variant="ai">Custom</Badge>}
                      <Badge variant="neutral" className="orca-tabular">
                        {totalSkills}
                      </Badge>
                    </div>
                  </div>
                  {g.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                      {g.description}
                    </p>
                  )}
                  {g.extends && (
                    <div className="pt-0.5">
                      <Badge variant="outline">
                        <GitBranch className="w-2.5 h-2.5" />
                        extends {g.extends}
                      </Badge>
                    </div>
                  )}
                </button>

                <div className="flex items-center gap-1 pt-1 border-t border-border/60">
                  {g.isCustom && (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={<Pencil className="w-3 h-3" />}
                      onClick={() => openEditGroup(name)}
                    >
                      Edit
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Copy className="w-3 h-3" />}
                    onClick={() => openDuplicateGroup(name)}
                  >
                    Duplicate
                  </Button>
                  {g.isCustom && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-destructive hover:text-destructive ml-auto"
                      icon={<Trash2 className="w-3 h-3" />}
                      onClick={() => setDeleteTarget(name)}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Right Catalog Skills Browser */}
      <section className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Filter Toolbar */}
        <div className="p-3.5 sm:px-5 border-b border-border bg-sidebar/30 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search skills by name, origin, or group…"
                className="w-full h-9 pl-8 pr-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>

            <select
              aria-label="Filter by default mode"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as 'all' | SkillMode)}
              className="h-9 px-2.5 rounded-xl bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer"
            >
              <option value="all">All Modes</option>
              {SKILL_MODES.map((m) => (
                <option key={m} value={m}>
                  Default: {MODE_LABELS[m]}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by origin"
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
              className="h-9 px-2.5 rounded-xl bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer"
            >
              <option value="all">All Origins</option>
              {origins.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setUngroupedOnly((v) => !v)}
              className={cn(
                'h-9 px-3 rounded-xl border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap',
                ungroupedOnly
                  ? 'bg-ai-action/14 border-ai-action/35 text-ai-action'
                  : 'bg-card border-border text-muted-foreground hover-text-fg',
              )}
            >
              Not in any group
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              Showing <strong className="text-foreground orca-tabular">{filteredSkills.length}</strong>{' '}
              of <span className="orca-tabular">{allSkillNames.length}</span> skills
              {selectedGroup ? (
                <>
                  {' '}
                  in group <strong className="text-foreground">{selectedGroup}</strong>
                </>
              ) : null}
            </span>
            {(selectedGroup || search || modeFilter !== 'all' || originFilter !== 'all' || ungroupedOnly) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedGroup(null);
                  setSearch('');
                  setModeFilter('all');
                  setOriginFilter('all');
                  setUngroupedOnly(false);
                }}
                className="text-ai-action hover:underline cursor-pointer font-medium"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        {/* Skills List */}
        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5 space-y-2">
          {filteredSkills.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="w-6 h-6" />}
              title="No matching catalog skills"
              description="Adjust your group selection or filters to inspect other skills."
            />
          ) : (
            filteredSkills.map((name) => {
              const info = catalog.skills[name]!;
              const isCore = coreSet.has(name);
              const memberGroups = skillMeta.groupsBySkill.get(name) ?? [];
              const referencingProjects = skillMeta.projectsBySkill.get(name) ?? [];
              const expanded = Boolean(expandedSkills[name]);

              return (
                <div key={name} className="orca-card rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSkills((prev) => ({ ...prev, [name]: !prev[name] }))
                    }
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover-surface transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {expanded ? (
                        <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-foreground">{name}</span>
                          {isCore && <Badge variant="ai">Global Core</Badge>}
                          {info.origin && <Badge variant="neutral">{info.origin}</Badge>}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                          <span className="orca-tabular">
                            {memberGroups.length} group{memberGroups.length === 1 ? '' : 's'}
                          </span>
                          <span>·</span>
                          <span className="orca-tabular">
                            {referencingProjects.length} project
                            {referencingProjects.length === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <Badge variant={modeVariant(info.defaultMode)} className="shrink-0">
                      {MODE_LABELS[info.defaultMode]}
                    </Badge>
                  </button>

                  {expanded && (
                    <div className="px-4 py-3 border-t border-border/75 bg-surface/40 space-y-3 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="rounded-lg bg-card border border-border px-3 py-2">
                          <div className="text-[10.5px] text-muted-foreground">Origin</div>
                          <div className="font-medium text-foreground mt-0.5">
                            {info.origin || 'Built-in'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-card border border-border px-3 py-2">
                          <div className="text-[10.5px] text-muted-foreground">Default Mode</div>
                          <div className="font-medium text-foreground mt-0.5">
                            {MODE_LABELS[info.defaultMode]}
                          </div>
                        </div>
                        <div className="rounded-lg bg-card border border-border px-3 py-2">
                          <div className="text-[10.5px] text-muted-foreground">Global Core</div>
                          <div className="font-medium text-foreground mt-0.5">
                            {isCore ? 'Yes (always included)' : 'No (opt-in via group)'}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          Member Groups
                        </div>
                        {memberGroups.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground">Not in any group</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {memberGroups.map((g) => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => setSelectedGroup(g)}
                                className="cursor-pointer"
                              >
                                <Badge variant="outline">{g}</Badge>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          Referenced By Projects
                        </div>
                        {referencingProjects.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            No configured projects currently include this skill.
                          </p>
                        ) : (
                          <div className="space-y-1">
                            {referencingProjects.map((p) => (
                              <div
                                key={p}
                                className="flex items-center gap-2 font-mono text-[11px] text-foreground/90 bg-card border border-border rounded-lg px-2.5 py-1.5 break-all"
                              >
                                <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                <span>{p}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Group Editor Modal */}
      <Modal
        open={editor !== null}
        onClose={savingGroup ? () => {} : () => setEditor(null)}
        title={
          editor?.mode === 'edit'
            ? `Edit Group — ${editor.originalName}`
            : editor?.mode === 'duplicate'
              ? 'Duplicate Skill Group'
              : 'New Skill Group'
        }
        subtitle="Saves directly to your host projects.json configuration"
        maxWidthClass="max-w-xl"
        footer={
          <>
            <Button size="sm" variant="ghost" disabled={savingGroup} onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={savingGroup}
              onClick={() => void handleSaveGroup()}
            >
              Save Group
            </Button>
          </>
        }
      >
        {editor && (
          <div className="space-y-4">
            {editorError && <ErrorBanner message={editorError} onDismiss={() => setEditorError(null)} />}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-xs font-medium text-foreground">Group Name</span>
                <input
                  type="text"
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  placeholder="e.g. frontend-team"
                  className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 font-mono"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-xs font-medium text-foreground">Extends Parent Group</span>
                <select
                  value={editor.extendsGroup}
                  onChange={(e) => setEditor({ ...editor, extendsGroup: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer"
                >
                  <option value="">None</option>
                  {availableParents.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="space-y-1 block">
              <span className="text-xs font-medium text-foreground">Description</span>
              <input
                type="text"
                value={editor.description}
                onChange={(e) => setEditor({ ...editor, description: e.target.value })}
                placeholder="Short summary of when to use this skill group…"
                className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  Skills ({editor.skills.length} selected)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setEditor({
                        ...editor,
                        skills: [...new Set([...editor.skills, ...editorFilteredSkills])],
                      })
                    }
                    className="text-[11px] text-ai-action hover:underline cursor-pointer"
                  >
                    Select visible
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditor({ ...editor, skills: [] })}
                    className="text-[11px] text-muted-foreground hover:underline cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={editorSkillSearch}
                  onChange={(e) => setEditorSkillSearch(e.target.value)}
                  placeholder="Filter skills to add…"
                  className="w-full h-8 pl-8 pr-3 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              </div>

              <div className="rounded-xl border border-border bg-surface/40 max-h-56 overflow-y-auto orca-scroll divide-y divide-border/60">
                {editorFilteredSkills.map((skillName) => {
                  const selected = editor.skills.includes(skillName);
                  const info = catalog.skills[skillName];
                  return (
                    <button
                      key={skillName}
                      type="button"
                      onClick={() => {
                        const next = selected
                          ? editor.skills.filter((s) => s !== skillName)
                          : [...editor.skills, skillName];
                        setEditor({ ...editor, skills: next });
                      }}
                      className="w-full px-3 py-2 flex items-center justify-between gap-2 hover-surface text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={cn(
                            'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                            selected
                              ? 'bg-ai-action border-ai-action text-white'
                              : 'border-border bg-card',
                          )}
                        >
                          {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                        </span>
                        <span className="text-xs font-medium text-foreground truncate">
                          {skillName}
                        </span>
                      </div>
                      {info?.origin && <Badge variant="neutral">{info.origin}</Badge>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Group Confirmation Modal */}
      <Modal
        open={deleteTarget !== null}
        onClose={savingGroup ? () => {} : () => setDeleteTarget(null)}
        title={`Delete Group "${deleteTarget ?? ''}"?`}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={savingGroup}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={savingGroup}
              icon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={() => void handleConfirmDelete()}
            >
              Delete Group
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-muted-foreground leading-relaxed">
            This removes the custom group from your host configuration. Built-in catalog groups are
            not affected.
          </p>
          {deleteRefs.length > 0 && (
            <div className="rounded-xl border border-warning/35 bg-warning/10 p-3 space-y-1.5">
              <p className="font-semibold text-warning">
                Still referenced by {deleteRefs.length} item{deleteRefs.length === 1 ? '' : 's'}:
              </p>
              <ul className="list-disc pl-4 space-y-0.5 font-mono text-[11px] text-foreground break-all">
                {deleteRefs.map((ref) => (
                  <li key={ref}>{ref}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
