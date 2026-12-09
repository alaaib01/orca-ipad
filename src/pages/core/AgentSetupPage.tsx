import React from 'react'
import { BookMarked, FolderPlus } from 'lucide-react'
import { workspacesApi } from '@/rpc'
import { useConnectionStore, useWorkspaceStore } from '@/state'
import { Badge, Button, EmptyState, LoadingState, SegmentedControl } from '@/components/ui'
import { PageFrame } from '../PageShell'
import { AGENT_SETUP_TABS, type AgentSetupTab } from './agent-setup/AgentSetupTabs'
import { storeTargetWorktree, storedTargetWorktree, useAgentSetupStore } from './agent-setup/useAgentSetupStore'
import { JobConsole, inputClass, selectClass } from './agent-setup/parts'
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
import { findAiSetupWorktrees } from './agent-setup/locate'

/**
 * Agent Setup: manage the host's ai-setup checkout (rule sets, docs, skills, repo assignments, hook rules,
 * installation and publishing) through the ai-setup host helper (src/rpc/aiSetupHelper.ts).
 */
export function AgentSetupPage() {
  const connected = useConnectionStore((s) => s.status === 'connected')
  const repos = useWorkspaceStore((s) => s.repos)
  const worktrees = useWorkspaceStore((s) => s.worktrees)
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh)
  const target = useAgentSetupStore((s) => s.target)
  const status = useAgentSetupStore((s) => s.status)
  const loading = useAgentSetupStore((s) => s.loading)
  const error = useAgentSetupStore((s) => s.error)
  const setTarget = useAgentSetupStore((s) => s.setTarget)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const setError = useAgentSetupStore((s) => s.setError)
  const [tab, setTab] = React.useState<AgentSetupTab>('overview')
  const [openPath, setOpenPath] = React.useState<string | null>(null)
  const [chosen, setChosen] = React.useState<string | null>(() => storedTargetWorktree())
  const candidates = React.useMemo(() => findAiSetupWorktrees(repos, worktrees), [repos, worktrees])
  const selected = candidates.find((c) => c.worktreeId === chosen) ?? candidates[0] ?? null
  const selectedId = selected?.worktreeId ?? null
  const selectedPath = selected?.path ?? null

  React.useEffect(() => {
    setTarget(selectedId && selectedPath ? { selector: `id:${selectedId}`, root: selectedPath } : null)
  }, [selectedId, selectedPath, setTarget])

  React.useEffect(() => {
    if (connected && target) void refresh()
  }, [connected, target, refresh])

  const changes = status?.git.files.length ?? 0
  const tabs = AGENT_SETUP_TABS.map((t) => (t.value === 'publish' && changes ? { ...t, badge: changes } : t))

  return (
    <div className="flex flex-col h-full min-h-0">
      <PageFrame
        title="Agent Setup"
        subtitle="Rules, skills, hooks and installs from ai-setup, managed on the host"
        icon={<BookMarked className="w-4 h-4" />}
        loading={loading}
        error={error}
        onClearError={() => setError(null)}
        onRefresh={target ? () => void refresh() : undefined}
        actions={
          candidates.length > 1 ? (
            <select
              className={`${selectClass} h-7`}
              aria-label="ai-setup checkout"
              value={selectedId ?? ''}
              onChange={(e) => {
                setChosen(e.target.value)
                storeTargetWorktree(e.target.value)
              }}
            >
              {candidates.map((c) => (
                <option key={c.worktreeId} value={c.worktreeId}>
                  {c.label}
                </option>
              ))}
            </select>
          ) : selected ? (
            <Badge variant="outline">{selected.label}</Badge>
          ) : null
        }
        toolbar={
          target && status ? (
            <div className="px-4 py-2 overflow-x-auto">
              <SegmentedControl size="sm" value={tab} onChange={setTab} options={tabs} />
            </div>
          ) : undefined
        }
      >
        <div className="orca-scroll h-full overflow-auto p-4">
          {!connected ? (
            <EmptyState title="Not connected" description="Connect to an Orca host to manage its ai-setup." />
          ) : !selected ? (
            <RegisterAiSetup onRegistered={() => void refreshWorkspaces()} />
          ) : !status ? (
            loading ? (
              <LoadingState label="Starting the ai-setup helper on the host…" />
            ) : (
              <EmptyState
                title="The ai-setup helper did not answer"
                description="The helper runs with the host's python3 in a short-lived terminal. Check the error above, then retry."
                action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>}
              />
            )
          ) : (
            <>
              {tab === 'overview' && <OverviewTab onOpen={setOpenPath} onNavigate={setTab} />}
              {tab === 'sets' && <RuleSetsTab onOpen={setOpenPath} />}
              {tab === 'skills' && <SkillsTab onOpen={setOpenPath} />}
              {tab === 'repos' && <ReposTab />}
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

function RegisterAiSetup({ onRegistered }: { onRegistered: () => void }) {
  const [path, setPath] = React.useState('/Volumes/dev/ai-setup')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  return (
    <div className="max-w-xl mx-auto mt-10 space-y-3 rounded-2xl border border-border bg-card/60 p-6">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <FolderPlus className="w-4 h-4" /> Add the ai-setup checkout
      </div>
      <p className="text-xs text-muted-foreground">
        Agent Setup works on the ai-setup Git checkout on the host. Add it as an Orca project once; the app then deploys its helper there.
      </p>
      <input className={inputClass} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/abs/path/to/ai-setup" />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <Button
        size="sm"
        variant="primary"
        loading={busy}
        disabled={!path.startsWith('/')}
        onClick={async () => {
          setBusy(true)
          setError(null)
          try {
            await workspacesApi.addRepo(path.replace(/\/+$/, ''), 'git')
            onRegistered()
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        Add project
      </Button>
    </div>
  )
}
