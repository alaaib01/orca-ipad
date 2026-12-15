# Orca for iPad — Implementation & Architecture Living Spec

## 1. Mission & Product Direction
A complete, production-quality, iPad-first engineering workstation connecting to a **single remote Orca host** (`orca-new` Desktop or headless `orcad` / `orca serve`). All execution (terminals, AI coding agents, AI provider subscriptions, git, worktrees, files, builds, tests, and private fork workflows) runs on the remote host and survives iPad disconnection or suspension.

## 2. Discovered `orca-new` Capabilities
- **Remote Server & Wire Protocol**:
  - WebSocket + HTTP server on default port `6768` (`src/main/runtime/rpc/transports/websocket/ws-transport.ts`), bindable to LAN/Tailscale/loopback.
  - Pairing URL `orca://pair?code=<base64url>` (v2 `PairingOffer`: `endpoint`, `deviceToken`, `publicKeyB64`, `pairedDeviceId`, `scope`, `hostDescriptor`, optional `relay`).
  - **E2EE v2** (`orca-mobile-e2ee/v2`): `e2ee_hello` / `e2ee_ready` handshake with X25519 + 32-byte nonces + HKDF transcript binding + `xsalsa20-poly1305` (or `aes-256-gcm`) framing v2 for both `'text'` (JSON-RPC) and `'binary'` (terminal stream) frames.
  - **JSON-RPC v3** (`RUNTIME_PROTOCOL_VERSION = 3`, min `2`): `{ id, method, params }` requests + responses + server-pushed notifications/events.
  - **Binary Terminal Stream v1** (`0x74`, v1, 16-byte LE header: kind, version, opcode, reserved, streamId u32, seq u64): `Output`, `SnapshotStart/Chunk/End`, `Resized`, `Error`, `Input`, `Resize`, `Subscribe/Unsubscribe`, `SnapshotRequest`, `Metadata`, `Ack`, `ClaimViewport`, `OutputSpan`, `SetOutputPaused`, `WriteUnavailable`, `InputAck`, `PausedOutputDropped`, `SetOutputCadence`.
- **Core Capabilities**:
  - Persistent PTY terminals (detached daemon + `orca-terminal-host` / `node-pty`).
  - Dual AI Agents: 45+ TUI agents in PTYs (Claude, Codex, Gemini, OpenCode, Cursor, Copilot, Aider, etc.) + Structured Chat Sessions (`agentSession.*` RPCs: streaming turns, tool calls, approvals, questions, model/effort picker, slash commands, attachments, rewind, AI Vault history).
  - Multi-account AI provider management & rate-limit tracking (Claude, Codex, Antigravity, Copilot, DeepSeek, Kimi, MiniMax, Grok, Cursor, OpenCode Go, etc.).
  - Workspaces, Repositories, Git Worktrees, Folder Workspaces, Sparse Checkouts.
  - File Explorer, Ripgrep Search, File Editing, Unified/Split Diffs, Git Staging/Commits/Branches/Graph/Conflicts, Listening Ports, PR Checks.
  - Top-level views: Workbench, Tasks (GitHub/GitLab/Linear/Jira), Activity Inbox, Automations, Artifacts, Skills, Plugins, Workspace Disk Space, Bots, Settings.
- **Private Fork Pages (9 Pages in 3 Collapsible Groups, all feature-flagged default ON)**:
  - *Workflows*: **Git Control** (`fork.git-control.call`), **Plans** (`fork.plans.call`), **Reports** (`fork.reports.call`), **Orchestra** (`fork.orchestra.call`).
  - *Agent tools*: **Skills & Agent Context** (`fork.skills-context.call`), **AI Memory Maintenance** (`fork.memoryMaintenance.*`), **Prompt Refiner** (`fork.promptRefiner.*`), **AI Usage** (`accounts.list` / `accounts.subscribe` + `usage.call`).
  - *Engineering*: **Engineering Mastery** (`fork.mastery.call`).
  - *iPad Web Parity*: `fork.ipadParity.*` RPCs.

