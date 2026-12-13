import React from 'react'
import { BookMarked, Database, FolderInput, Server } from 'lucide-react'
import { terminalApi, workspacesApi } from '@/rpc'
import {
  BACKEND_WORKSPACE_NAME,
  backendHomeFor,
  guessUserHome,
  makeHomeCommand,
  migrateCommand
} from '@/rpc/aiSetupHelper'
import { useConnectionStore, useWorkspaceStore } from '@/state'
import { Badge, Button, EmptyState, LoadingState, SegmentedControl } from '@/components/ui'
import { PageFrame } from '../PageShell'
import { AGENT_SETUP_TABS, loadAgentSetupTab, saveAgentSetupTab, type AgentSetupTab } from './agent-setup/AgentSetupTabs'
import { collectScanPaths } from './agent-setup/types'
import { CoverageTab } from './agent-setup/CoverageTab'
import { useAgentSetupStore } from './agent-setup/useAgentSetupStore'
import { JobConsole, inputClass } from './agent-setup/parts'
import { FileEditorModal } from './agent-setup/FileEditorModal'
import { OverviewTab } from './agent-setup/OverviewTab'
import { RuleSetsTab } from './agent-setup/RuleSetsTab'
import { SkillsTab } from './agent-setup/SkillsTab'
import { ReposTab } from './agent-setup/ReposTab'
import { RulesTab } from './agent-setup/RulesTab'
import { HooksTab } from './agent-setup/HooksTab'
import { PublishTab } from './agent-setup/PublishTab'
import { ActivityTab } from './agent-setup/ActivityTab'
import { HelperTab } from './agent-setup/HelperTab'
import { findAiSetupBackend } from './agent-setup/locate'

/**
 * Agent Setup: ai-setup (rule sets, docs, skills, repo assignments, hook rules, installation and releases) kept in
 * the host's agent-store Postgres database and managed through the ai-setup backend (src/rpc/aiSetupHelper.ts).
 * First run: set up the backend home, create the database tables once, import the old ai-setup folder.
 */
