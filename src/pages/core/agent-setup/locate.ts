import type { RepoSummary } from '@/rpc/types'
import { BACKEND_HOME_SUFFIX } from '@/rpc/aiSetupHelper'

export interface AiSetupBackend {
  /** Selector for the host's files and terminal RPCs (the backend home is an Orca folder project). */
  selector: string
  /** Absolute backend home on the host. */
  path: string
}

/** The Orca project that holds the ai-setup backend home (`…/.local/state/ai-setup/app`). */
export function findAiSetupBackend(repos: RepoSummary[]): AiSetupBackend | null {
  const found = repos.find((r) => typeof r.path === 'string' && r.path.replace(/\/+$/, '').endsWith(`/${BACKEND_HOME_SUFFIX}`))
  if (!found?.path) return null
  const path = found.path.replace(/\/+$/, '')
  return { selector: `path:${path}`, path }
}
