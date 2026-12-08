import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Edit3,
  Eye,
  GitBranch,
  Link2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Share2,
  User,
  X,
} from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, cn } from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { formatUpdatedAt } from '../plans/utils';
import {
  RECORD_KIND_BADGE,
  RECORD_TEXT_SCALES,
  formatRecordMarkdown,
  readRecordTextScale,
  recordKindLabel,
  recordStatusDot,
  saveRecordTextScale,
  worktreeDisplayName,
  type ForkPlanLinkRef,
  type ForkRecordDetail,
} from './types';

export interface RecordDocumentViewProps {
  record: ForkRecordDetail;
  linkedPlan: ForkPlanLinkRef | null;
  readOnly: boolean;
  busy: boolean;
  conflictMessage: string | null;
  onBackMobile: () => void;
  onOpenPlan: (plan: ForkPlanLinkRef) => void;
  onSaveBody: (record: ForkRecordDetail, nextBody: string) => Promise<boolean>;
  onToggleArchive: (record: ForkRecordDetail) => Promise<void>;
  onReloadLatest: () => Promise<void>;
  onDismissConflict: () => void;
}

export function RecordDocumentView({
  record,
  linkedPlan,
  readOnly,
  busy,
  conflictMessage,
  onBackMobile,
  onOpenPlan,
  onSaveBody,
  onToggleArchive,
  onReloadLatest,
  onDismissConflict,
}: RecordDocumentViewProps) {
  const [scale, setScale] = useState<number>(() => readRecordTextScale());
  const [showSource, setShowSource] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [editBase, setEditBase] = useState<ForkRecordDetail>(record);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  // Reset edit mode when switching to a different record
  useEffect(() => {
    setEditing(false);
    setDraft(record.body);
    setEditBase(record);
    setShowSource(false);
  }, [record.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const scaleIndex = RECORD_TEXT_SCALES.findIndex((s) => Math.abs(s - scale) < 0.01);
  const effectiveIndex = scaleIndex === -1 ? 2 : scaleIndex;

  const stepScale = (delta: -1 | 0 | 1) => {
    const nextIdx =
      delta === 0
        ? RECORD_TEXT_SCALES.indexOf(1)
        : Math.min(RECORD_TEXT_SCALES.length - 1, Math.max(0, effectiveIndex + delta));
    const next = RECORD_TEXT_SCALES[nextIdx] ?? 1;
    setScale(next);
    saveRecordTextScale(next);
  };

  const dirty = editing && draft !== editBase.body;

  const handleSave = async () => {
    if (!editing || !dirty || saving || readOnly) return;
    setSaving(true);
    try {
      const ok = await onSaveBody(editBase, draft);
      if (ok) {
        setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  // Cmd+S / Ctrl+S shortcut while editing
  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleCopyId = async () => {
    const ok = await nativeBridge.copyText(record.id);
    if (ok) {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1500);
    }
  };

  const handleCopyMarkdown = async () => {
    const md = formatRecordMarkdown(record, editing ? draft : record.body);
    const ok = await nativeBridge.copyText(md);
    if (ok) {
      nativeBridge.haptic('success');
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    }
  };

  const handleShare = async () => {
    const md = formatRecordMarkdown(record, editing ? draft : record.body);
    try {
      await nativeBridge.shareText(md, record.title);
    } catch {
      // User cancelled share sheet
    }
  };

  const worktreeName = worktreeDisplayName(record.worktreeId);
  const authorLabel = record.author?.agent || record.author?.kind || null;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-text">
      {/* Header & Metadata */}
      <div className="border-b border-border bg-sidebar/35 px-4 sm:px-6 py-3.5 space-y-3 shrink-0">
        {/* Title & Primary Badges */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onBackMobile}
                className="lg:hidden inline-flex items-center gap-1 text-xs text-muted-foreground hover-text-fg cursor-pointer mr-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Reports</span>
              </button>
              <h2 className="text-base font-semibold tracking-tight text-foreground break-words">
                {record.title}
              </h2>
              <Badge variant={RECORD_KIND_BADGE[record.kind] ?? 'neutral'}>
                {recordKindLabel(record.kind)}
              </Badge>
              <Badge variant="outline">
                <span className={cn('w-2 h-2 rounded-full', recordStatusDot(record.status))} />
                {record.status}
              </Badge>
              {record.archived && <Badge variant="warning">Archived</Badge>}
              {readOnly && (
                <Badge variant="warning">
                  <Lock className="w-3 h-3" />
                  Read-only
                </Badge>
              )}
            </div>

            {/* Metadata Chips Row */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
              {linkedPlan && (
                <button
                  type="button"
                  onClick={() => onOpenPlan(linkedPlan)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-ai-action/35 bg-ai-action/12 text-ai-action font-medium hover:bg-ai-action/20 transition-colors cursor-pointer"
                >
                  <Link2 className="w-3 h-3" />
                  <span className="max-w-[220px] truncate">Plan: {linkedPlan.title}</span>
                </button>
              )}
              {worktreeName && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-surface text-foreground/90">
                  <GitBranch className="w-3 h-3 text-muted-foreground" />
                  {worktreeName}
                </span>
              )}
              {authorLabel && (
                <span className="inline-flex items-center gap-1">
                  <User className="w-3 h-3" />
                  By {authorLabel}
                </span>
              )}
              {record.createdAt > 0 && (
                <span className="orca-tabular">Created {formatUpdatedAt(record.createdAt)}</span>
              )}
              {record.updatedAt > 0 && (
                <span className="orca-tabular">Updated {formatUpdatedAt(record.updatedAt)}</span>
              )}
              <button
                type="button"
                onClick={() => void handleCopyId()}
                className="inline-flex items-center gap-1 font-mono text-[10.5px] px-1.5 py-0.5 rounded border border-border bg-surface/60 hover-surface hover-text-fg cursor-pointer"
                title="Copy record ID"
              >
                {copiedId ? (
                  <Check className="w-3 h-3 text-success" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{record.id}</span>
              </button>
              <span className="orca-tabular">v{record.version}</span>
            </div>
          </div>
        </div>

        {/* Keywords */}
        {record.keywords.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {record.keywords.map((kw) => (
              <Badge key={kw} variant="neutral">
                {kw}
              </Badge>
            ))}
          </div>
        )}

        {/* Reading & Edit Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {!editing && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setShowSource((v) => !v)}
                icon={showSource ? <Eye className="w-3.5 h-3.5" /> : <Code2 className="w-3.5 h-3.5" />}
              >
                {showSource ? 'Preview' : 'Markdown Source'}
              </Button>
            )}

            {/* Zoom / Text Scale Controls (0.8x to 1.75x) */}
            <div className="inline-flex items-center rounded-lg border border-border bg-surface/80 overflow-hidden">
              <button
                type="button"
                disabled={effectiveIndex <= 0}
                onClick={() => stepScale(-1)}
                aria-label="Decrease text size"
                className="h-7 px-2 text-muted-foreground hover-surface hover-text-fg disabled:opacity-35 cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => stepScale(0)}
                title="Reset text zoom to 100%"
                className="h-7 px-2 text-[11px] font-medium text-foreground border-x border-border orca-tabular hover-surface cursor-pointer"
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                disabled={effectiveIndex >= RECORD_TEXT_SCALES.length - 1}
                onClick={() => stepScale(1)}
                aria-label="Increase text size"
                className="h-7 px-2 text-muted-foreground hover-surface hover-text-fg disabled:opacity-35 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => void handleCopyMarkdown()}
              icon={
                copiedMd ? (
                  <Check className="w-3.5 h-3.5 text-success" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )
              }
            >
              {copiedMd ? 'Copied MD' : 'Copy MD'}
            </Button>

            <Button
              size="xs"
              variant="outline"
              onClick={() => void handleShare()}
              icon={<Share2 className="w-3.5 h-3.5" />}
            >
              Share
            </Button>

            {!readOnly &&
              (editing ? (
                <>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setEditing(false);
                      setDraft(record.body);
                      onDismissConflict();
                    }}
                    icon={<RotateCcw className="w-3.5 h-3.5" />}
                  >
                    Discard
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    loading={saving}
                    disabled={!dirty}
                    onClick={() => void handleSave()}
                    icon={<Save className="w-3.5 h-3.5" />}
                  >
                    Save (⌘S)
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setEditBase(record);
                      setDraft(record.body);
                      setEditing(true);
                    }}
                    icon={<Edit3 className="w-3.5 h-3.5" />}
                  >
                    Edit
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    className={cn('ml-3', !record.archived && 'text-destructive hover:text-destructive')}
                    disabled={busy}
                    onClick={() => void onToggleArchive(record)}
                    icon={
                      record.archived ? (
                        <ArchiveRestore className="w-3.5 h-3.5" />
                      ) : (
                        <Archive className="w-3.5 h-3.5" />
                      )
                    }
                  >
                    {record.archived ? 'Unarchive' : 'Archive'}
                  </Button>
                </>
              ))}
          </div>
        </div>
      </div>

      {/* Version Conflict Banner */}
      {conflictMessage && (
        <div className="px-4 sm:px-6 pt-3 shrink-0">
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-warning/12 border border-warning/30 text-xs"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-foreground">Version conflict</p>
                <p className="text-muted-foreground break-words">{conflictMessage}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setEditing(false);
                  void onReloadLatest();
                }}
                icon={<RefreshCw className="w-3 h-3" />}
              >
                Reload latest
              </Button>
              <button
                type="button"
                onClick={onDismissConflict}
                aria-label="Dismiss conflict"
                className="p-1 text-muted-foreground hover-text-fg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Document Body Area */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-6">
        <div className="max-w-3xl mx-auto space-y-4">
          {/* Summary Callout */}
          {record.summary && (
            <div
              className="rounded-xl border border-border bg-surface/65 px-4 py-3 text-muted-foreground leading-relaxed whitespace-pre-wrap break-words"
              style={{ fontSize: `${Math.round(13 * scale)}px` }}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80 mb-1">
                Summary
              </div>
              {record.summary}
            </div>
          )}

          {/* Editor / Raw Source / Markdown Preview */}
          {editing ? (
            <div className="orca-card rounded-xl overflow-hidden flex flex-col">
              <div className="flex items-center justify-between px-3.5 py-2 border-b border-border bg-surface/60 text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">Editing Markdown Body</span>
                <span className="orca-tabular">
                  {dirty ? 'Unsaved changes · ⌘S to save' : 'No changes'}
                </span>
              </div>
              <MarkdownEditor
                value={draft}
                onChange={setDraft}
                disabled={saving}
                defaultMode="split"
                minHeightClass="min-h-[380px]"
                className="border-0 rounded-none"
                placeholder="Write markdown content (supports GFM, $$math$$, ```mermaid)…"
              />
            </div>
          ) : showSource ? (
            <div className="orca-card rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 border-b border-border bg-surface/60 text-[11px] font-medium text-muted-foreground">
                Markdown Source
              </div>
              <pre
                className="p-4 font-mono text-foreground whitespace-pre-wrap break-words overflow-x-auto orca-scroll leading-relaxed"
                style={{ fontSize: `${Math.round(12.5 * scale)}px` }}
              >
                {record.body || '(empty body)'}
              </pre>
            </div>
          ) : (
            <article
              className="orca-card rounded-xl p-5 sm:p-6"
              style={{ fontSize: `${Math.round(14 * scale)}px` }}
            >
              {record.body.trim() ? (
                <MarkdownView content={record.body} />
              ) : (
                <p className="text-muted-foreground italic">This record has no body.</p>
              )}
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
