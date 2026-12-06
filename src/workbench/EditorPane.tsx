import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Columns2, FileCode2, RefreshCw, Share } from 'lucide-react';
import { useWorkbenchStore, type PaneTab } from '@/state';
import { filesApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { CodeViewer } from '@/components/CodeViewer';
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

export function EditorPane({ paneId, tab }: EditorPaneProps) {
  const updateTab = useWorkbenchStore((s) => s.updateTab);
  const filePath = tab.filePath;
  const isMarkdown = Boolean(filePath && /\.(md|mdx|markdown)$/i.test(filePath));

  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mdMode, setMdMode] = useState<'source' | 'split' | 'preview'>('source');

  const loadFile = useCallback(async () => {
    if (!filePath) return;
    setLoading(true);
    setError(null);
    try {
      const res = await filesApi.read(filePath);
      setContent(typeof res === 'string' ? res : res?.content ?? '');
      updateTab(paneId, tab.id, { dirty: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read remote file');
    } finally {
      setLoading(false);
    }
  }, [filePath, paneId, tab.id, updateTab]);

  useEffect(() => {
    void loadFile();
  }, [loadFile]);

  const handleSave = async (nextContent: string) => {
    if (!filePath) return;
    setSaving(true);
    setError(null);
    try {
      await filesApi.write(filePath, nextContent);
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
    void nativeBridge.shareText(content, filePath);
  };

  if (!filePath) {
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
      {/* Extra toolbar for Markdown preview + Reload + Share */}
      <div className="flex items-center justify-between gap-2 px-2.5 h-8 border-b border-border/70 bg-sidebar/60 shrink-0">
        <span className="font-mono text-[11px] text-muted-foreground truncate" title={filePath}>
          {filePath}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          {isMarkdown && (
            <SegmentedControl
              value={mdMode}
              onChange={setMdMode}
              size="sm"
              options={[
                { value: 'source', label: 'Source', icon: <FileCode2 className="w-3 h-3" /> },
                { value: 'split', label: 'Split', icon: <Columns2 className="w-3 h-3" /> },
                { value: 'preview', label: 'Preview', icon: <BookOpen className="w-3 h-3" /> },
              ]}
            />
          )}
          <IconButton label="Share file" size="xs" onClick={handleShare}>
            <Share className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton label="Reload file" size="xs" onClick={() => void loadFile()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </IconButton>
        </div>
      </div>

      {error && (
        <div className="p-2 shrink-0">
          <ErrorBanner message={error} onRetry={() => void loadFile()} onDismiss={() => setError(null)} />
        </div>
      )}

      {loading && !content ? (
        <LoadingState label="Loading remote file…" />
      ) : isMarkdown && mdMode === 'preview' ? (
        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 sm:p-8 max-w-4xl">
          <MarkdownView content={content} />
        </div>
      ) : isMarkdown && mdMode === 'split' ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="w-1/2 min-w-0 h-full border-r border-border">
            <CodeViewer
              content={content}
              filePath={filePath}
              editable
              saving={saving}
              onSave={handleSave}
            />
          </div>
          <div className="w-1/2 min-w-0 h-full overflow-y-auto orca-scroll p-5">
            <MarkdownView content={content} />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-hidden">
          <CodeViewer
            content={content}
            filePath={filePath}
            editable
            saving={saving}
            onSave={handleSave}
          />
        </div>
      )}
    </div>
  );
}
