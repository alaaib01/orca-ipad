import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Columns2, FileCode2, RefreshCw, Share } from 'lucide-react';
import { useWorkbenchStore, type PaneTab } from '@/state';
import { filesApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { CodeViewer, requestedLine, requestedLineNonce } from '@/components/CodeViewer';
import { MarkdownView } from '@/components/MarkdownView';
import {
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  SegmentedControl,
} from '@/components/ui';

export interface EditorPaneProps {
  paneId: string;
  tab: PaneTab;
}

function resolveFileTarget(tab: PaneTab): {
  worktree?: string;
  relativePath?: string;
  displayPath?: string;
} {
  const worktree =
    tab.cwd || (tab.worktreeId ? `id:${tab.worktreeId}` : undefined);
  const explicitRel =
    typeof tab.metadata?.relativePath === 'string' && tab.metadata.relativePath.length > 0
      ? tab.metadata.relativePath
      : undefined;

  if (explicitRel) {
    return { worktree, relativePath: explicitRel, displayPath: explicitRel };
  }

  const rawPath = tab.filePath;
  if (!rawPath) return { worktree };

  if (tab.cwd) {
    const normalizedCwd = tab.cwd.replace(/\/+$/, '');
    if (rawPath.startsWith(`${normalizedCwd}/`)) {
      const rel = rawPath.slice(normalizedCwd.length + 1);
      return { worktree, relativePath: rel, displayPath: rel };
    }
  }

  if (!rawPath.startsWith('/') && worktree) {
    return { worktree, relativePath: rawPath, displayPath: rawPath };
  }

  return { worktree, displayPath: rawPath };
}

export function EditorPane({ paneId, tab }: EditorPaneProps) {
  const updateTab = useWorkbenchStore((s) => s.updateTab);
  const target = useMemo(() => resolveFileTarget(tab), [tab]);
  const displayPath = target.displayPath;
  const line = requestedLine(tab.metadata?.line);
  const lineRequest = requestedLineNonce(tab.metadata?.lineRequest);
  const isMarkdown = Boolean(
    displayPath && /\.(md|mdx|markdown)$/i.test(displayPath)
  );

  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mdMode, setMdMode] = useState<'source' | 'split' | 'preview'>('source');

  const loadFile = useCallback(async () => {
    if (!displayPath) return;
    setLoading(true);
    setError(null);
    try {
      const res =
        target.worktree && target.relativePath
          ? await filesApi.read(target.worktree, target.relativePath)
          : await filesApi.read(displayPath);
      setContent(typeof res === 'string' ? res : res?.content ?? '');
      updateTab(paneId, tab.id, { dirty: false });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to read remote file'
      );
    } finally {
      setLoading(false);
    }
  }, [displayPath, paneId, tab.id, target.relativePath, target.worktree, updateTab]);

  useEffect(() => {
    void loadFile();
  }, [loadFile]);

  const handleSave = async (nextContent: string) => {
    if (!displayPath) return;
    setSaving(true);
    setError(null);
    try {
      if (target.worktree && target.relativePath) {
        await filesApi.write(target.worktree, target.relativePath, nextContent);
      } else {
        await filesApi.write(displayPath, nextContent);
      }
      setContent(nextContent);
      updateTab(paneId, tab.id, { dirty: false });
      nativeBridge.haptic('success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save file');
    } finally {
      setSaving(false);
    }
  };

  const handleShare = () => {
    nativeBridge.haptic('light');
    void nativeBridge.shareText(content, displayPath);
  };

  if (!displayPath) {
    return (
      <div className="h-full flex items-center justify-center bg-editor-surface">
        <EmptyState
          icon={<FileCode2 className="w-5 h-5" />}
          title="No file open"
          description="Tap any file in the Right Inspector to view or edit it."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Compact File Context Bar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-border/80 bg-sidebar/80 shrink-0">
        <span
          className="font-mono text-[11px] text-muted-foreground truncate"
          title={displayPath}
        >
          {displayPath}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          {isMarkdown && (
            <SegmentedControl
              value={mdMode}
              onChange={setMdMode}
              size="sm"
              options={[
                {
                  value: 'source',
                  label: 'Source',
                  icon: <FileCode2 className="w-3 h-3" />,
                },
                {
                  value: 'split',
                  label: 'Split',
                  icon: <Columns2 className="w-3 h-3" />,
                },
                {
                  value: 'preview',
                  label: 'Preview',
                  icon: <BookOpen className="w-3 h-3" />,
                },
              ]}
            />
          )}
          <IconButton label="Share file" size="xs" onClick={handleShare}>
            <Share className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            label="Reload file"
            size="xs"
            onClick={() => void loadFile()}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
          </IconButton>
        </div>
      </div>

      {error && (
        <div className="p-2.5 shrink-0">
          <ErrorBanner
            message={error}
            onRetry={() => void loadFile()}
            onDismiss={() => setError(null)}
          />
        </div>
      )}

      {loading && !content ? (
        <LoadingState label="Loading remote file…" />
      ) : isMarkdown && mdMode === 'preview' ? (
        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-8 max-w-4xl">
          <MarkdownView content={content} />
        </div>
      ) : isMarkdown && mdMode === 'split' ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="w-1/2 min-w-0 h-full border-r border-border">
            <CodeViewer
              content={content}
              line={line}
              lineRequest={lineRequest}
              filePath={displayPath}
              editable
              saving={saving}
              onSave={handleSave}
            />
          </div>
          <div className="w-1/2 min-w-0 h-full overflow-y-auto orca-scroll overscroll-contain p-5">
            <MarkdownView content={content} />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-hidden">
          <CodeViewer
            content={content}
            line={line}
            lineRequest={lineRequest}
            filePath={displayPath}
            editable
            saving={saving}
            onSave={handleSave}
          />
        </div>
      )}
    </div>
  );
}
