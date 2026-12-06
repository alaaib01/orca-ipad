export const SKILL_MODES = ['auto', 'name-only', 'explicit-only'] as const;
export const OVERRIDE_MODES = [...SKILL_MODES, 'off'] as const;

export type SkillMode = (typeof SKILL_MODES)[number];
export type OverrideMode = (typeof OVERRIDE_MODES)[number];

export type SkillsContextTarget = { kind: 'global' } | { kind: 'worktree'; id: string };

export interface ProjectEntry {
  groups?: string[];
  skills?: string[];
  exclude?: string[];
  overrides?: Record<string, OverrideMode>;
}

export interface CustomGroup {
  skills: string[];
  extends?: string;
  description?: string;
}

export interface SkillsConfig {
  version: 1;
  groups?: Record<string, CustomGroup>;
  global?: ProjectEntry;
  projects?: Record<string, ProjectEntry>;
  [key: string]: unknown;
}

export interface BoundedList<T> {
  items: T[];
  total: number;
  truncated: number;
}

export interface CatalogGroup {
  description?: string | null;
  skills: string[];
  extends?: string | null;
}

export interface CatalogSkill {
  origin?: string | null;
  defaultMode: SkillMode;
}

export interface SkillsCatalog {
  globalCore: string[];
  groups: Record<string, CatalogGroup>;
  skills: Record<string, CatalogSkill>;
}

export interface SkillsSavedConfig {
  legacyMode: boolean;
  config: Record<string, unknown> | null;
  problems: BoundedList<string>;
}

export interface SkillsResolveProject {
  project: string;
  error?: string | null;
  skills?: BoundedList<{ skill: string; mode: OverrideMode }> | null;
}

export interface SkillsResolve {
  legacyMode: boolean;
  projects: SkillsResolveProject[];
}

export interface SkillsPlanChange {
  action: string;
  path: string;
  why?: string | null;
}

export interface SkillsPlanConflict {
  path: string;
  reason: string;
}

export interface UnmanagedCopy {
  skill: string;
  path: string;
}

export interface DiscoveredDuplicate {
  skill: string;
  repoRoot: string;
  homeRoots: string[];
}

export interface SkillsPreview {
  ok: boolean;
  error?: string | null;
  target: string;
  legacyMode: boolean;
  pending: number;
  changes: BoundedList<SkillsPlanChange>;
  skipped: BoundedList<SkillsPlanChange>;
  notes: BoundedList<string>;
  conflicts: BoundedList<SkillsPlanConflict>;
  unmanagedCopies: BoundedList<UnmanagedCopy>;
  discoveredDuplicates: BoundedList<DiscoveredDuplicate>;
}

export interface SkillsApply {
  ok: boolean;
  target: string;
  error?: string | null;
  log: BoundedList<string>;
  pendingAfter: number | null;
}

export interface SkillsStatusTarget {
  target: string;
  error?: string | null;
  pending: number;
  changes: BoundedList<SkillsPlanChange>;
  conflicts: BoundedList<SkillsPlanConflict>;
  unmanagedCopies: BoundedList<UnmanagedCopy>;
  discoveredDuplicates: BoundedList<DiscoveredDuplicate>;
}

export interface SkillsStatus {
  ok: boolean;
  error?: string | null;
  legacyMode: boolean;
  targets: SkillsStatusTarget[];
}

export interface StagedSourceEntry {
  commit?: string | null;
  resolvedFrom?: string | null;
  result?: string | null;
  reviewStatus?: string | null;
  errors: string[];
  refused: string[];
  fileCount: number;
  bytes: number;
  executableLooking: number;
  skillBlob?: string | null;
  dirPresent?: boolean | null;
  matchesLock?: boolean | null;
}

export interface StagedDiffFile {
  path: string;
  status: string;
  addedLines?: number | null;
  removedLines?: number | null;
  binary?: boolean | null;
  tooLarge?: boolean | null;
}

export interface StagedSourceDiff {
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
  localOnly: string[];
  files: BoundedList<StagedDiffFile>;
  diff: {
    lines: string[];
    total: number;
    truncated: boolean;
  };
  treeCapped?: boolean | null;
  baseline?: string | null;
}