export function AgentSetupPage() {
  const connected = useConnectionStore((s) => s.status === 'connected')
  const repos = useWorkspaceStore((s) => s.repos)
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh)
  const target = useAgentSetupStore((s) => s.target)
  const status = useAgentSetupStore((s) => s.status)
  const loading = useAgentSetupStore((s) => s.loading)
  const error = useAgentSetupStore((s) => s.error)
  const setTarget = useAgentSetupStore((s) => s.setTarget)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const setError = useAgentSetupStore((s) => s.setError)
  const worktrees = useWorkspaceStore((s) => s.worktrees)
  const coverage = useAgentSetupStore((s) => s.coverage)
  const scanPaths = useAgentSetupStore((s) => s.scanPaths)
  const setScanPaths = useAgentSetupStore((s) => s.setScanPaths)
  const [tab, setTabState] = React.useState<AgentSetupTab>(loadAgentSetupTab)
  const setTab = React.useCallback((next: AgentSetupTab) => {
    setTabState(next)
    saveAgentSetupTab(next)
  }, [])
  const [openPath, setOpenPath] = React.useState<string | null>(null)
  const backend = React.useMemo(() => findAiSetupBackend(repos), [repos])
  const backendSelector = backend?.selector ?? null
  const backendPath = backend?.path ?? null

  React.useEffect(() => {
    setTarget(backendSelector && backendPath ? { selector: backendSelector, root: backendPath } : null)
  }, [backendSelector, backendPath, setTarget])

  // The folders the coverage scan covers: every Orca repo (not the backend home) and every live worktree.
  React.useEffect(() => {
    setScanPaths(collectScanPaths(repos, worktrees, backendPath))
  }, [repos, worktrees, backendPath, setScanPaths])

  // Declared after the scan-path effect, so the first refresh already carries the paths; a change of paths rescans.
  React.useEffect(() => {
    if (connected && target) void refresh({ quiet: Boolean(useAgentSetupStore.getState().status) })
  }, [connected, target, refresh, scanPaths])

  const store = status?.store
  const ready = Boolean(store?.migrated && store.imported && !store.error)
  const changes = store?.files.length ?? 0
  const attention = coverage?.summary.attention ?? 0
  const tabs = AGENT_SETUP_TABS.map((t) =>
    t.value === 'publish' && changes
      ? { ...t, badge: changes }
      : t.value === 'coverage' && attention > 0
        ? { ...t, badge: attention }
        : t
  )

  return (
    <div className="flex flex-col h-full min-h-0">
      <PageFrame
        title="Agent Setup"
        subtitle="Rules, skills, hooks and installs, kept in the agent-store database and managed from here"
        icon={<BookMarked className="w-4 h-4" />}
        loading={loading}
        error={error}
        onClearError={() => setError(null)}
        onRefresh={target ? () => void refresh() : undefined}
        actions={
          store?.release ? (
            <Badge variant="outline">
              {`release ${store.release.id}${store.installedRelease === store.release.id ? ' · installed' : ''}`}
            </Badge>
          ) : null
        }
        toolbar={
          target && status && ready ? (
            <div className="px-4 py-2 overflow-x-auto">
              <SegmentedControl size="sm" value={tab} onChange={setTab} options={tabs} />
            </div>
          ) : undefined
        }
      >
        <div className="orca-scroll h-full overflow-auto p-4">
          {!connected ? (
            <EmptyState title="Not connected" description="Connect to a Nexora host to manage its ai-setup." />
          ) : !backend ? (
            <SetupBackend onCreated={() => void refreshWorkspaces()} />
          ) : !status ? (
            loading ? (
              <LoadingState label="Starting the ai-setup backend on the host…" />
            ) : (
              <EmptyState
                title="The ai-setup backend did not answer"
                description="It runs with the host's python3 in a short-lived terminal. Check the error above, then retry."
                action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>}
              />
            )
          ) : store?.error ? (
            <StepCard icon={<Database className="w-4 h-4" />} title="The agent-store database is not reachable">
              <p className="text-xs text-muted-foreground">{store.error}</p>
              <p className="text-xs text-muted-foreground">
                The backend uses orca-util&apos;s connection settings and its credentials file
                (<code>~/.config/orca-agent-store/credentials.env</code>) and the host&apos;s <code>psql</code> client.
              </p>
              <Button size="sm" onClick={() => void refresh()}>Check again</Button>
            </StepCard>
          ) : !store?.migrated ? (
            <MigrateStep root={status.root} onDone={() => void refresh()} />
          ) : !store.imported ? (
            <ImportStep onDone={() => void refresh()} />
          ) : (
            <>
              {tab === 'overview' && <OverviewTab onOpen={setOpenPath} onNavigate={setTab} />}
              {tab === 'coverage' && <CoverageTab onNavigate={setTab} />}
              {tab === 'sets' && <RuleSetsTab onOpen={setOpenPath} />}
              {tab === 'skills' && <SkillsTab onOpen={setOpenPath} />}
              {tab === 'repos' && <ReposTab onNavigate={setTab} />}
              {tab === 'rules' && <RulesTab />}
              {tab === 'hooks' && <HooksTab onOpen={setOpenPath} />}
              {tab === 'publish' && <PublishTab />}
              {tab === 'activity' && <ActivityTab />}
              {tab === 'helper' && <HelperTab />}
            </>
          )}
        </div>
      </PageFrame>
      <JobConsole />
      <FileEditorModal path={openPath} onClose={() => setOpenPath(null)} />
    </div>
  )
}