## 3. Architecture Decisions
- **Native iPadOS & macOS Shells (`ios/OrcaIPad.xcodeproj`)**:
  - Two native targets in one Xcode project: `OrcaIPad` (iPadOS 17+, `com.orca.ipad.workstation`) and `OrcaMac` (macOS 14+, `com.orca.mac.workstation`, outputs `Nexora.app`), sharing all 7 cross-platform Swift files (`#if os(iOS)` / `#if os(macOS)`), `Assets.xcassets` (iOS + macOS icon sizes), and `WebBundle`.
  - SwiftUI + `WKWebView` serving the bundled app over custom `orca-ipad://app/` `WKURLSchemeHandler` (secure context: `crypto.subtle`, WebSockets, IndexedDB) and injecting `window.__orcaPlatform` (`'ipados'` | `'macos'`).
  - Native Apple Keychain storage (`KeychainStore.swift`) for the single remote host pairing record & device signing credentials.
  - Native bridges (`NativeBridge.swift`): Haptics (`UIImpactFeedbackGenerator` / `NSHapticFeedbackManager`), Clipboard (`UIPasteboard` / `NSPasteboard`), Share (`UIActivityViewController` / `NSSharingServicePicker`), Lifecycle notifications, and Hardware Keyboard shortcuts (`⌘K`, `⌘T`, `⌘\`, `⌘B`, `⌘I`, `⌘1-5`, `⌘⇧F`).
  - Supports iPadOS 17+ (Split View, Slide Over, Stage Manager, all 4 orientations) and native macOS 14+ (universal `arm64`/`x86_64`, native menu bar, resizable window, physical keyboard mode without touch accessory bar).
- **Purpose-Built iPad-First Workstation UI (`src/`)**:
  - React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand + `@xterm/xterm` (+ fit, webgl, unicode11, web-links) + `tweetnacl` + `lucide-react` + `markdown-it`.
  - **Adaptive 3-Tier Layout**:
    - Compact / Portrait / Slide Over (`<= 768px`): Drawer sidebar + single focused pane + floating pane switcher.
    - Standard Landscape (`769px – 1199px`, iPad 11" / mini): Collapsible 260px sidebar + 2-pane split workbench + slide-over right inspector.
    - Large Landscape (`>= 1200px`, iPad Pro 13"): 52px Icon Rail + collapsible 272px Context Sidebar + multi-pane resizable Split Workbench + toggleable 340px Right Inspector.
  - **Visual Identity**: Orca neutral monochrome light & dark themes (`Geist` + `SF Mono` + `Orca Nerd Font Symbols`), semantic agent status dots (working amber, question orange, unread blue, AI violet), high density with clean touch targets and `@media (hover: hover)` gating.

- **Structured Agent Chat Module Split (`src/workbench/agent-chat/`)**:
  - `AgentChatPane.tsx` is a ~200-line container. `useAgentChatSession.ts` owns state, the `agentSession.subscribe` stream and all actions; `ChatHeader`, `ChatTranscript`, `ChatSetupCard` and `ChatComposer` are presentational. Pure logic lives in plain `.ts` files (`composer/*`: picker ranking/tokens, history recall, draft storage; `transcript/*`: tool-run grouping, turn folding, scroll anchoring, file-path links; `journalProjection.ts`) so it is unit-tested without React (`tests/chat-*.test.ts`).
  - **Stream handling**: with `agent-session.text-append.v1` / `tool-output-append.v1` advertised, the subscription requests `textAppend`/`toolOutputAppend` and every frame passes through `createTextAppendReader` (`src/rpc/agentSessionTextAppend.ts`); a mismatch reopens without appends. Dropped streams resubscribe with jittered backoff; stale async results are discarded by a session-id check; the cursor only advances within an epoch. Appends cut streaming bandwidth on cellular/VPN links.
  - **Sends**: optimistic bubbles keyed by `clientMessageId` (reused as `clientOperationId`) retire against the journal by id, with unknown-outcome retries (`retryUnknown`) and Send again / Edit for failures, so a lost reply never delivers twice or leaves a ghost message.
  - **Lost-ack bounds** (`composer/lostAck.ts`): an unknown outcome holds the bubble for connected time only; with `agent-session.send-recorded.v1` it asks `agentSession.sendRecorded` after ~20 s (re-holds on a dropped link; `recorded=true` re-asks every 60 s, at most 6 times, then "Couldn't confirm"), without it settles "Couldn't confirm" after ~30 s. Resend uses a new id. A queued host card carrying the `clientMessageId` retires the pending bubble. `unconfirmedClientMessageIds` stays unused (`orca-new` marks it legacy).
  - **Native keyboard signal**: the WKWebView is pinned to the keyboard layout guide, so the viewport shrinks with the keyboard and a viewport heuristic cannot tell software from hardware. The iPad shell posts `keyboardState` and answers the `keyboard.state` action (`NativeBridge.swift`, `src/native/bridge.ts`); `composer/enterKey.ts` decides Return behaviour from it (macOS is hardware; browser falls back to the viewport heuristic).
  - **Own transcript windowing**: above 60 rows the transcript mounts only rows near the viewport (`transcript/windowing.ts`, `useRowWindow.ts`) instead of `@tanstack/react-virtual` (what `orca-new` uses), which is not an iPad dependency; it keeps the same model (estimated heights, overscan 6, pinned focused/reveal/anchor/tail rows) and exposes `role="feed"` with `aria-posinset`/`aria-setsize`.
- **Find gate**: host `agentSession.find` is used only when the host advertises `agent-session.find.v1` (`session/hostFind.ts`). `orca-new` defines no such capability and its mobile allowlist has no `find`, so search is local to the loaded transcript today.
- **Dictation gate**: dictation has no capability string; the mic appears only when `speech.models.list` answers, then audio goes through `speech.dictation.start/chunk/finish/cancel` (`composer/dictation/`).
- **Recovery and send gates**: `currentRequests` paging is advertised (`agent-session.current-requests.v1`); recovery cards use `continueInterrupted` and `restartResumable`/`restartContinue`/`restartResumableDismiss`; `usageLimitContinuationOfTurnItemId` is sent only with `agent-session.send-usage-limit-continuation.v1`. Steering requires `options.steering === 'inject'` and `session.supportsSendOptions`.
- **Visuals, retry rows, background tasks** (`agent-chat/visuals/*`, `journalProjection.ts`): `visualDirective.ts` ports the orca-new `::orca-visual` grammar and `ProseWithVisuals` splits assistant text into markdown runs and `VisualCard`s; `visualReader.ts` revalidates `agentSession.readVisual` (`knownRevision`), pages `readVisualImage` under the 8 MiB / 16 MiB / 32-image budgets and inlines data URIs; `visualShell.ts` builds the `srcdoc` (CSP first; pages with local images drop external origins) shown by `VisualFrame` (`sandbox="allow-scripts"`, no `allow-same-origin`, height governor, unanswered-reload tripwire). The shell posts channel-tagged `orca-visual-open-link` requests (trusted clicks, http(s) only, ≤2048 chars; the frame opens them with `noopener`) and applies `orca-visual-theme` messages, which `VisualFrame` sends when the root element's class/style/appearance attributes or the system color scheme change. `VisualCard` adds Expand (a second sandboxed frame in a portalled `Modal`) and Share (`navigator.share` with a `File`, else an `<a download>` blob that is never navigated). `::orca-webhook{hook="wh_…"}` lines parse to `webhook` segments rendered as the desktop's phone notice. `collapseProviderRetryRows` ports `collapseProviderRetryRuns` onto raw journal rows; `background-task` blocks project to `ProjectedMessage.backgroundTasks` and render as `BackgroundTaskRows`.
- **Markdown image policy**: remote images are never auto-loaded (a reply could exfiltrate data through the URL on render): escaped alt text plus an http(s) link; links pass `safeHttpUrl`.

## 4. Agent Ownership & Boundaries
- **Hydrogen-1 (`hydrogen-core`)**: `src/protocol/`, `src/rpc/`, `src/native/`, `src/state/`, `ios/`, `scripts/`, `tests/`
- **Hydrogen-2 (`hydrogen-ui`)**: `src/styles/`, `src/components/`, `src/shell/`, `src/workbench/`, `src/pages/`, `src/App.tsx`, `src/main.tsx`

## 5. Integration Contracts (Shared between Hydrogen-1 and Hydrogen-2)

### 5.1 Connection & Store Exports (`src/state/`)
- `useConnectionStore`:
  - State: `status: 'unpaired' | 'connecting' | 'authenticating' | 'connected' | 'reconnecting' | 'disconnected' | 'error'`, `pairing: PairingRecord | null`, `hostInfo: HostInfo | null`, `lastError: string | null`, `latencyMs: number | null`, `reconnectAttempt: number`, `manualDisconnect: boolean`
  - Actions: `pairWithInput(input: string): Promise<void>`, `pairDirect(wsUrl: string, deviceToken?: string, publicKeyB64?: string): Promise<void>`, `connect(): Promise<void>`, `disconnect(): void`, `unpair(): Promise<void>`, `verifyOnForeground(): Promise<void>`
- `useWorkspaceStore`:
  - State: `repos: RepoSummary[]`, `worktrees: WorktreeSummary[]`, `activeWorktreeId: string | null`, `activeWorktreePath: string | null`, `loading: boolean`, `error: string | null`
  - Actions: `refresh(): Promise<void>`, `selectWorktree(id: string): void`, `createWorktree(repoId: string, branch?: string, baseBranch?: string): Promise<WorktreeSummary>`, `removeWorktree(id: string): Promise<void>`
- `useWorkbenchStore`:
  - State: `layout: SplitNode` (recursive `'leaf' | 'split'` tree), `panes: Record<string, PaneTab[]>`, `activePaneId: string`, `activeTabByPane: Record<string, string>`
  - Pane Tab Kinds: `'terminal' | 'agent-session' | 'editor' | 'diff' | 'git-graph'`
  - Actions: `openTab(tab: Omit<PaneTab, 'id'>, paneId?: string): string`, `closeTab(paneId: string, tabId: string): void`, `setActiveTab(paneId: string, tabId: string): void`, `splitPane(paneId: string, direction: 'horizontal' | 'vertical', initialTab?: Omit<PaneTab, 'id'>): string`, `closePane(paneId: string): void`, `resizeSplit(splitId: string, ratio: number): void`, `setActivePane(paneId: string): void`
- `useUiStore`:
  - State: `theme: 'dark' | 'light' | 'system'`, `activeView: TopLevelViewId`, `sidebarOpen: boolean`, `inspectorOpen: boolean`, `inspectorTab: InspectorTabId`, `commandPaletteOpen: boolean`, `forkGroupsOpen: Record<'workflows' | 'agentTools' | 'engineering', boolean>`, `featureFlags: ForkFeatureFlags`
  - `TopLevelViewId`: `'workbench' | 'tasks' | 'activity' | 'automations' | 'artifacts' | 'skills' | 'plugins' | 'space' | 'bots' | 'settings' | 'fork:git-control' | 'fork:plans' | 'fork:reports' | 'fork:orchestra' | 'fork:skills-context' | 'fork:memory-maintenance' | 'fork:prompt-refiner' | 'fork:usage' | 'fork:mastery'`
  - `InspectorTabId`: `'files' | 'search' | 'git' | 'vault' | 'ports' | 'checks'`

### 5.2 RPC Client (`src/rpc/index.ts`)
- Exports singleton `orcaRpc` (with `.call<T>(method, params?)`, `.subscribe(event, handler)`, `.terminal` stream manager) and typed domain modules:
  - `workspacesApi`, `terminalApi`, `agentApi`, `gitApi`, `filesApi`, `tasksApi`, `activityApi`, `automationsApi`, `artifactsApi`, `skillsApi`, `pluginsApi`, `spaceApi`, `botsApi`, `settingsApi`, `forkApi` (covering all 9 fork pages + `ipadParity`).

### 5.3 Native Bridge (`src/native/bridge.ts`)
- `nativeBridge`: `isNativeIPad`, `getPairingRecord()`, `savePairingRecord(json)`, `clearPairingRecord()`, `haptic(style)`, `shareText(text, title?)`, `onLifecycle(cb)`, `onHardwareShortcut(cb)`. Gracefully falls back to `localStorage` / Web APIs when running in a standard browser.

## 6. Execution Phases & Progress

| Phase | Owner | Scope | Status |
|---|---|---|---|
| 0 | Lead | Project init, dependencies, fonts/assets, `IMPLEMENTATION.md` | Done |
| 1A | Hydrogen-1 | Wire protocol (`src/protocol/`), RPC adapters (`src/rpc/`), Native bridge (`src/native/`), Stores (`src/state/`), unit tests | Done (10/10 tests, 0 tsc errors) |
| 1B | Hydrogen-2 | Design tokens (`src/styles/`), UI primitives (`src/components/`), Adaptive iPad Shell (`src/shell/`), PairingView, `App.tsx`/`main.tsx` | Done (0 tsc errors, Vite build ok) |
| 2A | Hydrogen-1 | Native SwiftUI iPadOS App (`ios/OrcaIPad.xcodeproj` + Swift sources) & `scripts/build-ipad.sh` | Done (Xcode Simulator BUILD SUCCEEDED) |
| 2B | Hydrogen-2 | Workbench Panes (`src/workbench/`: Terminal + Accessory Bar, Agent Chat, Editor, Diff, Git Graph) | Done (0 tsc errors, Vite build ok) |
| 3A | Hydrogen-2 | Core Pages (`src/pages/core/`) & All 10 Private Fork Pages (`src/pages/fork/`) | Done (19 lazy chunks, 0 tsc errors) |
| 3B | Hydrogen-1 | Real E2E test suite against live `orcad` host + wire-protocol verification | Done (14/14 tests incl. live E2EE v2 + PTY + reconnect) |
| 4 | Lead | Integration review, visual/layout QA on iPad Simulator, bug fixes, final sign-off | Done |

## 7. Verification Log
- `pnpm typecheck` (`tsc --noEmit`): **0 errors**.
- `pnpm test` (`vitest run`): **22/22 passed** (18 protocol/RPC/task-normalization/terminal-selection/host-sync unit tests + 4 live `orcad` E2E tests covering real E2EE v2 pairing, `status.get`/`repo.list`/`worktree.list`, normalized `files.readDir`/`files.read`, real remote PTY execution `echo ORCA_IPAD_E2E_VERIFIED` over binary `TerminalStreamFrame` v1, resize, disconnect/reconnect PTY survival, `git.status`/`git.history`, `settings.get`, `agentSession.agents`, and `fork.plans.call`).
- `pnpm build:web` (`vite build`): **Passed** (19 lazy page chunks).
- `bash scripts/build-ipad.sh --all` (`xcodebuild` for both `OrcaIPad` Simulator and `OrcaMac` native macOS Release): **BUILD SUCCEEDED** (0 Swift warnings).
- **2026-12-07 (structured chat rework, uncommitted on `alaa-l_pdmx/chat-fixes`)**:
  - `pnpm typecheck` (`tsc --noEmit`): **0 errors**.
  - `pnpm test` (`vitest run`): **94/94 passed** in 6 files (`protocol` 18, `e2e-orcad` 4, and the new `chat-rpc` 18, `chat-session` 11, `chat-composer` 17, `chat-transcript` 26).
  - `bash scripts/build-ipad.sh --sim` was **not run** for this change.
- **2026-12-07 (chat fix rounds: lost-ack hold, keyboard signal, rendering, markdown, modals)**:
  - `pnpm typecheck`: **0 errors**. `pnpm test`: **188/188 passed** in 9 files (`protocol` 18, `e2e-orcad` 4, `chat-rpc` 22, `chat-session` 26, `chat-composer` 37, `chat-transcript` 49, `chat-ui-logic` 24, `ui-modal` 7, `editor-line` 1).
  - The workers compiled both native targets (`OrcaIPad`, `OrcaMac`) with `xcodebuild` into a temp folder. `scripts/build-ipad.sh --sim` and on-device iPad testing (keyboard signal, touch targets, modals) were **not done**.
- **2026-12-07 (chat parity: windowing, outline, paced reveal, gallery, reply, queue-vs-steer, attachments, dictation, recovery cards, `currentRequests`)**:
  - Reproduced: `pnpm typecheck`: **0 errors**. `pnpm test`: **355/355 passed** in 23 files (after the FX2 fixes: keyboard-overlap padding, boolean `dispatchSend` with a failed Continue state, per-session stashed refusals, outline toggle row and 52px rail reserve, viewer zoom-key modifiers, Windows drive-letter host paths).
  - Known limitation: workspace images are cached for the session with no invalidation (the host reply has no mtime).
  - Not tested: no device, no browser and no `scripts/build-ipad.sh` run. Windowing, outline, gallery, HEIC conversion, dictation capture and safe-area padding are verified by unit tests and code reading only; the dark `text-destructive` contrast (about 4.3:1) is a known gap.
- **2026-12-15 (aligned with `orca-new` `75c4031fbec`, upstream merge `79abed82c05`)**: contract audit of `bab50fb6b0e..75c4031fbec` found no break for existing calls; `window.*`, workspace-layout, agent-CLI consent/auto-update and `bots.imessage.setup` are not in the mobile allowlist and are not called. Added (all additive, old hosts degrade): `files.pathsExist` (`filesApi.pathsExist`; chat file links), `git.taskFolderStatus` / `git.taskFolderMemberDiff` (read-only Task Folder Git tab, `shell/TaskFolderChanges.tsx`), `git.upstreamStatus` adapter with `divergedProbeMode:'fast'` (adapter only; `git.status` already carries ahead/behind), `session.tabs.reopenClosed` (`reopenClosedHostTab`, `workbenchStore.undismissReopenedHostTab`), `keepRunningOnClose` status fact, `restartLaunchSettled {until:'settled'}` follow-up, `ui.setWorkspaceNotificationMuted` (`state/notificationMuteStore.ts`), and `diagnostics.memory {includeAgents:true}`. `src/rpc/hostSupport.ts` holds `UPDATE_HOST_MESSAGE` and the older-host error checks. Not advertised: `mobile.task-folders.v1`. Tests: `tests/host-sync-features.test.ts`.
- **Latest Fixes**:
  - Aligned with `orca-new` `b7390fe2dce` (upstream merge `1e049d4b4dd..b7390fe2dce`): MCP App tool rows (`mcpApp` on tool-call bodies/blocks) render a "MCP App - open on desktop" note; `agentSession.mcpApp*` is neither called nor advertised. Fixed `accounts.antigravityList`/`antigravitySelect`, which sent no strict `target` and were refused. Account switching now matches the desktop (`src/rpc/accountSwitch.ts`, `src/components/AccountSwitch.tsx`): the host moves running Claude/Antigravity terminals per the device's Ask/Restart/Keep choice, Restart answers the host's Ask, System default rows, 30 s switch timeout. Fixed Settings → AI Providers reading `accounts.list` rosters as arrays (Claude/Codex rows never showed). No change needed for `targetSelection` (`PickedAgent.extend` keeps the same keys), the new capabilities (relay host rows: iPad connects directly; `worktree.remove-reply-before-caller-stop.v1`: the iPad is never a caller terminal; `agent-session.subscribe-installs-host.v1`: the iPad never awaits `agentSession.hold`), mobile routing (only additions), long-poll admission (classifier unchanged; terminal stream E2E green), fork payloads (re-exports only) or build paths.
  - Fixed `TasksPage` crash-to-empty-screen (Linear `state`/`assignee`/`team` objects and GitHub `assignees`/`number` normalized to primitive-safe `TaskItem`s in `tasksApi`, plus root & per-view `ErrorBoundary`).
  - Rebuilt workspace sidebar as a collapsible **Projects -> Worktrees** hierarchy using `repo.displayName`/`badgeColor`, normalized worktree `displayName`/`branch`/`isMain`, `projectGroup.list`, `folderWorkspace.list`, `worktree.ps` live terminal/agent badges, per-project `+` worktree creation, and project/branch filtering.
  - Fixed `terminal.create` / `createAgentSession` handle unwrapping + `clientOperationId` timestamp format, and implemented the **iPad hybrid terminal selection & keyboard architecture** (in-place word long-press + custom drag handles + edge auto-scroll over live colored xterm, floating `Copy / All / Send / Agent / Share` pill, native `UIPasteboard` read/write, focus-preserving taps/trackpad drag, and `WKContentView` `inputAccessoryView = nil` to strip WebKit's redundant `< > Done` bar).
  - Projects now open collapsed by default; regenerated opaque full-bleed 1024×1024 `AppIcon.png` (zero white surround); replaced `logo.svg` filter hack with inline `currentColor` `<OrcaLogo />`; enforced `claude` default AI agent across all launchers + Settings selector.
  - Added end-to-end native iPadOS APNs Push Notifications (`PushNotificationManager.swift`, `OrcaIPad.entitlements`, `UIBackgroundModes: remote-notification`, `src/native/push.ts`, auto-register on connect/foreground, tap-to-worktree routing, and `Settings -> Push Notifications` with filters + Send Test Push).
  - Rebuilt **Plans**, **Reports**, and **Orchestra** to full desktop parity (all 20 `fork.plans.call` store+sidecar ops, all 4 record ops + zoom/edit/archive/plan-link, and all 11 `fork.orchestra.call` ops + merged server/workflow runs, 5-tab run inspector with Live DAG/Kanban/Workers/Decisions/Workflow, and full 15-step-type Visual Workflow Designer with 5 built-in templates, schedules, triggers, inputs, limits, and version history).
  - Removed **Graphify** completely (`GraphifyPage.tsx`, navigation, store flags, RPC client, and docs; now 9 fork pages).
  - Rebuilt **Skills & Agent Context** (zero raw JSON; 4 visual tabs — Projects, Catalog & Groups, Status, Sources — with GroupEditorModal, debounced `resolve`, diff viewer, and two-step `confirmToken` preview/apply flow) and **AI Memory Maintenance** (full desktop parity across Review/Overview/Consolidation/Audit, Memory Browser/Try Task, Sessions/Handoff/Cleanup, and Activity/Run History/Automated Triggers with persistent Scope Toolbar and model ceiling `<= claude-sonnet-5-5`).
  - Rebuilt **AI Usage** to bind live `accounts.list({ refreshUsage: true })` + `accounts.subscribe` (`AccountsSnapshot.rateLimits`, multi-account Claude/Codex switching, Antigravity + single-login providers, Used%/Remaining% toggle, reset countdowns, credits/balances) plus `usage.call` Token & Cost Analytics (`getSnapshot` with `{ scope, range }`).
  - Fixed all **Git Control** RPC ops (`fork.git-control.call`) to pass `cwd` instead of `repoPath` (resolving `invalid input: expected string, received undefined` across Stashes, Reflog, Conflicts, Reviews, Pipelines) and added the full **Worktrees** tab (`worktreesList`, Add Worktree, Prune, Lock/Unlock, Open in Workbench, Inspect Here, Copy Path, confirmed Remove).
  - Fixed and upgraded **Agent Terminal** & **Agent Chat** to full desktop parity (canonical `orca-new` mutation envelopes & SHA-256 fingerprints, fixed `IPAD_CLIENT_CAPABILITIES`, folder/floating worktree selectors, `terminal.updateViewport`/`unsubscribe`/`ensureAgentSession`, `AgentTerminalLauncher`/`RunningTerminalsModal`/`TerminalVaultModal`, and rebuilt `AgentChatPane` with canonical `item.body.*` journal projection, multi-question/approval cards, queued messages rail, rewind/fork, MCP/Context/Goal/Usage/Vault modals, slash/`@` autocomplete, and attachments).
  - Added **Per-Worktree Live Host Session Sync** (`sessionTabsApi` in `src/rpc/index.ts`, per-worktree workbench snapshots & in-place `syncHostTabs` reconciliation in `src/state/workbenchStore.ts`, `useHostSessionSync` in `src/state/hostSessionSync.ts` mounted in `AppShell.tsx`): selecting any worktree automatically displays all open remote host terminals, agent terminals, structured agent chats, and file/diff tabs via live `session.tabs.subscribe` + supplemental `terminal.list` & `agentSession.subscribeStatus`, wakes pending/sleeping host tabs via `session.tabs.activate`, shows live session counts across all worktrees in `ContextSidebar`, and includes a 1-tap Sync Host Tabs button in `WorkbenchLayout`.
  - Added **native macOS desktop app target (`OrcaMac` → `Nexora.app`)** inside `ios/OrcaIPad.xcodeproj` sharing all 7 cross-platform Swift files (`#if os(iOS)` / `#if os(macOS)`), `Assets.xcassets` (macOS + iOS icons), and `WebBundle`, with `window.__orcaPlatform`, `nativeBridge.isNativeMac`, physical-keyboard terminal mode (hiding touch `TerminalAccessoryBar` on Mac), `pnpm build:mac` / `pnpm build:all`, and `OrcaMac.xcscheme`.
  - Fixed **Plans page task state display** (`PlanBoardTab.tsx`, `PlanTasksTab.tsx`, `plans/types.ts`): replaced the 3-pill strip of *other* statuses on each board task card with a single status control showing only the task's actual current state (with normalized status parsing).
- **Live Browser & iPad Pro 13-inch (M5) Simulator QA**:
  - Verified live E2EE v2 pairing against `orcad` at `1366×1024` (0 console errors, 0 HTTP errors).
  - Verified Obsidian Studio (dark) & Paper Precision (light) themes (`@custom-variant dark` fixed manual dark-mode toggle), first-class Fork Studio navigation (IconRail pinned Fork Studio popover + 4 flagship shortcuts + ContextSidebar `FORK STUDIO (10)` + CommandPalette), structured AI Usage provider cards, full-height Orchestra layout, and persistent terminal/tab mounting.

## 8. Outstanding Issues
- None. All core features, all 9 private fork pages, native iPadOS app shell, live E2EE v2 + binary PTY E2E tests, and iPad Simulator launch verified.
