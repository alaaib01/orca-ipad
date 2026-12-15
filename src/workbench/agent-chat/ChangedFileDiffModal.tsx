import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { gitApi } from '@/rpc'
import { DiffViewer } from '@/components/DiffViewer'
import { Button, ErrorBanner, LoadingState, Modal } from '@/components/ui'
import type { ProjectedChangedFile } from './journalProjection'

/** The path git expects: relative to the worktree root when the agent reported an absolute one. */
export function repoRelativePath(path: string, root: string | null): string {
  if (!root) return path
  const base = root.replace(/\/+$/, '')
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path
}

/**
 * What git says changed in one file the agent touched: the unstaged diff, else the staged one.
 * Previous / next step through the dock's files; Open file hands over to the editor.
 */
export function ChangedFileDiffModal({
  worktree,
  worktreeRoot,
  files,
  path,
  onSelect,
  onClose,
  onOpenFile
}: {
  worktree: string | null
  worktreeRoot: string | null
  files: ProjectedChangedFile[]
  path: string | null
  onSelect: (path: string) => void
  onClose: () => void
  onOpenFile: (path: string) => void
}) {
  const [diff, setDiff] = useState('')
  const [staged, setStaged] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!path) return
    if (!worktree) {
      setError('No worktree is connected for this chat.')
      setDiff('')
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    setDiff('')
    const rel = repoRelativePath(path, worktreeRoot)
    void (async () => {
      try {
        let res = await gitApi.diff(worktree, rel, false)
        let isStaged = false
        if (!res.patch.trim()) {
          const stagedRes = await gitApi.diff(worktree, rel, true)
          if (stagedRes.patch.trim()) {
            res = stagedRes
            isStaged = true
          }
        }
        if (cancelled) return
        setDiff(res.patch)
        setStaged(isStaged)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load diff')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [path, worktree, worktreeRoot])

  const index = path ? files.findIndex((f) => f.path === path) : -1

  return (
    <Modal
      open={path !== null}
      onClose={onClose}
      title={path ? path.split('/').slice(-2).join('/') : 'Diff'}
      subtitle={path ?? undefined}
      maxWidthClass="max-w-4xl"
      footer={
        <>
          <Button
            size="sm"
            variant="ghost"
            icon={<ChevronLeft className="w-3.5 h-3.5" />}
            disabled={index <= 0}
            onClick={() => onSelect(files[index - 1].path)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={index < 0 || index >= files.length - 1}
            onClick={() => onSelect(files[index + 1].path)}
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<ExternalLink className="w-3.5 h-3.5" />}
            onClick={() => path && onOpenFile(path)}
          >
            Open file
          </Button>
        </>
      }
    >
      <div className="h-[60vh] min-h-0 flex flex-col">
        {error && <ErrorBanner message={error} />}
        {loading ? (
          <LoadingState label="Loading diff…" />
        ) : !error && !diff.trim() ? (
          <p className="text-xs text-muted-foreground p-3">
            No uncommitted changes in this file. It may already be committed or reverted.
          </p>
        ) : (
          diff.trim() && <DiffViewer diff={diff} filePath={path ?? undefined} staged={staged} />
        )}
      </div>
    </Modal>
  )
}