export interface SkillsSourceSkill {
  name: string;
  repo?: string | null;
  path?: string | null;
  commit?: string | null;
  skillBlob?: string | null;
  licence?: string | null;
  status?: string | null;
  catalogGroups: string[];
  catalogCopy?: string | null;
  staged: StagedSourceEntry | null;
  diff: StagedSourceDiff | null;
}

export interface SkillsSources {
  ok: boolean;
  error?: string | null;
  lockPath?: string | null;
  lockError?: string | null;
  lockVersion?: string | number | null;
  stageDir?: string | null;
  stagePresent: boolean;
  stageError?: string | null;
  skills: BoundedList<SkillsSourceSkill>;
  diffLinesTruncated: boolean;
}

export interface SkillsProjectItem {
  key: string;
  kind: 'global' | 'project';
  label: string;
  path: string;
  target: SkillsContextTarget | null;
  unsupportedReason?: string | null;
}

export interface EffectiveSkillRow {
  skill: string;
  mode: OverrideMode;
  defaultMode: SkillMode | undefined;
  origin: string | null;
  isGlobalCore: boolean;
  overridden: boolean;
  via: string[];
}

export const GROUP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/* -------------------------------------------------------------------------- */
/* Safe Coercion Helpers                                                      */
/* -------------------------------------------------------------------------- */

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function asOptStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asNum(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asStrArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(asStr).filter(Boolean);
}

function asBounded<T>(value: unknown, mapItem: (raw: unknown) => T | null): BoundedList<T> {
  if (Array.isArray(value)) {
    const items = value.map(mapItem).filter((item): item is T => item !== null);
    return { items, total: items.length, truncated: 0 };
  }
  const obj = asObj(value);
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items = rawItems.map(mapItem).filter((item): item is T => item !== null);
  return {
    items,
    total: asNum(obj.total, items.length),
    truncated: asNum(obj.truncated, 0),
  };
}

function isSkillMode(v: unknown): v is SkillMode {
  return v === 'auto' || v === 'name-only' || v === 'explicit-only';
}

function isOverrideMode(v: unknown): v is OverrideMode {
  return isSkillMode(v) || v === 'off';
}

function parseChange(raw: unknown): SkillsPlanChange | null {
  const o = asObj(raw);
  const path = asStr(o.path);
  const action = asStr(o.action);
  if (!path && !action) return null;
  return { action: action || 'update', path, why: asOptStr(o.why) };
}

function parseConflict(raw: unknown): SkillsPlanConflict | null {
  const o = asObj(raw);
  const path = asStr(o.path);
  const reason = asStr(o.reason);
  if (!path && !reason) return null;
  return { path, reason: reason || 'Conflict detected' };
}

function parseUnmanaged(raw: unknown): UnmanagedCopy | null {
  const o = asObj(raw);
  const skill = asStr(o.skill);
  const path = asStr(o.path);
  if (!skill && !path) return null;
  return { skill, path };
}

function parseDuplicate(raw: unknown): DiscoveredDuplicate | null {
  const o = asObj(raw);
  const skill = asStr(o.skill);
  const repoRoot = asStr(o.repoRoot);
  if (!skill && !repoRoot) return null;
  return { skill, repoRoot, homeRoots: asStrArray(o.homeRoots) };
}

export function parseCatalog(raw: unknown): SkillsCatalog {
  const o = asObj(raw);
  const rawGroups = asObj(o.groups);
  const groups: Record<string, CatalogGroup> = {};
  for (const [name, gRaw] of Object.entries(rawGroups)) {
    const g = asObj(gRaw);
    groups[name] = {
      description: asOptStr(g.description),
      skills: asStrArray(g.skills),
      extends: asOptStr(g.extends),
    };
  }
  const rawSkills = asObj(o.skills);
  const skills: Record<string, CatalogSkill> = {};
  for (const [name, sRaw] of Object.entries(rawSkills)) {
    const s = asObj(sRaw);
    skills[name] = {
      origin: asOptStr(s.origin),
      defaultMode: isSkillMode(s.defaultMode) ? s.defaultMode : 'auto',
    };
  }
  return {
    globalCore: asStrArray(o.globalCore),
    groups,
    skills,
  };
}

