export type GitControlTabId =
  | 'changes'
  | 'graph'
  | 'branches'
  | 'worktrees'
  | 'stashes'
  | 'reflog'
  | 'conflicts'
  | 'reviews'
  | 'pipelines';

export type GitSequencerState = 'none' | 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect';

export interface GitRepoState {
  repoRoot: string;
  commonDir: string;
  branch: string | null;
  headHash: string | null;
  detached: boolean;
  ahead: number;
  behind: number;
  upstream: string | null;
  sequencer: GitSequencerState;
  mergeHead?: string;
  rebaseHeadName?: string;
  rebaseOnto?: string;
  hasConflicts: boolean;
  isEmpty: boolean;
  gitVersion: string;
}

export interface GitStatusFile {
  path: string;
  oldPath?: string;
  indexStatus: string;
  worktreeStatus: string;
  conflicted: boolean;
  untracked: boolean;
}

export interface GitWorkingStatus {
  staged: GitStatusFile[];
  unstaged: GitStatusFile[];
  untracked: GitStatusFile[];
  conflicted: GitStatusFile[];
  truncated: boolean;
}

export interface GitDiffPayload {
  diff: string;
  isImage: boolean;
  oldImageDataUrl?: string;
  newImageDataUrl?: string;
}

export interface PreCommitFinding {
  kind: string;
  severity: 'warning' | 'error' | string;
  file?: string;
  line?: number;
  message: string;
}

export interface GitRefBadge {
  name: string;
  kind: 'head' | 'local' | 'remote' | 'tag';
  current?: boolean;
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  authorTime: number;
  refs: GitRefBadge[];
}

export interface GitCommitFile {
  path: string;
  oldPath?: string;
  status: string;
  additions?: number;
  deletions?: number;
}

export interface GitCommitDetail {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  authorTime: number;
  committerName: string;
  committerEmail: string;
  committerTime: number;
  files: GitCommitFile[];
}

export interface GitRefEntry {
  name: string;
  fullName: string;
  kind: 'local' | 'remote' | 'tag';
  hash: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  current?: boolean;
  worktreePath?: string;
}

export interface GitWorktreeEntry {
  path: string;
  head: string;
  branch: string | null;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

export interface GitStashEntry {
  index: number;
  ref: string;
  message: string;
  date: string;
}

export interface GitReflogEntry {
  hash: string;
  shortHash: string;
  selector: string;
  action: string;
  subject: string;
  date: string;
}

export interface GitConflictReadResult {
  file: string;
  workingText: string;
  baseText: string;
  currentText: string;
  incomingText: string;
  diff3Text: string;
}

export interface ConflictHunk {
  id: number;
  currentLabel: string;
  incomingLabel: string;
  currentLines: string[];
  baseLines: string[];
  incomingLines: string[];
}

export type ConflictSegment =
  | { kind: 'common'; lines: string[] }
  | { kind: 'conflict'; hunk: ConflictHunk };

export type ForgeProvider = 'github' | 'gitlab' | 'bitbucket' | 'unknown';

export interface ForgeReviewSummary {
  id: string;
  number: number;
  provider: ForgeProvider;
  title: string;
  state: 'open' | 'merged' | 'closed' | string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  url: string;
  updatedAt: string;
  draft?: boolean;
  approvals?: number;
  repoPath: string;
}

export interface ForgeReviewComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  path?: string;
  line?: number;
}

export interface ForgeReviewDetail extends ForgeReviewSummary {
  body: string;
  comments: ForgeReviewComment[];
  diff: string;
}

export interface PipelineRunSummary {
  id: string;
  provider: ForgeProvider;
  name: string;
  branch: string;
  status: 'queued' | 'running' | 'success' | 'failed' | 'cancelled' | string;
  actor: string;
  trigger: string;
  durationSec?: number;
  url: string;
  createdAt: string;
}