function StepCard({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-xl mx-auto mt-10 space-y-3 rounded-2xl border border-border bg-card/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold">
        {icon} {title}
      </div>
      {children}
    </div>
  )
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Step 1: create the backend home on the host and add it to Orca as a folder project. */
function SetupBackend({ onCreated }: { onCreated: () => void }) {
  const repos = useWorkspaceStore((s) => s.repos)
  const worktrees = useWorkspaceStore((s) => s.worktrees)
  const guessed = guessUserHome([...repos.map((r) => r.path ?? ''), ...worktrees.map((w) => w.path ?? '')])
  const [path, setPath] = React.useState(guessed ? backendHomeFor(guessed) : '')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const anchor = worktrees.find((w) => w.path && w.workspaceKind !== 'folder-workspace' && !w.archived && !w.isArchived)

  const create = async () => {
    setBusy(true)
    setError(null)
    const home = path.replace(/\/+$/, '')
    try {
      if (anchor) {
        // Orca opens only existing folders: make the home with a one-line host command first.
        const info = await terminalApi.create({ worktree: `id:${anchor.id}`, title: 'ai-setup backend', command: makeHomeCommand(home) })
        const handle = info.handle ?? info.terminal ?? info.id ?? null
        await pause(1500)
        if (handle) void terminalApi.close(handle).catch(() => undefined)
      }
      let lastError: unknown = null
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await workspacesApi.addRepo(home, 'folder', BACKEND_WORKSPACE_NAME)
          onCreated()
          return
        } catch (err) {
          lastError = err
          await pause(1000)
        }
      }
      throw lastError
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <StepCard icon={<Server className="w-4 h-4" />} title="Set up the ai-setup backend">
      <p className="text-xs text-muted-foreground">
        ai-setup now lives in the host&apos;s agent-store database. A small backend runs on the host from this folder (inside the hook
        state folder, which agents cannot write). Nexora adds it as a folder project named “{BACKEND_WORKSPACE_NAME}” so the app can
        reach it.
      </p>
      <input className={inputClass} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/Users/me/.local/state/ai-setup/app" />
      {!anchor ? (
        <p className="text-xs text-warning-text">No project is open in Nexora to run the setup command from: create the folder on the host first.</p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <Button size="sm" variant="primary" loading={busy} disabled={!/^\/.+\/\.local\/state\/ai-setup\/app\/?$/.test(path)} onClick={() => void create()}>
        Set up backend
      </Button>
    </StepCard>
  )
}

/** Step 2: the one-time database setup, run by the user as the agent-store owner. */
function MigrateStep({ root, onDone }: { root: string; onDone: () => void }) {
  const command = migrateCommand(root)
  return (
    <StepCard icon={<Database className="w-4 h-4" />} title="Create the ai-setup tables (once)">
      <p className="text-xs text-muted-foreground">
        The backend reaches the agent-store database, but its tables do not exist yet. Creating tables needs the database owner, so run
        this once on the host (set the owner role, and <code>ORCA_UTIL_MIGRATE_PASSWORD</code> if it has one, the same as for
        <code> orca-util migrate</code>):
      </p>
      <pre className="whitespace-pre-wrap break-all rounded-lg bg-surface p-2 text-[11.5px] font-mono">{command}</pre>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(command).catch(() => undefined)}>
          Copy
        </Button>
        <Button size="sm" variant="primary" onClick={onDone}>
          Check again
        </Button>
      </div>
    </StepCard>
  )
}

/** Step 3: import the old ai-setup folder; into an empty store it becomes release 1. */
function ImportStep({ onDone }: { onDone: () => void }) {
  const call = useAgentSetupStore((s) => s.call)
  const [path, setPath] = React.useState('/Volumes/dev/ai-setup')
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState<string | null>(null)
  return (
    <StepCard icon={<FolderInput className="w-4 h-4" />} title="Import ai-setup into the database">
      <p className="text-xs text-muted-foreground">
        Copies the ai-setup folder (for a Git checkout: its tracked and staged files) into the database and publishes it as release 1.
        After that the folder is no longer used: you can install from the database, then delete the folder.
      </p>
      <input className={inputClass} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/abs/path/to/ai-setup" />
      {note ? <p className="text-xs text-warning-text">{note}</p> : null}
      <Button
        size="sm"
        variant="primary"
        loading={busy}
        disabled={!path.startsWith('/')}
        onClick={async () => {
          setBusy(true)
          setNote(null)
          try {
            const result = await call<{ imported: number; problems: string | null }>('store.import', { path: path.replace(/\/+$/, '') })
            if (result.problems) setNote(`Imported ${result.imported} files into the draft, but release 1 was not published: ${result.problems}`)
            onDone()
          } catch {
            // Banner shows the error.
          } finally {
            setBusy(false)
          }
        }}
      >
        Import
      </Button>
    </StepCard>
  )
}