export function parseSavedConfig(raw: unknown): SkillsSavedConfig {
  const o = asObj(raw);
  const cfg =
    o.config && typeof o.config === 'object' && !Array.isArray(o.config)
      ? (o.config as Record<string, unknown>)
      : null;
  return {
    legacyMode: Boolean(o.legacyMode),
    config: cfg,
    problems: asBounded(o.problems, (x) => {
      const s = asStr(x);
      return s || null;
    }),
  };
}

export function parseResolve(raw: unknown): SkillsResolve {
  const o = asObj(raw);
  const rawProjects = Array.isArray(o.projects) ? o.projects : [];
  const projects: SkillsResolveProject[] = rawProjects.map((pRaw) => {
    const p = asObj(pRaw);
    return {
      project: asStr(p.project),
      error: asOptStr(p.error),
      skills: p.skills
        ? asBounded(p.skills, (itemRaw) => {
            const item = asObj(itemRaw);
            const skill = asStr(item.skill);
            if (!skill) return null;
            return {
              skill,
              mode: isOverrideMode(item.mode) ? item.mode : 'auto',
            };
          })
        : null,
    };
  });
  return {
    legacyMode: Boolean(o.legacyMode),
    projects,
  };
}

export function parsePreview(raw: unknown): SkillsPreview {
  const o = asObj(raw);
  return {
    ok: o.ok !== false,
    error: asOptStr(o.error),
    target: asStr(o.target) || 'global',
    legacyMode: Boolean(o.legacyMode),
    pending: asNum(o.pending, 0),
    changes: asBounded(o.changes, parseChange),
    skipped: asBounded(o.skipped, parseChange),
    notes: asBounded(o.notes, (x) => asStr(x) || null),
    conflicts: asBounded(o.conflicts, parseConflict),
    unmanagedCopies: asBounded(o.unmanagedCopies, parseUnmanaged),
    discoveredDuplicates: asBounded(o.discoveredDuplicates, parseDuplicate),
  };
}

export function parseApply(raw: unknown): SkillsApply {
  const o = asObj(raw);
  return {
    ok: o.ok !== false,
    target: asStr(o.target) || 'global',
    error: asOptStr(o.error),
    log: asBounded(o.log, (x) => asStr(x) || null),
    pendingAfter: typeof o.pendingAfter === 'number' ? o.pendingAfter : null,
  };
}

export function parseStatus(raw: unknown): SkillsStatus {
  const o = asObj(raw);
  const rawTargets = Array.isArray(o.targets) ? o.targets : [];
  const targets: SkillsStatusTarget[] = rawTargets.map((tRaw) => {
    const t = asObj(tRaw);
    return {
      target: asStr(t.target),
      error: asOptStr(t.error),
      pending: asNum(t.pending, 0),
      changes: asBounded(t.changes, parseChange),
      conflicts: asBounded(t.conflicts, parseConflict),
      unmanagedCopies: asBounded(t.unmanagedCopies, parseUnmanaged),
      discoveredDuplicates: asBounded(t.discoveredDuplicates, parseDuplicate),
    };
  });
  return {
    ok: o.ok !== false,
    error: asOptStr(o.error),
    legacyMode: Boolean(o.legacyMode),
    targets,
  };
}

