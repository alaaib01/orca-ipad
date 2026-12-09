# Orca Feature Parity Checklist (`orca-new` → `orca-ipad`)

Complete inventory of features discovered in `/Volumes/dev/orca-new` (upstream core + private fork + iPad-native capabilities) and their implementation status in **Orca for iPad**.

---

## 1. Remote Execution, Connection & Security

- [x] Single remote host architecture (Orca Desktop or headless `orcad` / `orca serve`)
- [x] `orca://pair?code=<base64url>` pairing URL & bare base64 code parser
- [x] Direct WebSocket host connection (`ws://` / `wss://`, LAN, Tailscale, localhost)
- [x] **E2EE v2** (`orca-mobile-e2ee/v2`: X25519 + 32-byte nonces + HKDF-SHA256 transcript binding + `xsalsa20-poly1305` / `aes-256-gcm`)
- [x] **JSON-RPC v3** unary requests, streaming subscriptions, and capability negotiation
- [x] **Binary TerminalStreamFrame v1** (`0x74`, v1, 16-byte LE header, all 20 opcodes)
- [x] Heartbeat keepalive (15s) and live latency indicator
- [x] Automatic reconnect with jittered exponential backoff (respecting manual disconnect)
- [x] Foreground lifecycle verification & automatic remote terminal recovery
- [x] Persistent remote sessions surviving iPad disconnection and app suspension
- [x] iOS Keychain credential storage (`KeychainStore.swift`, main-frame `orca-ipad://app` origin restricted)
- [ ] QR code camera scanner for pairing URLs
- [ ] Cloud Relay transport (`cloud/apps/relay`) for remote access outside LAN/VPN

---

## 2. Native iPadOS & macOS Apps + Workstation UX

