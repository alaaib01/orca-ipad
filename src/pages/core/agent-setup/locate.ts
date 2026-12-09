import type { RepoSummary, WorktreeSummary } from '@/rpc/types'

export interface AiSetupCandidate {
  worktreeId: string
  path: string
  label: string
  isMain: boolean
}

function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? path
}

/** Orca projects that are ai-setup checkouts (named ai-setup), main checkout first, then its worktrees. */
export function findAiSetupWorktrees(repos: RepoSummary[], worktrees: WorktreeSummary[]): AiSetupCandidate[] {
  const repoIds = new Set(
    repos
      .filter((r) => r.kind !== 'folder' && [r.name, r.displayName, baseName(r.path ?? '')].some((n) => n === 'ai-setup'))
      .map((r) => r.id)
  )
  return worktrees
    .filter((w) => repoIds.has(w.repoId) && w.workspaceKind !== 'folder-workspace' && !w.archived && !w.isArchived && w.path)
    .map((w) => {
      const isMain = Boolean(w.isMainWorktree ?? w.isMain)
      return { worktreeId: w.id, path: w.path, isMain, label: `${isMain ? 'main' : w.branch || w.name} · ${w.path}` }
    })
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.label.localeCompare(b.label))
}
