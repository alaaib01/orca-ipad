import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ClipboardCopy, File, Folder, FolderOpen, Loader2, ShieldCheck } from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { filesApi, type FileEntry } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import { useAgentSetupStore } from '@/pages/core/agent-setup/useAgentSetupStore';
import { cn } from '@/components/ui';
import {
  APPROVAL_KINDS,
  READ_SERVICES,
  REASON_PRESETS,
  approvalProblem,
  buildApprovalLine,
  overridableRules,
  type ApprovalDraft,
  type ApprovalKind,
} from './approvalPhrases';

const fieldClass =
  'w-full h-7 px-2 rounded-[7px] bg-surface border border-border text-[11.5px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40';
const labelClass = 'text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground';

/** Browses one worktree on the host and returns an absolute file or folder path. */
function TargetBrowser({ root, onPick }: { root: string; onPick: (path: string) => void }) {
  const [rel, setRel] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setRel(''), [root]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    filesApi
      .readDir(root, rel)
      .then((list) => {
        if (cancelled) return;
        setEntries(
          [...list].sort((a, b) =>
            a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1
          )
        );
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Cannot read folder'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [root, rel]);

  const absolute = (relative: string) => (relative ? `${root.replace(/\/+$/, '')}/${relative}` : root);

  return (
    <div className="rounded-[9px] border border-border/70 bg-surface/50">
      <div className="flex items-center gap-1 px-2 py-1 border-b border-border/50 text-[10.5px]">
        <button
          type="button"
          disabled={!rel}
          onClick={() => setRel(rel.split('/').slice(0, -1).join('/'))}
          className="p-0.5 rounded hover:bg-muted disabled:opacity-40 cursor-pointer"
          title="Up"
        >
          <ArrowLeft className="w-3 h-3" />
        </button>
        <span className="flex-1 truncate font-mono text-muted-foreground">/{rel}</span>
        <button
          type="button"
          onClick={() => onPick(absolute(rel))}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-ai-action hover:bg-muted cursor-pointer"
        >
          <FolderOpen className="w-3 h-3" />
          Use folder
        </button>
      </div>
      <div className="max-h-36 overflow-y-auto orca-scroll py-0.5">
        {loading ? (
          <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" /> Loading…
          </div>
        ) : error ? (
          <div className="px-2 py-1.5 text-[11px] text-destructive break-words">{error}</div>
        ) : entries.length === 0 ? (
          <div className="px-2 py-1.5 text-[11px] text-muted-foreground">Empty folder</div>
        ) : (
          entries.map((e) => (
            <button
              key={e.relativePath}
              type="button"
              onClick={() => (e.isDirectory ? setRel(e.relativePath) : onPick(absolute(e.relativePath)))}
              className="w-full flex items-center gap-1.5 px-2 py-0.5 text-left text-[11px] hover:bg-muted/70 cursor-pointer"
            >
              {e.isDirectory ? (
                <Folder className="w-3 h-3 text-sky-400 shrink-0" />
              ) : (
                <File className="w-3 h-3 text-muted-foreground shrink-0" />
              )}
              <span className="truncate">{e.name}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/** Builds a USER-* approval line for the guard hooks and copies it, for pasting into an agent's prompt. */
export function ApprovalComposer() {
  const status = useConnectionStore((s) => s.status);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const liveRules = useAgentSetupStore((s) => s.rules?.rules);
  const rules = useMemo(() => overridableRules(liveRules), [liveRules]);

  const [draft, setDraft] = useState<ApprovalDraft>({
    kind: 'override',
    rule: '',
    target: '',
    token: '',
    service: READ_SERVICES[0],
    reason: '',
  });
  const [browseRoot, setBrowseRoot] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const update = useCallback((patch: Partial<ApprovalDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setCopied(false);
    setCopyError(null);
  }, []);

  const pathOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ path: string; label: string }> = [];
    const add = (path: string | undefined, label: string) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      out.push({ path, label });
    };
    repos.filter((r) => !r.hidden).forEach((r) => add(r.path, `Repo · ${r.displayName || r.name}`));
    worktrees
      .filter((w) => !w.archived && !w.isArchived)
      .forEach((w) => add(w.path, `Worktree · ${w.displayName || w.name}`));
    return out;
  }, [repos, worktrees]);

  const browseOptions = useMemo(() => {
    const paths = pathOptions.map((o) => o.path);
    return activeWorktreePath && !paths.includes(activeWorktreePath) ? [activeWorktreePath, ...paths] : paths;
  }, [pathOptions, activeWorktreePath]);

  const line = buildApprovalLine(draft);
  const problem = approvalProblem(draft);
  const presets = REASON_PRESETS[draft.kind];
  const needsReason = draft.kind !== 'approve-base';

  const generate = async () => {
    if (!line) return;
    const ok = await nativeBridge.copyText(line);
    nativeBridge.haptic(ok ? 'success' : 'warning');
    setCopied(ok);
    setCopyError(ok ? null : 'Clipboard is unavailable; select the line and copy it');
  };

  return (
    <>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <ShieldCheck className="w-3.5 h-3.5 text-ai-action" />
        <span>Approval Line</span>
      </div>

      <div className="space-y-1">
        <div className={labelClass}>Type</div>
        <select
          value={draft.kind}
          onChange={(e) => update({ kind: e.target.value as ApprovalKind })}
          className={fieldClass}
        >
          {APPROVAL_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
        <div className="text-[10.5px] text-muted-foreground">
          {APPROVAL_KINDS.find((k) => k.id === draft.kind)?.hint}
        </div>
      </div>

      {draft.kind === 'override' && (
        <>
          <div className="space-y-1">
            <div className={labelClass}>Rule</div>
            <select value={draft.rule} onChange={(e) => update({ rule: e.target.value })} className={fieldClass}>
              <option value="">Pick a rule…</option>
              {rules.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.summary.length > 48 ? `${r.summary.slice(0, 47)}…` : r.summary}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className={labelClass}>Target</span>
              <button
                type="button"
                disabled={status !== 'connected' || browseOptions.length === 0}
                onClick={() => setBrowseRoot((r) => (r ? null : browseOptions[0] ?? null))}
                className="inline-flex items-center gap-1 text-[10.5px] text-ai-action hover:underline disabled:opacity-40 cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" />
                {browseRoot ? 'Close browser' : 'Browse files'}
              </button>
            </div>
            <input
              value={draft.target}
              onChange={(e) => update({ target: e.target.value })}
              placeholder="Path or word from the block message"
              className={cn(fieldClass, 'font-mono')}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {pathOptions.length > 0 && (
              <select
                value=""
                onChange={(e) => e.target.value && update({ target: e.target.value })}
                className={fieldClass}
              >
                <option value="">Use a repo or worktree path…</option>
                {pathOptions.map((o) => (
                  <option key={o.path} value={o.path}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
            {browseRoot && (
              <>
                {browseOptions.length > 1 && (
                  <select value={browseRoot} onChange={(e) => setBrowseRoot(e.target.value)} className={fieldClass}>
                    {browseOptions.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                )}
                <TargetBrowser
                  root={browseRoot}
                  onPick={(path) => {
                    update({ target: path });
                    setBrowseRoot(null);
                  }}
                />
              </>
            )}
          </div>
        </>
      )}

      {draft.kind === 'approve-base' && (
        <div className="space-y-1">
          <div className={labelClass}>Token</div>
          <input
            value={draft.token}
            onChange={(e) => update({ token: e.target.value })}
            placeholder="8 hex characters, e.g. 3fa9c21b"
            maxLength={8}
            className={cn(fieldClass, 'font-mono')}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
      )}

      {draft.kind === 'allow-read' && (
        <div className="space-y-1">
          <div className={labelClass}>Service</div>
          <select value={draft.service} onChange={(e) => update({ service: e.target.value })} className={fieldClass}>
            {READ_SERVICES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}

      {needsReason && (
        <div className="space-y-1">
          <div className={labelClass}>Reason</div>
          <input
            value={draft.reason}
            onChange={(e) => update({ reason: e.target.value })}
            placeholder="Why you allow it"
            className={fieldClass}
          />
          {presets.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => update({ reason: p })}
                  className="px-1.5 py-0.5 rounded-full border border-border/70 bg-surface/60 text-[10.5px] text-foreground/80 hover:bg-muted cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="rounded-[9px] border border-border/70 bg-card/80 px-2 py-1.5 font-mono text-[10.5px] break-all select-text min-h-[28px]">
        {line ?? <span className="text-muted-foreground font-sans">{problem}</span>}
      </div>

      <button
        type="button"
        disabled={!line}
        onClick={() => void generate()}
        className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-ai-action text-white text-[11.5px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
        {copied ? 'Copied — paste it into the agent prompt' : 'Generate & copy'}
      </button>
      {copyError && <div className="text-[10.5px] text-destructive">{copyError}</div>}
      <div className="text-[10px] text-muted-foreground">
        Hooks accept the line only when you type or paste it yourself, alone on a line in the session.
      </div>
    </>
  );
}