export interface PipelineJobSummary {
  id: string;
  name: string;
  status: string;
  durationSec?: number;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function optStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function normalizePath(p: string): string {
  return p.replace(/[\\/]+$/, '');
}

export function pathBasename(p: string): string {
  const clean = normalizePath(p);
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function formatRelativeEpoch(epochSeconds: number): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return '';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - epochSeconds);
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 2_592_000) return `${Math.floor(diffSec / 86_400)}d ago`;
  return new Date(epochSeconds * 1000).toLocaleDateString();
}

export function formatRelativeIso(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return formatRelativeEpoch(Math.floor(ts / 1000));
}

export function formatDurationSec(sec: number | undefined): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '';
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function openExternalUrl(url: string): void {
  if (!url) return;
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    // ignore popup block
  }
}

export function normalizeRepoState(raw: unknown): GitRepoState | null {
  if (!isRec(raw)) return null;
  const seqRaw = str(raw.sequencer, 'none');
  const sequencer: GitSequencerState =
    seqRaw === 'merge' ||
    seqRaw === 'rebase' ||
    seqRaw === 'cherry-pick' ||
    seqRaw === 'revert' ||
    seqRaw === 'bisect'
      ? seqRaw
      : 'none';
  return {
    repoRoot: str(raw.repoRoot),
    commonDir: str(raw.commonDir),
    branch: typeof raw.branch === 'string' ? raw.branch : null,
    headHash: typeof raw.headHash === 'string' ? raw.headHash : null,
    detached: Boolean(raw.detached),
    ahead: num(raw.ahead, 0),
    behind: num(raw.behind, 0),
    upstream: typeof raw.upstream === 'string' ? raw.upstream : null,
    sequencer,
    mergeHead: optStr(raw.mergeHead),
    rebaseHeadName: optStr(raw.rebaseHeadName),
    rebaseOnto: optStr(raw.rebaseOnto),
    hasConflicts: Boolean(raw.hasConflicts),
    isEmpty: Boolean(raw.isEmpty),
    gitVersion: str(raw.gitVersion),
  };
}

function normalizeStatusFile(raw: unknown): GitStatusFile | null {
  if (!isRec(raw)) return null;
  const path = str(raw.path);
  if (!path) return null;
  return {
    path,
    oldPath: optStr(raw.oldPath),
    indexStatus: str(raw.indexStatus, ' '),
    worktreeStatus: str(raw.worktreeStatus, ' '),
    conflicted: Boolean(raw.conflicted),
    untracked: Boolean(raw.untracked),
  };
}

export function normalizeWorkingStatus(raw: unknown): GitWorkingStatus {
  if (!isRec(raw)) {
    return { staged: [], unstaged: [], untracked: [], conflicted: [], truncated: false };
  }
  const mapList = (v: unknown) =>
    Array.isArray(v) ? v.map(normalizeStatusFile).filter((x): x is GitStatusFile => x !== null) : [];
  return {
    staged: mapList(raw.staged),
    unstaged: mapList(raw.unstaged),
    untracked: mapList(raw.untracked),
    conflicted: mapList(raw.conflicted),
    truncated: Boolean(raw.truncated),
  };
}

export function normalizeDiffPayload(raw: unknown): GitDiffPayload {
  if (typeof raw === 'string') return { diff: raw, isImage: false };
  if (!isRec(raw)) return { diff: '', isImage: false };
  return {
    diff: str(raw.diff ?? raw.patch),
    isImage: Boolean(raw.isImage),
    oldImageDataUrl: optStr(raw.oldImageDataUrl),
    newImageDataUrl: optStr(raw.newImageDataUrl),
  };
}

