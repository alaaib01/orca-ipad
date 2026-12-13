import { create } from 'zustand'
import {
  AiSetupHelperClient,
  AiSetupHelperError,
  type AiSetupTarget,
  type HelperDeployState
} from '@/rpc/aiSetupHelper'
import type { Coverage, HelperStatus, Overview, RulesResult, RunResult } from './types'

export interface AgentSetupJob {
  id: number
  title: string
  running: boolean
  log: string
  result?: RunResult
  error?: string
  startedAt: number
  finishedAt?: number
}

interface AgentSetupState {
  target: AiSetupTarget | null
  client: AiSetupHelperClient | null
  deploy: HelperDeployState | null
  status: HelperStatus | null
  overview: Overview | null
  rules: RulesResult | null
  /** Enforcement scan of `scanPaths`; null before the first snapshot or on a backend without coverage. */
  coverage: Coverage | null
  /** Orca repo and worktree folders the coverage scan covers (set by the page). */
  scanPaths: string[]
  /** A repo the Repos tab should select next (set by other tabs, cleared by the Repos tab). */
  focusRepo: string | null
  loading: boolean
  error: string | null
  jobs: AgentSetupJob[]
  consoleOpen: boolean
  setTarget: (target: AiSetupTarget | null) => void
  setScanPaths: (paths: string[]) => void
  setFocusRepo: (path: string | null) => void
  refresh: (opts?: { quiet?: boolean }) => Promise<void>
  /** A short backend call; errors land in `error` and are rethrown. */
  call: <T>(op: string, params?: Record<string, unknown>) => Promise<T>
  /** Like `call`, but never sets the page banner (for callers that show the error themselves, e.g. the file editor). */
  callQuiet: <T>(op: string, params?: Record<string, unknown>) => Promise<T>
  /** A long backend call (installer, tests) shown in the console with live output. */
  runJob: (title: string, op: string, params?: Record<string, unknown>) => Promise<RunResult | null>
  /** Stops waiting for a running job; a request the host has not picked up yet is withdrawn. */
  cancelJob: (id: number) => void
  redeploy: () => Promise<void>
  setError: (error: string | null) => void
  setConsoleOpen: (open: boolean) => void
  clearJobs: () => void
}

let jobCounter = 0
/** Abort handles of running jobs, so the console can stop waiting for one. */
const jobControllers = new Map<number, AbortController>()

function message(err: unknown): string {
  if (err instanceof AiSetupHelperError) return err.message
  return err instanceof Error ? err.message : String(err)
}

export const useAgentSetupStore = create<AgentSetupState>((set, get) => ({
  target: null,
  client: null,
  deploy: null,
  status: null,
  overview: null,
  rules: null,
  coverage: null,
  scanPaths: [],
  focusRepo: null,
  loading: false,
  error: null,
  jobs: [],
  consoleOpen: false,

  setScanPaths: (paths) => {
    const current = get().scanPaths
    if (current.length === paths.length && current.every((p, i) => p === paths[i])) return
    set({ scanPaths: paths })
  },

  setFocusRepo: (focusRepo) => set({ focusRepo }),

  setTarget: (target) => {
    const current = get().target
    if (current?.selector === target?.selector && current?.root === target?.root) return
    set({
      target,
      client: target ? new AiSetupHelperClient(target) : null,
      deploy: null,
      status: null,
      overview: null,
      rules: null,
      coverage: null,
      error: null
    })
  },

  refresh: async (opts) => {
    const client = get().client
    if (!client) return
    if (!opts?.quiet) set({ loading: true, error: null })
    try {
      await client.ensureDeployed()
      const deploy = await client.deployState()
      // The page may have moved to another backend home meanwhile: never mix its state in.
      if (get().client !== client) return
      set({ deploy })
      const { status, overview, rules, coverage } = await client.call<{
        status: HelperStatus
        overview: Overview
        rules: RulesResult
        coverage?: Coverage | null
      }>('snapshot', { paths: get().scanPaths })
      if (get().client !== client) return
      set({ status, overview, rules, coverage: coverage ?? null, loading: false })
    } catch (err) {
      if (get().client !== client) return
      set({ loading: false, error: message(err) })
    }
  },

  call: async <T,>(op: string, params: Record<string, unknown> = {}) => {
    const client = get().client
    if (!client) throw new Error('Set up the ai-setup backend first.')
    try {
      return await client.call<T>(op, params)
    } catch (err) {
      if (get().client === client) set({ error: message(err) })
      throw err
    }
  },

  callQuiet: async <T,>(op: string, params: Record<string, unknown> = {}) => {
    const client = get().client
    if (!client) throw new Error('Set up the ai-setup backend first.')
    return client.call<T>(op, params)
  },

  runJob: async (title, op, params = {}) => {
    const client = get().client
    if (!client) return null
    const id = ++jobCounter
    const job: AgentSetupJob = { id, title, running: true, log: '', startedAt: Date.now() }
    const update = (patch: Partial<AgentSetupJob>) =>
      set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }))
    set((s) => ({ jobs: [job, ...s.jobs].slice(0, 20), consoleOpen: true }))
    const controller = new AbortController()
    jobControllers.set(id, controller)
    try {
      const result = await client.call<RunResult>(op, params, {
        timeoutMs: 25 * 60_000,
        onLog: (log) => update({ log }),
        signal: controller.signal
      })
      update({ running: false, result, log: result.output, finishedAt: Date.now() })
      return result
    } catch (err) {
      const cancelled = err instanceof AiSetupHelperError && err.code === 'aborted'
      update({
        running: false,
        error: cancelled
          ? 'Stopped waiting. A run the host had already started may still finish; refresh to see its effect.'
          : message(err),
        finishedAt: Date.now()
      })
      return null
    } finally {
      jobControllers.delete(id)
    }
  },

  cancelJob: (id) => {
    jobControllers.get(id)?.abort()
  },

  redeploy: async () => {
    const client = get().client
    if (!client) return
    try {
      await client.ensureDeployed(true)
      set({ deploy: await client.deployState() })
    } catch (err) {
      set({ error: message(err) })
    }
  },

  setError: (error) => set({ error }),
  setConsoleOpen: (consoleOpen) => set({ consoleOpen }),
  clearJobs: () => set((s) => ({ jobs: s.jobs.filter((j) => j.running) }))
}))