export function parseSources(raw: unknown): SkillsSources {
  const o = asObj(raw);
  const skills = asBounded<SkillsSourceSkill>(o.skills, (sRaw) => {
    const s = asObj(sRaw);
    const name = asStr(s.name);
    if (!name) return null;
    const stagedRaw = s.staged && typeof s.staged === 'object' ? asObj(s.staged) : null;
    const staged: StagedSourceEntry | null = stagedRaw
      ? {
          commit: asOptStr(stagedRaw.commit),
          resolvedFrom: asOptStr(stagedRaw.resolvedFrom),
          result: asOptStr(stagedRaw.result),
          reviewStatus: asOptStr(stagedRaw.reviewStatus),
          errors: asStrArray(stagedRaw.errors),
          refused: asStrArray(stagedRaw.refused),
          fileCount: asNum(stagedRaw.fileCount, 0),
          bytes: asNum(stagedRaw.bytes, 0),
          executableLooking: asNum(stagedRaw.executableLooking, 0),
          skillBlob: asOptStr(stagedRaw.skillBlob),
          dirPresent: typeof stagedRaw.dirPresent === 'boolean' ? stagedRaw.dirPresent : null,
          matchesLock: typeof stagedRaw.matchesLock === 'boolean' ? stagedRaw.matchesLock : null,
        }
      : null;

    const diffRaw = s.diff && typeof s.diff === 'object' ? asObj(s.diff) : null;
    const diffInner = diffRaw ? asObj(diffRaw.diff) : {};
    const diff: StagedSourceDiff | null = diffRaw
      ? {
          added: asNum(diffRaw.added, 0),
          removed: asNum(diffRaw.removed, 0),
          changed: asNum(diffRaw.changed, 0),
          unchanged: asNum(diffRaw.unchanged, 0),
          localOnly: asStrArray(diffRaw.localOnly),
          files: asBounded<StagedDiffFile>(diffRaw.files, (fRaw) => {
            const f = asObj(fRaw);
            const path = asStr(f.path);
            if (!path) return null;
            return {
              path,
              status: asStr(f.status) || 'M',
              addedLines: typeof f.addedLines === 'number' ? f.addedLines : null,
              removedLines: typeof f.removedLines === 'number' ? f.removedLines : null,
              binary: typeof f.binary === 'boolean' ? f.binary : null,
              tooLarge: typeof f.tooLarge === 'boolean' ? f.tooLarge : null,
            };
          }),
          diff: {
            lines: Array.isArray(diffInner.lines) ? diffInner.lines.map(asStr) : [],
            total: asNum(diffInner.total, 0),
            truncated: Boolean(diffInner.truncated),
          },
          treeCapped: typeof diffRaw.treeCapped === 'boolean' ? diffRaw.treeCapped : null,
          baseline: asOptStr(diffRaw.baseline),
        }
      : null;

    return {
      name,
      repo: asOptStr(s.repo),
      path: asOptStr(s.path),
      commit: asOptStr(s.commit),
      skillBlob: asOptStr(s.skillBlob),
      licence: asOptStr(s.licence),
      status: asOptStr(s.status),
      catalogGroups: asStrArray(s.catalogGroups),
      catalogCopy: asOptStr(s.catalogCopy),
      staged,
      diff,
    };
  });

  return {
    ok: o.ok !== false,
    error: asOptStr(o.error),
    lockPath: asOptStr(o.lockPath),
    lockError: asOptStr(o.lockError),
    lockVersion:
      typeof o.lockVersion === 'number' || typeof o.lockVersion === 'string'
        ? o.lockVersion
        : null,
    stageDir: asOptStr(o.stageDir),
    stagePresent: Boolean(o.stagePresent),
    stageError: asOptStr(o.stageError),
    skills,
    diffLinesTruncated: Boolean(o.diffLinesTruncated),
  };
}

/* -------------------------------------------------------------------------- */
/* Draft & Effective Skill Helpers                                            */
/* -------------------------------------------------------------------------- */

export function trimTrailingSlash(p: string): string {
  return p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
}

export function emptySkillsConfig(): SkillsConfig {
  return { version: 1 };
}