export function normalizeCommitsResponse(raw: unknown): {
  commits: GitCommitSummary[];
  hasMore: boolean;
} {
  if (!isRec(raw)) return { commits: [], hasMore: false };
  const list = Array.isArray(raw.commits) ? raw.commits : [];
  const commits: GitCommitSummary[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const hash = str(item.hash);
    if (!hash) continue;
    const refsRaw = Array.isArray(item.refs) ? item.refs : [];
    const refs: GitRefBadge[] = [];
    for (const r of refsRaw) {
      if (isRec(r) && typeof r.name === 'string') {
        const k = str(r.kind, 'local');
        refs.push({
          name: r.name,
          kind: k === 'head' || k === 'remote' || k === 'tag' ? k : 'local',
          current: Boolean(r.current),
        });
      } else if (typeof r === 'string' && r.trim()) {
        refs.push({ name: r.trim(), kind: 'local' });
      }
    }
    commits.push({
      hash,
      shortHash: str(item.shortHash, hash.slice(0, 7)),
      parents: Array.isArray(item.parents) ? item.parents.filter((p): p is string => typeof p === 'string') : [],
      subject: str(item.subject),
      body: str(item.body),
      authorName: str(item.authorName, 'Unknown'),
      authorEmail: str(item.authorEmail),
      authorTime: num(item.authorTime, 0),
      refs,
    });
  }
  return { commits, hasMore: Boolean(raw.hasMore) };
}

export function normalizeCommitDetail(raw: unknown): GitCommitDetail | null {
  if (!isRec(raw)) return null;
  const hash = str(raw.hash);
  if (!hash) return null;
  const filesRaw = Array.isArray(raw.files) ? raw.files : [];
  const files: GitCommitFile[] = [];
  for (const f of filesRaw) {
    if (!isRec(f)) continue;
    const path = str(f.path);
    if (!path) continue;
    files.push({
      path,
      oldPath: optStr(f.oldPath),
      status: str(f.status, 'M'),
      additions: typeof f.additions === 'number' ? f.additions : undefined,
      deletions: typeof f.deletions === 'number' ? f.deletions : undefined,
    });
  }
  return {
    hash,
    shortHash: str(raw.shortHash, hash.slice(0, 7)),
    parents: Array.isArray(raw.parents) ? raw.parents.filter((p): p is string => typeof p === 'string') : [],
    subject: str(raw.subject),
    body: str(raw.body),
    authorName: str(raw.authorName, 'Unknown'),
    authorEmail: str(raw.authorEmail),
    authorTime: num(raw.authorTime, 0),
    committerName: str(raw.committerName),
    committerEmail: str(raw.committerEmail),
    committerTime: num(raw.committerTime, 0),
    files,
  };
}

export function normalizeRefs(raw: unknown): GitRefEntry[] {
  const list = isRec(raw) && Array.isArray(raw.refs) ? raw.refs : Array.isArray(raw) ? raw : [];
  const refs: GitRefEntry[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const name = str(item.name);
    if (!name) continue;
    const kindRaw = str(item.kind, 'local');
    const kind: GitRefEntry['kind'] =
      kindRaw === 'remote' || kindRaw === 'tag' ? kindRaw : 'local';
    refs.push({
      name,
      fullName: str(item.fullName, name),
      kind,
      hash: str(item.hash),
      upstream: optStr(item.upstream),
      ahead: typeof item.ahead === 'number' ? item.ahead : undefined,
      behind: typeof item.behind === 'number' ? item.behind : undefined,
      current: Boolean(item.current),
      worktreePath: optStr(item.worktreePath),
    });
  }
  return refs;
}

export function normalizeWorktrees(raw: unknown): GitWorktreeEntry[] {
  const list =
    isRec(raw) && Array.isArray(raw.worktrees) ? raw.worktrees : Array.isArray(raw) ? raw : [];
  const out: GitWorktreeEntry[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const path = str(item.path);
    if (!path) continue;
    out.push({
      path,
      head: str(item.head),
      branch: typeof item.branch === 'string' && item.branch.trim() ? item.branch : null,
      bare: Boolean(item.bare),
      locked: Boolean(item.locked),
      prunable: Boolean(item.prunable),
    });
  }
  return out;
}

