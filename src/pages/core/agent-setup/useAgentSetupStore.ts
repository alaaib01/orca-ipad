import { create } from 'zustand'
import {
  AiSetupHelperClient,
  AiSetupHelperError,
  type AiSetupTarget,
  type HelperDeployState
} from '@/rpc/aiSetupHelper'
import type { HelperStatus, Overview, RulesResult, RunResult } from './types'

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
  loading: boolean
  error: string | null
  jobs: AgentSetupJob[]
  consoleOpen: boolean
  setTarget: (target: AiSetupTarget | null) => void
  refresh: (opts?: { quiet?: boolean }) => Promise<void>
  /** A short backend call; errors land in `error` and are rethrown. */
  call: <T>(op: string, params?: Record<string, unknown>) => Promise<T>
  /** A long backend call (installer, tests) shown in the console with live output. */
  runJob: (title: string, op: string, params?: Record<string, unknown>) => Promise<RunResult | null>
  redeploy: () => Promise<void>
  setError: (error: string | null) => void
  setConsoleOpen: (open: boolean) => void
  clearJobs: () => void
}

let jobCounter = 0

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
  loading: false,
  error: null,
  jobs: [],
  consoleOpen: false,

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
      set({ deploy })
      const { status, overview, rules } = await client.call<{
        status: HelperStatus
        overview: Overview
        rules: RulesResult
      }>('snapshot')
      if (get().client !== client) return
      set({ status, overview, rules, loading: false })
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
      set({ error: message(err) })
      throw err
    }
  },

  runJob: async (title, op, params = {}) => {
    const client = get().client
    if (!client) return null
    const id = ++jobCounter
    const job: AgentSetupJob = { id, title, running: true, log: '', startedAt: Date.now() }
    const update = (patch: Partial<AgentSetupJob>) =>
      set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }))
    set((s) => ({ jobs: [job, ...s.jobs].slice(0, 20), consoleOpen: true }))
    try {
      const result = await client.call<RunResult>(op, params, {
        timeoutMs: 25 * 60_000,
        onLog: (log) => update({ log })
      })
      update({ running: false, result, log: result.output, finishedAt: Date.now() })
      return result
    } catch (err) {
      update({ running: false, error: message(err), finishedAt: Date.now() })
      return null
    }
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
