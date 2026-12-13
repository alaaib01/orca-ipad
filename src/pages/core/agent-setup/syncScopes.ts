import { workspacesApi } from '@/rpc'
import { AiSetupHelperClient } from '@/rpc/aiSetupHelper'
import { findAiSetupBackend } from './locate'

/**
 * Registers the host's Orca projects in the scope map orca-util reads, so a project added in the app is
 * usable with `orca-util` without hand-editing `scopes.json`. Best effort: it never fails the caller.
 */
export async function syncProjectScopes(): Promise<void> {
  try {
    const repos = await workspacesApi.listRepos()
    const backend = findAiSetupBackend(repos)
    if (!backend) return
    const paths = repos
      .map((r) => r.path)
      .filter((p): p is string => typeof p === 'string' && p.startsWith('/') && p !== backend.path)
    const client = new AiSetupHelperClient({ selector: backend.selector, root: backend.path })
    if (!(await client.deployState()).upToDate) await client.ensureDeployed()
    await client.call('scopes.sync', { paths }, { timeoutMs: 30_000 })
  } catch {
    // The backend is not set up on this host yet; the Agent Setup page explains how to.
  }
}