export function normalizeStashes(raw: unknown): GitStashEntry[] {
  const list =
    isRec(raw) && Array.isArray(raw.stashes) ? raw.stashes : Array.isArray(raw) ? raw : [];
  const out: GitStashEntry[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!isRec(item)) continue;
    out.push({
      index: typeof item.index === 'number' ? item.index : i,
      ref: str(item.ref, `stash@{${i}}`),
      message: str(item.message ?? item.subject, '(no message)'),
      date: str(item.date),
    });
  }
  return out;
}

export function normalizeReflog(raw: unknown): GitReflogEntry[] {
  const list =
    isRec(raw) && Array.isArray(raw.entries) ? raw.entries : Array.isArray(raw) ? raw : [];
  const out: GitReflogEntry[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const hash = str(item.hash);
    const shortHash = str(item.shortHash, hash.slice(0, 7));
    if (!hash && !shortHash) continue;
    out.push({
      hash: hash || shortHash,
      shortHash: shortHash || hash.slice(0, 7),
      selector: str(item.selector),
      action: str(item.action),
      subject: str(item.subject ?? item.message),
      date: str(item.date),
    });
  }
  return out;
}

export function normalizeConflictRead(raw: unknown, fallbackFile: string): GitConflictReadResult {
  if (!isRec(raw)) {
    return {
      file: fallbackFile,
      workingText: '',
      baseText: '',
      currentText: '',
      incomingText: '',
      diff3Text: '',
    };
  }
  return {
    file: str(raw.file, fallbackFile),
    workingText: str(raw.workingText),
    baseText: str(raw.baseText),
    currentText: str(raw.currentText),
    incomingText: str(raw.incomingText),
    diff3Text: str(raw.diff3Text),
  };
}

export function parseConflictMarkers(text: string): {
  segments: ConflictSegment[];
  hunks: ConflictHunk[];
} {
  const lines = text.split('\n');
  const segments: ConflictSegment[] = [];
  const hunks: ConflictHunk[] = [];
  let commonBuf: string[] = [];
  let i = 0;
  let nextId = 1;

  const flushCommon = () => {
    if (commonBuf.length > 0) {
      segments.push({ kind: 'common', lines: commonBuf });
      commonBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.startsWith('<<<<<<<')) {
      commonBuf.push(line);
      i += 1;
      continue;
    }

    flushCommon();
    const currentLabel = line.slice(7).trim() || 'HEAD';
    const currentLines: string[] = [];
    const baseLines: string[] = [];
    const incomingLines: string[] = [];
    let incomingLabel = 'incoming';
    let section: 'current' | 'base' | 'incoming' = 'current';
    i += 1;

    while (i < lines.length) {
      const cur = lines[i]!;
      if (cur.startsWith('|||||||')) {
        section = 'base';
      } else if (cur.startsWith('=======')) {
        section = 'incoming';
      } else if (cur.startsWith('>>>>>>>')) {
        incomingLabel = cur.slice(7).trim() || 'incoming';
        i += 1;
        break;
      } else if (section === 'current') {
        currentLines.push(cur);
      } else if (section === 'base') {
        baseLines.push(cur);
      } else {
        incomingLines.push(cur);
      }
      i += 1;
    }

    const hunk: ConflictHunk = {
      id: nextId++,
      currentLabel,
      incomingLabel,
      currentLines,
      baseLines,
      incomingLines,
    };
    hunks.push(hunk);
    segments.push({ kind: 'conflict', hunk });
  }

  flushCommon();
  return { segments, hunks };
}

export function buildResolvedConflictText(
  segments: readonly ConflictSegment[],
  choices: ReadonlyMap<number, 'current' | 'incoming' | 'both'>,
): string {
  const out: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'common') {
      out.push(...seg.lines);
      continue;
    }
    const choice = choices.get(seg.hunk.id);
    if (choice === 'current') {
      out.push(...seg.hunk.currentLines);
    } else if (choice === 'incoming') {
      out.push(...seg.hunk.incomingLines);
    } else if (choice === 'both') {
      out.push(...seg.hunk.currentLines, ...seg.hunk.incomingLines);
    } else {
      out.push(
        `<<<<<<< ${seg.hunk.currentLabel}`,
        ...seg.hunk.currentLines,
        '=======',
        ...seg.hunk.incomingLines,
        `>>>>>>> ${seg.hunk.incomingLabel}`,
      );
    }
  }
  return out.join('\n');
}