export function configFromSaved(saved: Record<string, unknown> | null): SkillsConfig {
  if (!saved) return emptySkillsConfig();
  return { ...saved, version: 1 } as SkillsConfig;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizeEntry(entry: ProjectEntry): ProjectEntry {
  const next: ProjectEntry = { ...entry };
  if (!next.groups?.length) delete next.groups;
  if (!next.skills?.length) delete next.skills;
  if (!next.exclude?.length) delete next.exclude;
  if (!next.overrides || Object.keys(next.overrides).length === 0) delete next.overrides;
  return next;
}

export function normalizeConfig(config: SkillsConfig): SkillsConfig {
  const { projects, groups, ...rest } = config;
  const next: SkillsConfig = { ...rest, version: 1 };
  const listedGroups = Object.entries(groups ?? {});
  if (listedGroups.length > 0) {
    next.groups = Object.fromEntries(listedGroups);
  }
  const listedProjects = Object.entries(projects ?? {});
  if (listedProjects.length > 0) {
    next.projects = Object.fromEntries(
      listedProjects.map(([path, entry]) => [path, normalizeEntry(entry)]),
    );
  }
  return next;
}

export function isDraftDirty(saved: SkillsConfig, draft: SkillsConfig): boolean {
  return canonical(normalizeConfig(saved)) !== canonical(normalizeConfig(draft));
}

export function countDraftChanges(saved: SkillsConfig, draft: SkillsConfig): number {
  const s = normalizeConfig(saved);
  const d = normalizeConfig(draft);
  let changes = 0;
  const groupNames = new Set([...Object.keys(s.groups ?? {}), ...Object.keys(d.groups ?? {})]);
  for (const name of groupNames) {
    if (canonical(s.groups?.[name]) !== canonical(d.groups?.[name])) changes += 1;
  }
  const projectPaths = new Set([...Object.keys(s.projects ?? {}), ...Object.keys(d.projects ?? {})]);
  for (const p of projectPaths) {
    if (canonical(s.projects?.[p]) !== canonical(d.projects?.[p])) changes += 1;
  }
  if (changes === 0 && isDraftDirty(s, d)) return 1;
  return changes;
}

function withEntry(
  config: SkillsConfig,
  path: string,
  update: (entry: ProjectEntry) => ProjectEntry,
): SkillsConfig {
  return {
    ...config,
    projects: {
      ...config.projects,
      [path]: normalizeEntry(update(config.projects?.[path] ?? {})),
    },
  };
}

export function enableProject(config: SkillsConfig, path: string): SkillsConfig {
  return withEntry(config, path, (entry) => entry);
}

export function disableProject(config: SkillsConfig, path: string): SkillsConfig {
  const { [path]: _removed, ...rest } = config.projects ?? {};
  return { ...config, projects: rest };
}

export function setProjectGroup(
  config: SkillsConfig,
  path: string,
  group: string,
  selected: boolean,
): SkillsConfig {
  return withEntry(config, path, (entry) => {
    const others = (entry.groups ?? []).filter((name) => name !== group);
    return { ...entry, groups: selected ? [...others, group] : others };
  });
}

export function setProjectSkillMode(
  config: SkillsConfig,
  path: string,
  skill: string,
  mode: OverrideMode,
  defaultMode: SkillMode | undefined,
): SkillsConfig {
  return withEntry(config, path, (entry) => {
    const { [skill]: _previous, ...others } = entry.overrides ?? {};
    const overrides = mode === defaultMode ? others : { ...others, [skill]: mode };
    return { ...entry, overrides };
  });
}

export function allSkillGroups(
  catalog: SkillsCatalog,
  config: SkillsConfig,
): Record<string, { skills: string[]; extends?: string | null; description?: string | null; isCustom: boolean }> {
  const out: Record<
    string,
    { skills: string[]; extends?: string | null; description?: string | null; isCustom: boolean }
  > = {};
  for (const [name, g] of Object.entries(catalog.groups)) {
    out[name] = { ...g, isCustom: false };
  }
  for (const [name, g] of Object.entries(config.groups ?? {})) {
    out[name] = {
      skills: g.skills,
      extends: g.extends ?? null,
      description: g.description ?? null,
      isCustom: true,
    };
  }
  return out;
}

export function groupMembers(
  name: string,
  groups: Record<string, { skills: string[]; extends?: string | null }>,
  seen: readonly string[] = [],
): Set<string> {
  const group = groups[name];
  if (!group || seen.includes(name)) return new Set();
  const members = new Set(group.skills);
  if (group.extends) {
    for (const skill of groupMembers(group.extends, groups, [...seen, name])) {
      members.add(skill);
    }
  }
  return members;
}

export function buildEffectiveSkillRows(
  catalog: SkillsCatalog,
  config: SkillsConfig,
  path: string,
  resolved: SkillsResolveProject | undefined,
): EffectiveSkillRow[] {
  const entry = config.projects?.[path];
  if (!entry) return [];
  const groups = allSkillGroups(catalog, config);
  const coreSet = new Set(catalog.globalCore);
  const modes = new Map<string, OverrideMode>();

  if (resolved?.skills?.items) {
    for (const item of resolved.skills.items) {
      modes.set(item.skill, item.mode);
    }
  } else {
    // Fallback local computation while resolve is in flight
    for (const s of catalog.globalCore) {
      modes.set(s, catalog.skills[s]?.defaultMode ?? 'auto');
    }
    for (const gName of entry.groups ?? []) {
      for (const s of groupMembers(gName, groups)) {
        modes.set(s, catalog.skills[s]?.defaultMode ?? 'auto');
      }
    }
    for (const s of entry.skills ?? []) {
      modes.set(s, catalog.skills[s]?.defaultMode ?? 'auto');
    }
    for (const [s, m] of Object.entries(entry.overrides ?? {})) {
      modes.set(s, m);
    }
  }

  for (const [skill, mode] of Object.entries(entry.overrides ?? {})) {
    if (mode === 'off') {
      modes.set(skill, 'off');
    }
  }

  return [...modes]
    .map(([skill, mode]): EffectiveSkillRow => {
      const via = (entry.groups ?? []).filter((name) => groupMembers(name, groups).has(skill));
      if (coreSet.has(skill)) via.unshift('core');
      if (entry.skills?.includes(skill)) via.push('extra');
      return {
        skill,
        mode,
        defaultMode: catalog.skills[skill]?.defaultMode,
        origin: catalog.skills[skill]?.origin ?? null,
        isGlobalCore: coreSet.has(skill),
        overridden: entry.overrides?.[skill] !== undefined,
        via,
      };
    })
    .sort((a, b) => a.skill.localeCompare(b.skill));
}

export function countSkillModes(rows: readonly EffectiveSkillRow[]): Record<OverrideMode, number> {
  const counts: Record<OverrideMode, number> = {
    auto: 0,
    'name-only': 0,
    'explicit-only': 0,
    off: 0,
  };
  for (const row of rows) counts[row.mode] += 1;
  return counts;
}

export function groupUsedBy(config: SkillsConfig, name: string): string[] {
  const projects = Object.entries(config.projects ?? {})
    .filter(([, entry]) => entry.groups?.includes(name))
    .map(([path]) => path);
  const groups = Object.entries(config.groups ?? {})
    .filter(([, group]) => group.extends === name)
    .map(([other]) => other);
  return [...projects, ...groups];
}

export function extendsGroup(
  groups: Record<string, { extends?: string | null }>,
  name: string,
  target: string,
): boolean {
  const seen = new Set<string>();
  for (let at = groups[name]?.extends; at && !seen.has(at); at = groups[at]?.extends) {
    if (at === target) return true;
    seen.add(at);
  }
  return false;
}

export function upsertGroup(config: SkillsConfig, name: string, group: CustomGroup): SkillsConfig {
  return { ...config, groups: { ...config.groups, [name]: group } };
}

export function deleteGroup(config: SkillsConfig, name: string): SkillsConfig {
  const { [name]: _removed, ...rest } = config.groups ?? {};
  return { ...config, groups: rest };
}

export function renameGroup(config: SkillsConfig, from: string, to: string): SkillsConfig {
  const groups = Object.fromEntries(
    Object.entries(config.groups ?? {}).map(([name, group]) => [
      name === from ? to : name,
      group.extends === from ? { ...group, extends: to } : group,
    ]),
  );
  const projects = Object.fromEntries(
    Object.entries(config.projects ?? {}).map(([path, entry]) => [
      path,
      entry.groups?.includes(from)
        ? { ...entry, groups: entry.groups.map((n) => (n === from ? to : n)) }
        : entry,
    ]),
  );
  return { ...config, groups, ...(config.projects ? { projects } : {}) };
}

export function affectedGlobalLocations(paths: string[]): string[] {
  const locations = new Set<string>();
  for (const p of paths) {
    const normalized = p.replace(/\\/g, '/');
    const marker = normalized.indexOf('/skills/');
    if (marker !== -1) {
      locations.add(normalized.slice(0, marker + '/skills'.length));
    } else {
      locations.add(normalized.slice(0, Math.max(normalized.lastIndexOf('/'), 1)));
    }
  }
  return [...locations].sort();
}