- [x] Native SwiftUI + `WKWebView` **iPadOS 17+** (`OrcaIPad`) and **macOS 14+** (`OrcaMac` → `Orca.app`) targets sharing one codebase and `WebBundle` in `ios/OrcaIPad.xcodeproj`
- [x] Platform-aware `nativeBridge` (`isNativeMac`, `isNativeApp`, `platform`): native `NSPasteboard`/`NSSharingServicePicker`/`NSHapticFeedbackManager`/`NSApplication` menu bar on macOS, `UIPasteboard`/`UIActivityViewController`/haptics on iPadOS, and automatic hiding of the touch-only terminal accessory bar on macOS
- [x] Secure custom URL scheme (`orca-ipad://app/`) via `WKURLSchemeHandler` with path-traversal protection
- [x] Adaptive 3-tier iPad layout (Compact/Portrait/Slide Over `<=768px`, Standard 11"/mini Landscape `769–1199px`, iPad Pro 13" Landscape `>=1200px`)
- [x] Split View, Slide Over, and Stage Manager support (`UIRequiresFullScreen = false`, all 4 orientations)
- [x] Recursive horizontal & vertical split-pane workbench with touch/pointer-resizable dividers
- [x] **Nexora** brand identity & app icon (`Nexora.png` → iPadOS/macOS `AppIcon.appiconset` + `public/nexora-icon.png` + `OrcaLogo`): neutral monochrome Light & Dark themes, `Geist` + `SF Mono` + `Orca Nerd Font Symbols`, semantic agent & git-lane colors
- [x] Hardware keyboard shortcuts (`⌘K`, `⌘T`, `⌘\`, `⌘B`, `⌘I`, `⌘⇧F`, `⌘1–5`, `⌘S`)
- [x] Spotlight-style Command Palette (`⌘K`) across actions, worktrees, core views, and fork pages
- [x] Native iPadOS Haptics (`UIImpactFeedbackGenerator` / `UINotificationFeedbackGenerator`)
- [x] Native iPadOS Share Sheet export (`UIActivityViewController`)
- [x] Touch-safe hover guards (`@media (hover: hover)`) and safe-area / `keyboardLayoutGuide` avoidance
- [ ] Multiple simultaneous iPadOS app windows (multi-scene)
- [x] Native APNs push notifications via local fork push gateway (`PushNotificationManager.swift`, `OrcaIPad.entitlements`, `fork.ipad.push.*` + `notifications.registerPush` fallback, tap-to-worktree routing, Settings → Push Notifications)
- [ ] Native PDF export bridge (`IpadPdfExportBridge`)

---

## 3. Terminals & Workbench Panes

- [x] Interactive remote PTY terminals (`@xterm/xterm` + Fit + Unicode11 + WebLinks + WebGL fallback)
- [x] iPad Terminal Touch Accessory Bar (`Paste`, `Esc`, `Tab`, sticky one-shot `Ctrl`/`Alt`, arrow keys, `⌫`, `⏎`, `^C`/`^D`/`^Z`, `Clear`, `Font -/+`, `Hide Keyboard`)
- [x] **Per-Worktree Live Host Session Sync**: Switching worktrees automatically syncs all open remote host terminals, agent terminals, structured agent chats, and file/diff tabs via `session.tabs.subscribe` + `terminal.list` + `agentSession.subscribeStatus` (with in-place reconciliation, sleeping tab wake via `session.tabs.activate`, live sidebar session counts via `session.tabs.listAll`, and 1-tap Refresh Sync). Tabs the user closes stay closed: their host identities (`dismissedHostKeys`) persist per worktree in localStorage (`orca:workbench-dismissed-host-keys:v1`, at most 200 keys × 100 worktrees), so a reload does not resurrect them; reopening the tab or Restore clears them
- [x] **Agent Terminal (TUI Agents in Remote PTYs)**: Unified `agent.launch` (`surface: 'terminal'`) + `terminal.createAgentSession` + legacy fallback, `preflight.installedAgents` / `settings.getAgentLaunch` host discovery, Agent Terminal Launcher modal (connected providers with live account/plan badges, searchable model catalog picker, stepped **Reasoning Effort slider**, rich **Mode & Permissions dropdown**, initial prompt Auto-submit/Draft `--prefill`, extra CLI flags, Split Right), Attach to Running Host Terminals (`terminal.list` preview + kill PTY), live `terminal.agentStatus` badge, inline Rename (`terminal.rename`), Restart, Reset Input Modes, Quick Commands, AI Vault resume in terminal (`terminal.ensureAgentSession`), Continue in Agent Chat, and fixed folder-workspace (`id:folder:<id>`) & `__floating__` selectors
- [x] **Unified AI Provider, Model & Reasoning Effort Popover + Mode Dropdown (`aiCatalogStore` + `AiRunConfigPicker`)**: Shared host-backed provider & model catalog (`accounts.list` + `preflight.installedAgents` + `agentSession.agents` + `agentSession.modelCatalog` with `waitForListing: true`, disabled providers shown greyed with a reason (not hidden), fast-mode variants filtered out, effort levels derived only from the selected model's host `efforts` (`deriveEffortState` in `src/state/effortDerivation.ts`: hidden when empty or `effortsKnown: false`, host `defaultEffort` honored, no hardcoded levels), search with Arrow/Enter/Escape keyboard navigation, Retry on empty/unavailable catalogs, 36-44px touch targets, and canonical `orca-new` `{ value, label }` effort + `chatEfforts` parsing) powering a single unified portaled **Provider · Model · Effort** popover (with stepped **Reasoning Effort slider** inside the popover) and per-provider **Workflow & Approval Mode dropdowns** across Agent Chat, Agent Terminal Launcher, Desktop Pet Chat & Refine, Automations, Plans & Presets, Prompt Refiner, Memory Maintenance, and Settings → Agents
- [x] **Structured AI Agent Chat (`agentSession.*`)**: Modular `AgentChatPane` container over `agent-chat/*` (`useAgentChatSession`, header, transcript, setup card, composer). Full canonical `orca-new` mutation envelopes with idempotent send retries (`clientOperationId` + `retryUnknown`), `liveTextViewer` live streaming registration (`agent-session.live-text-viewer.v1`) with `textAppend`/`toolOutputAppend` delta reconstruction (fallback reopen without appends on mismatch), resubscribe with backoff, optimistic user bubbles with a lost-ack hold (`sendRecorded` check with `agent-session.send-recorded.v1`, bounded re-asks, "Couldn't confirm") and Send again / Edit on failure, native-shell **keyboard signal** (software keyboard: Return inserts a newline; hardware: Enter sends, Shift+Enter newline, Cmd/Ctrl+Enter always sends), memoized rows with leaf live timers and a Working/Done screen-reader announcer, safe markdown (images as alt text + link, never `<img>`; http(s)-only links; Copy on every code block; file paths open the editor at the line), focus-trapping stacked modals, 44pt touch targets, **grouped tool runs** with summary sentences, a **"Worked for…" turn bar** that folds settled turns, collapsible reasoning ("Thought for Ns"), long-message folding, clickable file paths that open editor tabs, code-block wrap toggle, scroll anchoring when loading older messages, **composer** with keyboard-navigable ranked Slash/Skills & `@` File pickers (caret-aware), per-chat drafts, Up-arrow history recall, auto-grow, Tab to accept the prompt suggestion, Esc to stop, IME-safe Enter, double-answer-safe approval/question cards gated on host capabilities, touch-sized labelled controls, default-populated **New Chat Setup Card** (connected providers, model catalog, stepped effort slider, workflow & approval mode pre-filled from host/device settings), live streaming assistant responses + collapsible Thinking/Reasoning blocks with previews, **Live Plan/Todo Checklist dock**, **Changed Files summary dock**, per-message Copy/Quote/Edit/Retry/Rewind/Fork actions, mid-session Provider Switch (`agentSession.switchProvider`), clipboard image paste & drag-and-drop uploads, Slash/Skills & `@` File Mention autocomplete, Prompt Refiner popover, Queued Messages rail, Background Tasks dock, Context Usage + `/compact`, MCP Servers, Thread Goal, Account Usage, Copy Transcript MD, AI Vault resume, and Continue in CLI
- [x] **Upgraded Shell, Agent TUI & Agent Chat Top Bars + `+` New Tab Menu** (`TopBar` + `WorkbenchLayout` + `TerminalPane` + `AgentChatPane`): Split-chevron global launch pill (`Shell` | `Agent TUI ▾` | `Agent Chat ▾`), portaled `+` New Tab menu in the pane tab strip listing Shell Terminal, per-provider Agent Chat, per-provider Agent TUI, Git Diff, and Commit Graph, context-aware Shell vs Agent TUI pane headers, and uncluttered Agent Chat header with unified Provider·Model·Effort popover and `⋯` Session Tools menu
- [x] AI Vault session history & resume
- [x] Remote Code/File Editor pane (`files.read` / `files.write`, line numbers, language badge, dirty state, `⌘S` save, `.md` Source/Split/Preview toggle)
- [x] Unified & Side-by-Side Git Diff pane (unstaged/staged toggle, stage/unstage/discard, inline quick commit)
- [x] Interactive SVG Git Commit Graph pane (multi-lane palette, ref pills, tap-to-inspect commit diff)
- [ ] Embedded Chromium Browser pane (`browser.screencast` / computer-use)
- [ ] Mobile Emulator / Simulator pane
- [ ] Jupyter `.ipynb` notebook interactive kernel execution
- [x] Audio voice dictation in chat composer (host `speech.dictation.*`; mic shown only when `speech.models.list` answers, no capability string)
- [ ] Agent Chat parity gaps vs `orca-new`:
  - [x] Transcript windowing for very long sessions (own windowing above 60 rows, focused row pinned, `role="feed"` with `aria-posinset`/`aria-setsize`; not `@tanstack/react-virtual`)
  - [x] Message outline rail (tick rail in panes `>= 1200px`, popover below)
  - [ ] Host-side find (`agentSession.find`): gated on `agent-session.find.v1`, which `orca-new` does not define, so search is local to the loaded transcript
  - [x] Usage-limit, interrupted (`continueInterrupted`) and restart-resume (`restartResumable`/`restartContinue`/dismiss) cards; usage-limit continue gated on `agent-session.send-usage-limit-continuation.v1`
  - [x] `agentSession.currentRequests` paging (`agent-session.current-requests.v1` advertised)
  - [x] Reply strip (quote in the body, per-pane reply store, refused send restores text and target) and per-message Reply action
  - [x] Queue-versus-steer (default queue, persisted Send-menu follow-up default, Cmd/Ctrl+Enter alternate, Cmd/Ctrl+Shift+Enter steers the head queued card; needs `steering === 'inject'` and send options)
  - [x] HEIC/HEIF/TIFF → JPEG conversion (long edge 4000) and `orca-new` attachment limits (20 images, 50 MB each, 64 MB total; images only, SVG not previewed)
  - [x] Paced streaming reveal (off for reduced motion and history)
  - [x] Image gallery (host-served images only, byte-bounded cache, 2 concurrent reads)
  - [x] Skeleton loading and jump-to-latest pill
  - [ ] Non-image attachments
  - [ ] Tool-result images in the gallery
  - [ ] Dark-theme destructive text contrast (about 4.3:1, below AA 4.5:1)
- [ ] Inline diff review comment threads

---

## 4. Workspaces, Repositories, Git & Right Inspector

- [x] **Projects, Groups & Git Worktrees Left Sidebar** (`ContextSidebar` + `SidebarModals`):
  - **First-class Project Groups** (`projectGroup.list`/`create`/`update`/`delete`/`moveProject`/`scanNested`/`importNested`): lists ALL groups (including empty groups), collapsible with color badges, searchable vector **Icon Picker popover** (72 Lucide icons across 6 categories, zero built-in emojis), project counts & rolled-up agent dots, `+ New Project Group` right in the sidebar `+` Add menu & Settings, inline group `⋯` menu (Rename/Recolor, Move Project Into Group, Scan Nested Repos, Delete Group)
  - **Sidebar Toolbar & Extras**: `+` Add Menu (New Group, New Worktree, Add Existing Project, Clone Git URL), Live Active-Agents filter chip (`needs input · running`), **Pinned Worktrees** section, Filter chips (`All`/`Active`/`Pinned`/`Unread`), Sort modes (`Activity`/`Recent`/`Name`), Compact/Detailed row toggle, Collapse/Expand All, Scroll-to-Active (`Crosshair`), and collapsible **Hidden Projects** section with 1-click **Show**
  - **Full Project & Worktree `⋯` / Right-Click Menus**: New Worktree, New Child Worktree, New Agent Chat / Terminal directly in any project or worktree, Pin/Unpin, Rename & Workspace Notes (`worktree.set`), Mark Read/Unread, Sleep Workspace (`worktree.sleep`), Copy Branch/Path, Move to/Remove from Group, Project Settings, Hide/Remove Project, Archive/Restore (`worktree.archive`/`restore`), and confirmed Delete Worktree
- [x] Folder workspaces & execution host metadata display
- [x] Right Inspector — **Files** (remote directory tree browser, tap to open in Editor)
- [x] Right Inspector — **Search** (remote ripgrep workspace search)
- [x] Right Inspector — **Git / Source Control** (changed files, stage/unstage, commit box, tap to open Diff)
- [x] Right Inspector — **AI Vault** (provider session history)
- [x] Right Inspector — **Ports** (listening host ports)
- [x] Right Inspector — **Checks** (CI / PR check runs)
- [x] Sparse-checkout preset editor & repository hooks editor (Settings → Projects → Single-Project Studio)
- [ ] Dynamic plugin-contributed right-sidebar panels (`plugin:<id>`)

---

## 5. Core Top-Level Views & Settings

- [x] **Workbench** (multi-pane terminals, AI agents, code, diffs, git graph)
- [x] **Tasks** (unified GitHub / GitLab / Linear / Jira issue & PR inbox with filters and "Start AI Agent" action)
- [x] **Activity** (live activity inbox, unread filter, mark read, jump to worktree)
- [x] **Automations** (list, pause/enable, run now, runs history, cancel run, create modal)
- [x] **Artifacts** (workspace artifact browser, Markdown/code preview, Share Sheet export, delete)
- [x] **Skills** (discover & managed skills catalog with Markdown reader)
- [x] **Plugins** (plugin list, enable/disable, restart, log viewer)
- [x] **Space** (workspace disk usage analyzer, per-item breakdown bars, cleanup actions)
- [x] **Activity Monitor** (`diagnostics.memory` + `stats.summary` + `workspacePorts.scanHost`): live host CPU/load & RAM charts, health pressure badge, configurable 2s/5s/10s live polling, Orca subsystem breakdown (Main/Renderer/Terminals/Agents/Browser), expandable per-worktree resource rows with mini sparklines, PID inspection & confirmed Kill PTY / Jump to Worktree, and Listening Ports viewer with confirmed Kill Process
- [x] **Bots** (bot list, connector badges, bot rooms & message stream)
- [x] **Agent Setup** (`src/pages/core/AgentSetupPage.tsx` + `agent-setup/*`): ai-setup kept in the host's agent-store **Postgres database** (no Git repo) and fully managed through the bundled backend (`host-helper/aisetup_helper.py` + `aisetup_store.py`, auto-deployed to `~/.local/state/ai-setup/app/bin/`, served by a short-lived host terminal or an optional launchd/systemd service):
  - **First run**: set up the backend home (an Orca folder project), the one-time table setup command, import of the old ai-setup folder as release 1; or all of it plus retiring and deleting the old repo in one host command (`host-helper/move-ai-setup-to-db.sh`)
  - **Overview**: counts, database store (latest release, draft, installed release), install state, health/validation, top-level docs, Check/Install global, Check/Install repos (every repo with an install manifest), Verify
  - **Rule sets**: create/delete sets, edit description/`extends`/global, browse and edit every file (AGENTS.md, CLAUDE.md, `.ai/rules/*.md`, settings, configs), add documents, per-set skills
  - **Skills**: searchable catalog of every skill, create (frontmatter validated like `scripts/test_skills.py`), edit `SKILL.md`, move between sets, delete, default mode (`auto`/`name-only`/`explicit-only`), global-core star, skill groups editor; link to per-project selection (Skills & Context)
  - **Repos**: Orca projects merged with `rule-sets.json` assignments; assign sets (with effective `extends` chain), workspace/project names, session start card; Save, Install, Check (dry run), Uninstall, remove assignment
  - **Hard rules**: every rule from the enforcement matrix with hard/overridable and switchability; switches on/off **globally or per repo** (state in the agent-protected `~/.local/state/ai-setup/app/rule-switches.json`); one-click switch support for the hooks
  - **Hooks**: Claude/Codex/Antigravity wiring tables and every hook script with its docstring, editable
  - **Releases**: unpublished draft changes with diffs against the latest release, discard, release message suggestion, Validate, **Publish** / **Publish & install** (validation gates every publish; append-only releases plus a `.tar.gz` backup each), release history with restore (roll back), test suites run on a copy of the draft, `verify --tests`, export the draft to a folder and import a folder back
  - **Blocks**: recent guard blocks by rule/agent/workspace (privacy-minimized hook telemetry)
  - **Backend**: deployed vs bundled version, redeploy, background service install/remove, the installed release behind `~/.local/share/ai-setup/source`
  - Live **Runs** console with streamed installer/test output; file editor with Markdown preview, conflict detection and skill-frontmatter hints
- [x] **Settings — Remote Host & Device Hub** (instant settings search + clear `Remote Host` vs `This Device` scope badges + live `Saved to host` confirmation):
  - **General & Host**: machine name (`settings.update`), connection/E2EE v2/latency/Reconnect/Disconnect/Unpair, branch prefix (`git-username`/`custom`/`none`), nest workspaces, refresh base ref, PR auto-refresh, host notifications, bots service toggle, Gitea server URL (`giteaApiBaseUrl`), workspace deletion cleanup; host controls are disabled while disconnected
  - **Projects & Groups (Single-Project Settings Studio)**: Add existing Git/Folder path (`repo.add`), Clone Git URL (`repo.clone`), Project Groups CRUD (`projectGroup.*`), and a full 5-tab **Single-Project Settings Studio** combining `orca-new` + `ai-setup`:
    - **General**: Display name, project group, **Project Icon** searchable 72-icon Lucide vector picker popover (`repoIcon`, synced natively as `{ type: 'lucide', name }` to `orca-new`), badge color swatches, editor/formatter override, show/hide, confirmed remove
    - **Git & Worktrees**: Default base branch (`repo.setBaseRef`), worktree base path, fork sync mode, issue source preference, upstream `owner/repo`, external & agent worktree visibility, symlink paths editor, and full **Sparse Checkout Presets** CRUD (`repo.sparsePresets` / `saveSparsePreset` / `removeSparsePreset`)
    - **Hooks & Scripts**: Hook mode (`auto`/`override`), setup run & startup policies, command source policy, custom setup & archive scripts, detected `orca.yaml` read-only preview (`repo.hooks`), and **Issue Command Template** editor (`repo.issueCommandRead` / `writeIssueCommand`)
    - **Agents & Cleanup**: Agent workspace trust, dictation terms tag list, and per-project workspace cleanup policy
    - **AI Setup (Skills & Context)**: Direct per-project `fork.skills-context.call` integration — Custom Selection vs Legacy Plan toggle, Skill Groups selection, per-skill loading modes (`auto`/`name-only`/`explicit-only`/`off`), Save Config, and two-step `confirmToken` Apply to Project
  - **Agents & Permissions**: Default AI agent (synced to host + device), default launch surface (`terminal`/`chat`), 5-mode Global Permission picker (`own`/`ask`/`accept-edits`/`auto`/`full-access`), native chat host toggles (queue follow-ups, idle compaction, `nativeChatIdleStopMinutes` idle-agent timeout, `nativeChatCiResultLines`, `antigravityChatNaming`, shell-env inheritance + `nativeChatShellEnvironmentVariables` name list; labels/defaults match orca-new), and per-agent availability/permission/command/CLI args/env vars editor (`settings.mutateAgentLaunch`) + Re-detect CLIs; **Default model & effort** card (one row per enabled agent, shared `AiProviderModelPicker` + effort slider, "Use agent default" clear) saved on the host via the `launch-choices` mutation (`agentChoices.defaults`, no device copy; the host itself applies it to TUI launches and new structured chats). The client mirrors it in `aiCatalogStore.hostLaunchChoices` and resolves it with `resolveAgentDefault` (`src/state/agentLaunchDefaults.ts`, hooks in `useAgentLaunchDefaults.ts`) to seed new Agent Chats, the Agent Terminal Launcher, new Automations, the Plan run modal, Prompt Refiner, Memory Maintenance and Desktop Pet Chat model pickers (pet chat re-seeds on agent change until the user picks a model, never during a live session); a saved model missing from the host catalog or an effort that is not a stop for the model falls back to the host/model default with a warning in settings. Existing sessions keep their own model
  - **AI Providers**: Live multi-account Claude, Codex & Antigravity account switcher (`accounts.list` / `selectClaude` / `selectCodex` / `antigravitySelect`) + connected provider status + Codex shared history toggle + usage regions (`minimaxEndpoint`, `zcodePlanSite`)
  - **Terminals & Commands**: Live interactive ANSI + Nerd Font terminal preview, 25 curated high-contrast Dark & Light xterm color palettes (full `orca-new` catalog, synced to both live terminal & remote host `terminalThemeDark`/`terminalThemeLight`/`terminalUseSeparateLightTheme`), Font Family selector with prioritized `OrcaNerdSymbols` fallback & custom font input, Font Size / Line Height / Letter Spacing sliders, WCAG Minimum Contrast Ratio (`1`/`3`/`4.5`/`7`), Bold-as-Bright, Cursor Style & Blink, Scrollback (`1k`–`25k`), GPU WebGL renderer toggle (default crisp DOM/Canvas with `document.fonts.ready` atlas refresh), Rust terminal host toggle, **CLI Agent Themes** (Claude Code `claudeCodeThemeSync` + explicit theme, Codex `-c tui.theme`, Antigravity `agy` `--settings '{"colorScheme":...}'`, plus 1-tap Match All to Terminal), and full Terminal Quick Commands CRUD (`settings.updateTerminalQuickCommands` `upsert`/`delete` for both Shell Commands and Agent Prompts, Global or per-Project)
  - **Appearance & Themes**: Visual theme preview cards (Obsidian Dark / Paper Light / System), App Surface Style (`Studio Default` / `Match Terminal` live palette synthesis / `Midnight OLED` / `Cool Slate` / `High Contrast`), 7 Accent Color swatches, Left Sidebar Surface Mode (`Default` / `Match Terminal` / `Tinted` with color picker & opacity synced to host), **CLI Agent Themes** (Claude Code / Codex / Antigravity `agy`), **Agent Chat Appearance** (reading width, text size, code block size, line height, Match Terminal Interface synced to host), **Desktop Pet Companion** settings, UI Font (`Geist` / `System SF Pro`), UI Density (`Comfortable`/`Compact`), UI Zoom (`90%`–`110%`), Code Editor Font Size (`11`–`20px`), Reduce Visual Effects, sidebar/inspector toggles, and host worktree card density (`experimentalWorktreeCardV2`)
  - **Push Notifications**, **Private Fork Studio** grouped toggles, and **Keyboard Shortcuts**
- [ ] Advanced desktop-only Settings sub-panels (SSH host manager, WSL Move, Ephemeral VMs, Computer-Use permissions, OAuth connector wizard)

---

## 6. Private Fork Pages (9/9 Implemented)

Organized in the 3 collapsible sidebar groups (**Workflows**, **Agent tools**, **Engineering**) with feature-flag gating:

### Workflows
- [x] **Git Control** (`fork.git-control.call` with `cwd` + `gitApi` fallback): 9-tab Git workbench — **Graph** (commit history, ref pills, diff viewer), **Changes** (staged/unstaged/untracked, stage/unstage/discard, diff, AI commit message, AI pre-commit review, pre-commit checks, commit/amend), **Branches** (local/remote, checkout, create, delete, merge, rebase, cherry-pick, reset), **Worktrees** (`worktreesList`, Add Worktree, Prune, Lock/Unlock, Open in Workbench, Inspect Here, Copy Path, confirmed Remove), **Stashes** (push, diff inspect, apply, pop, drop), **Reflog** (restore, checkout, branch from entry, bisect), **Conflicts** (hunk-by-hunk Ours/Theirs/Both, AI Resolve via Claude, Save & Stage, sequencer Continue/Skip/Abort), **Reviews** (PR/MR filters, Create PR/MR, AI Pre-Review, Approve, Comment, Merge, Checkout), and **Pipelines** (CI runs, job list, job log viewer, Retry/Cancel)
- [x] **Plans** (`fork.plans.call` — all 20 store + sidecar ops): Project & read-only shared-project switcher, status tabs, Overview/Board/Dependencies DAG/Tasks views, full task CRUD + dependencies/labels/evidence/presets/repo bindings, version-conflict handling, Run Plan/Task modal, Worktree creation, and Markdown export. Running a plan first offers a plan worktree (`feat/<plan-id>`) for every linked repo that lacks one (one branch name, optional "also create in the other plan repos" checkbox; base branch applies to the selected repo only). Cancelling still opens the run modal, which then shows a warning naming the worktree the run will start in. Created worktree ids are bound per plan and repo in localStorage (`orca:plan-worktree-bindings:v1`, 200 plans; the host sidecar has no op for it yet), so a renamed branch still resolves; branch matching on plan id / title slug is the fallback
- [x] **Reports** (`fork.plans.call` — all 4 record ops): Project & shared-project switcher, all 8 record kinds with counts, Linked Plan filter + plan navigation, cursor pagination, reading zoom & Preview/Source toggle, inline Markdown body editor (`recordsUpdate` + `⌘S`), Archive/Unarchive (`recordsArchive`), Copy MD, and Share Sheet
- [x] **Orchestra** (`fork.orchestra.call` — all 11 ops + server RPC proxy): Merged Server + Workflow Runs view (live 3s observation, Coordinator picker, confirmed writes + Receipt Inspector, 5 tabs: Workflow + Approvals/Resume/Re-run/Cancel, Interactive Live DAG, 4-column Task Board + Dispatch, Workers & Live `workerRead` Output, Decisions/Gates) + full Visual Workflow Designer (15 step types, 5 built-in templates gallery, Import/Export JSON, Version History restore, Schedule cron, Event Triggers, Inputs, Limits)

### Agent tools
- [x] **Skills & Agent Context** (`fork.skills-context.call` — zero raw JSON): 4 visual tabs (**Projects** with draft bar, Custom Selection vs Legacy Plan, Skill Groups Grid, Effective Skills mode segmented controls & debounced `resolve`; **Catalog & Groups** with GroupEditorModal & filters; **Status** with KPI cards, per-target drift/conflicts & Global Apply; **Sources** with lockfile/staging cards & colored unified diff viewer) + two-step `confirmToken` preview/apply flow
- [x] **AI Memory Maintenance** (`fork.memoryMaintenance.*` — all desktop sections): Persistent Scope Toolbar (Whole Project / One Workspace, Project/Worktree pickers, Claude/Codex toggle, model ceiling `<= claude-sonnet-5-5`) + 4 sections: **Review** (Overview attention cards, Consolidation propose/diff-review/apply/discard, Audit findings & import proposals), **Memory** (Records & Provider Files browser + Try Task context simulator), **Sessions** (Session List with `handoff('measure')` occupancy, 6-field editable Context Handoff + Start Fresh Session + finish, Cleanup auto-classify + archive/confirmed delete/summarizeDelete/restore), and **Activity** (Run History KPIs & reopen proposal review, Automated Triggers config)
- [x] **Prompt Refiner** (`fork.promptRefiner.*`): Two-column iPad refiner with clarifying questions, refined output, Send to Agent, History tab, plus an inline **Prompt Refiner Quick Popover** (`Wand2` icon) inside both **Agent Chat** and **CLI/Terminal** panes that refines repo-grounded prompts, **auto-copies to clipboard** immediately, and supports 1-click Insert / Bracketed Paste & Quick Tweaks
- [x] **AI Usage** (`accounts.list` + live `accounts.subscribe` + `usage.call`): Live multi-provider quota & account dashboard (Claude & Codex multi-account cards with 1-tap Switch, Antigravity & all single-login providers with 5h/7d/30d/bucket bars, Used % / Remaining % toggle, reset countdowns, plan/credits/prepaid balance badges, collapsible idle providers strip) + Token & Cost Analytics (`getSnapshot` with Scope/Range, sparklines, top models/projects, Enable Scanning)

### Engineering
- [x] **Engineering Mastery** (`fork.mastery.call`): Overview, Programs & Roadmap, interactive Socratic Learning Workspace, Spaced Review queue, and competency progress meters

---

## 7. Non-Page Private Fork Features

- [x] Private fork feature flags (`fork.pages.enabled`, per-page flags, `fork.ipadWebParity.enabled`)
- [x] Collapsible sidebar fork groups (**Workflows**, **Agent tools**, **Engineering**)
- [x] iPad Web Parity RPC client (`fork.ipadParity.*`)
- [x] **Desktop Pet Companion & Native macOS Floating Desktop Window** (`FloatingPetPanelController` NSPanel + `FloatingPetSurface` + `DesktopPetOverlay` + `PetCommandHub` + `usePetHostController`):
  - **Native macOS Floating Desktop Panel**: Borderless, transparent, always-on-top `NSPanel` floating across ALL macOS monitors, Spaces, and full-screen apps — drag anywhere across your desktop and hide the main Orca window while keeping your live E2EE v2 connection active
  - **Built-in Live Agent Chat inside the Pet**: Chat directly with Claude, Codex, Antigravity, or Gemini on any remote worktree right inside the pet **without opening the main app**, with live streaming, tool pills, inline Approval/Question cards, inline Prompt Refiner, and 1-click Pop Out to Main App
  - **Live Working Sessions & Direct In-Pet Answering**: Tracks ALL active structured agent sessions (`agentSession.subscribeStatus`) & remote CLI terminals (`terminal.list`) — floats **Working Now** & **Needs Input** cards right above the pet. Waiting cards show the question / approval text and answer inline (host options as buttons, a free-text reply field, **Yes (y) / No (n)** for terminals) with sending / error state, via the same `agentSession.respondToApproval` / `respondToQuestion` RPCs as chat (works in the native floating window too); cards without answerable data fall back to **Open Session**. Working / Finished cards auto-dismiss after 3 s (paused while hovered, never re-shown until their state changes); Needs Input cards stay until answered or dismissed. Pet bubbles use the app theme tokens (dark/light)
  - **Native OS Notifications with Auto-Clear (`UNUserNotificationCenter`)**: Automatic macOS/iPadOS banners when agents need input, finish runs, or Focus Timer ends (click banner to jump straight to worktree); **automatically removes stale "Needs input" OS banners and alerts** the instant required input is answered/resolved, plus Alert History, Clear All & Test Notification button
  - **5-Tab Command Hub & Companion Delight**: `Chat`, `Inbox & Alerts`, `Run` (live Host CPU/RAM vitals, Host Quick Commands, Plans/Orchestra/Monitor/Usage, Show/Hide Main App), `Refine` (auto-copy Prompt Refiner + Use in Pet Chat), and `Pet` (4 expressive multi-state animated SVG companions, built-in 25m/5m Pomodoro Focus Timer, XP/Level, high-five hearts, corner Peek minimize pill, optional chimes)
- [ ] Detached OS pop-out windows (`popout.html?fork=pet|plan|record`)
- [ ] Right-sidebar plugin panel full-area expand (`fork.pluginPanelExpand.enabled`)