export function normalizeReviewSummary(raw: unknown): ForgeReviewSummary | null {
  if (!isRec(raw)) return null;
  const number = num(raw.number, -1);
  if (number < 0) return null;
  const provRaw = str(raw.provider, 'unknown');
  const provider: ForgeProvider =
    provRaw === 'github' || provRaw === 'gitlab' || provRaw === 'bitbucket' ? provRaw : 'unknown';
  return {
    id: str(raw.id, String(number)),
    number,
    provider,
    title: str(raw.title, `Review #${number}`),
    state: str(raw.state, 'open'),
    author: str(raw.author, 'unknown'),
    sourceBranch: str(raw.sourceBranch ?? raw.headRefName),
    targetBranch: str(raw.targetBranch ?? raw.baseRefName),
    url: str(raw.url),
    updatedAt: str(raw.updatedAt),
    draft: Boolean(raw.draft),
    approvals: typeof raw.approvals === 'number' ? raw.approvals : undefined,
    repoPath: str(raw.repoPath),
  };
}

export function normalizeReviewDetail(raw: unknown): ForgeReviewDetail | null {
  const summary = normalizeReviewSummary(raw);
  if (!summary || !isRec(raw)) return null;
  const commentsRaw = Array.isArray(raw.comments) ? raw.comments : [];
  const comments: ForgeReviewComment[] = [];
  for (let i = 0; i < commentsRaw.length; i++) {
    const c = commentsRaw[i];
    if (!isRec(c)) continue;
    comments.push({
      id: str(c.id, `comment-${i}`),
      author: str(c.author, 'unknown'),
      body: str(c.body),
      createdAt: str(c.createdAt),
      path: optStr(c.path),
      line: typeof c.line === 'number' ? c.line : undefined,
    });
  }
  return {
    ...summary,
    body: str(raw.body),
    comments,
    diff: str(raw.diff),
  };
}

export function normalizePipelineRuns(raw: unknown): {
  provider: ForgeProvider;
  runs: PipelineRunSummary[];
} {
  const provRaw = isRec(raw) ? str(raw.provider, 'unknown') : 'unknown';
  const provider: ForgeProvider =
    provRaw === 'github' || provRaw === 'gitlab' || provRaw === 'bitbucket' ? provRaw : 'unknown';
  const list =
    isRec(raw) && Array.isArray(raw.runs) ? raw.runs : Array.isArray(raw) ? raw : [];
  const runs: PipelineRunSummary[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const id = str(item.id);
    if (!id) continue;
    runs.push({
      id,
      provider,
      name: str(item.name ?? item.workflow, `Run #${id}`),
      branch: str(item.branch),
      status: str(item.status ?? item.conclusion, 'unknown'),
      actor: str(item.actor, 'unknown'),
      trigger: str(item.trigger),
      durationSec: typeof item.durationSec === 'number' ? item.durationSec : undefined,
      url: str(item.url),
      createdAt: str(item.createdAt),
    });
  }
  return { provider, runs };
}

export function normalizePipelineJobs(raw: unknown): PipelineJobSummary[] {
  const list =
    isRec(raw) && Array.isArray(raw.jobs) ? raw.jobs : Array.isArray(raw) ? raw : [];
  const jobs: PipelineJobSummary[] = [];
  for (const item of list) {
    if (!isRec(item)) continue;
    const id = str(item.id);
    if (!id) continue;
    jobs.push({
      id,
      name: str(item.name, `Job ${id}`),
      status: str(item.status, 'unknown'),
      durationSec: typeof item.durationSec === 'number' ? item.durationSec : undefined,
    });
  }
  return jobs;
}
