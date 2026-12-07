# Orca for iPad — AI Agent Developer Guide

This guide equips AI coding agents (and engineers) to safely enhance, debug, and extend **Orca for iPad** (`/Volumes/dev/orca-ipad`) with zero protocol regressions and full parity with **Orca Desktop / `orcad`** (`/Volumes/dev/orca-new`).

---

## 1. Core Architecture & Product Contract

**Orca for iPad & macOS** is a native SwiftUI + `WKWebView` workstation with two native targets (`OrcaIPad` for iPadOS 17+ and `OrcaMac` for macOS 14+) connecting to a **single remote Orca host** (`orca-new` Desktop or headless `orcad` / `orca serve`).

- **Remote-only execution**: All PTY terminals, AI coding agents, provider auth/quotas, git/worktree operations, filesystem reads/writes, and private fork workflows execute on the remote host and survive iPad disconnect or suspension.
- **Source of truth**: `/Volumes/dev/orca-new` is the authoritative backend contract (Zod schemas, RPC handlers, binary terminal framing, and desktop UX parity). Read `/Volumes/dev/orca-new` to verify wire schemas, **never modify `/Volumes/dev/orca-new`** unless the user explicitly asks for host-side changes.
- **Security model**: Web assets load from `orca-ipad://app/` (`AppSchemeHandler.swift`, secure context). Pairing credentials live in iOS Keychain (`KeychainStore.swift`). All WebSocket traffic uses **E2EE v2** (`orca-mobile-e2ee/v2`: X25519 + 32-byte nonces + HKDF-SHA256 transcript binding + `xsalsa20-poly1305` / `aes-256-gcm`).

```mermaid
flowchart LR
  Swift["SwiftUI + WKWebView<br/>(ios/OrcaIPad/*.swift)"] <--> Bridge["NativeBridge<br/>(Keychain, Clipboard, Haptics, APNs, Shortcuts)"]
  Bridge <--> Stores["Zustand Stores<br/>(connection, workspace, workbench, ui)"]
  Stores <--> Sync["Live Host Sync<br/>(hostSessionSync.ts)"]
  Stores <--> RPC["Typed Domain RPCs<br/>(src/rpc/index.ts)"]
  RPC <--> Client["OrcaRpcClient<br/>(E2EE v2 + JSON-RPC v3 + Binary Stream v1)"]
  Client <--> Host["Remote Orca Host<br/>(orca-new Desktop / orcad :6768)"]
```

---

## 2. Codebase Map

| Layer | Path | Responsibility |
|---|---|---|
| **Wire Protocol** | `src/protocol/` | `pairing.ts` (`orca://pair?code=`), `e2ee.ts` (E2EE v2), `rpc-client.ts` (`OrcaRpcClient`, `IPAD_CLIENT_CAPABILITIES`, `serverCapabilities`), `terminal-stream.ts` (binary `TerminalStreamFrame` v1, 20 opcodes) |
| **Typed RPC Layer** | `src/rpc/` | `index.ts` (singleton `orcaRpc` + `workspacesApi`, `terminalApi`, `agentLaunchApi`, `sessionTabsApi`, `agentApi`, `gitApi`, `filesApi`, `tasksApi`, `activityApi`, `automationsApi`, `artifactsApi`, `skillsApi`, `pluginsApi`, `spaceApi`, `botsApi`, `settingsApi`, `forkApi`) and `types.ts` |
| **Native iPad Bridge** | `src/native/` | `bridge.ts` (Keychain, clipboard `UIPasteboard`, haptics, Share Sheet, lifecycle, hardware shortcuts, push events; browser fallbacks) and `push.ts` (APNs registration & preferences) |
| **State & Live Sync** | `src/state/` | `connectionStore.ts`, `workspaceStore.ts` (`resolveWorktreeSelector`), `workbenchStore.ts` (per-worktree split panes & host tab reconciliation), `hostSessionSync.ts` (`useHostSessionSync`), `uiStore.ts` (theme, activeView, feature flags, `defaultAgent`) |
| **Adaptive Shell** | `src/shell/` | `AppShell.tsx` (lazy routes + `useHostSessionSync` + push routing), `IconRail.tsx`, `ContextSidebar.tsx` (Projects → Worktrees + Fork Studio), `TopBar.tsx`, `WorkbenchLayout.tsx`, `RightInspector.tsx`, `navigation.ts`, `useViewportTier.ts` |
| **Workbench Panes** | `src/workbench/` | `TerminalPane.tsx` + `TerminalAccessoryBar.tsx` + `terminalSelection.ts` + `agent-terminal/*`; `AgentChatPane.tsx` + `agent-chat/*`; `EditorPane.tsx`; `DiffPane.tsx`; `GitGraphPane.tsx` |
| **Core Pages** | `src/pages/core/` | `TasksPage`, `ActivityPage`, `AutomationsPage`, `ArtifactsPage`, `SkillsPage`, `PluginsPage`, `SpacePage`, `BotsPage`, `SettingsPage` |
| **Private Fork Pages (9)** | `src/pages/fork/` | `GitControlPage` (`git-control/*`), `PlansPage` (`plans/*`), `ReportsPage` (`reports/*`), `OrchestraPage` (`orchestra/*`), `SkillsContextPage` (`skills-context/*`), `MemoryMaintenancePage` (`memory-maintenance/*`), `PromptRefinerPage`, `UsagePage` (`usage/*`), `MasteryPage` |
| **Shared UI & Styles** | `src/components/`, `src/styles/` | `ui.tsx` (primitives), `MarkdownView.tsx`, `CodeViewer.tsx`, `DiffViewer.tsx`, `CommandPalette.tsx`, `ErrorBoundary.tsx`, `OrcaLogo.tsx`, `styles/index.css` (Tailwind v4 + Orca tokens) |
| **Native iPadOS & macOS Apps** | `ios/OrcaIPad/`, `ios/OrcaMac/` | Shared cross-platform Swift (`OrcaIPadApp.swift`, `ContentView.swift`, `WebViewContainer.swift`, `AppSchemeHandler.swift`, `KeychainStore.swift`, `NativeBridge.swift`, `PushNotificationManager.swift`) + per-platform `Info.plist` & entitlements (`OrcaIPad` & `OrcaMac` targets in `OrcaIPad.xcodeproj`) |
| **Tests & Scripts** | `tests/`, `scripts/` | `tests/protocol.test.ts` (unit), `tests/e2e-orcad.test.ts` (live `orcad` E2E), `scripts/build-ipad.sh`, `scripts/start-test-host.sh` |

**Modularity rule**: Keep top-level pages and panes concise; put feature types, sub-tabs, and modals in a sibling folder (e.g., `src/pages/fork/<feature>/*`, `src/workbench/agent-chat/*`).

---

## 3. Non-Negotiable Wire Protocol & RPC Invariants

Almost every real-world bug in `orca-ipad` comes from drifting from `/Volumes/dev/orca-new`'s strict `.strict()` Zod schemas. **Before adding or editing any RPC call, read the exact Zod schema and handler in `/Volumes/dev/orca-new`:**
- Core RPC schemas: `/Volumes/dev/orca-new/src/shared/rpc-contract/`
- Core RPC handlers: `/Volumes/dev/orca-new/src/main/runtime/rpc/methods/`
- Mobile allowlist: `/Volumes/dev/orca-new/src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts` and `runtime-rpc-mobile-agent-session-methods.ts`
- Fork RPC schemas & handlers: `/Volumes/dev/orca-new/src/shared/fork/` and `/Volumes/dev/orca-new/src/main/fork/`

### 3.1 Client & Server Capabilities (`src/protocol/rpc-client.ts`)
- Exact capability strings are checked literally by `orca-new`:
  - Example: `'agentSession.create.message.v1'` is **camelCase** (`agentSession`), NOT `'agent-session.create-message.v1'`.
- **Never advertise a client capability you do not implement**:
  - Do NOT add `'agent-session.current-requests.v1'` unless implementing `agentSession.currentRequests` pagination (otherwise host withholds pending prompts from frames).
  - Do NOT add `'session-tabs.tab-delta.v1'` unless implementing tab-delta reconstruction (without it, host sends full `tabs[]` on every `session.tabs.subscribe` frame).
- **Gate strict optional request fields** on `orcaRpc.hasServerCapability(cap)` (populated from `status.get` in `connectionStore.ts`) so older hosts never reject unknown keys.

### 3.2 Structured Agent Chat Mutation Envelopes (`src/rpc/index.ts`)
Every `agentSession.*` write RPC requires a strict `MutationEnvelope` built with `createMutationEnvelope(method, sessionId, fields, expectedRuntimeFence)`:
- `clientOperationId`: MUST match `/^(\d{13})-[0-9a-f]{32}$/` via `generateAgentOperationId()`. Plain UUIDs fail timestamp parsing.
- `expectedRuntimeFence`: MUST be `null` **only** on `agentSession.create`, and a positive integer (`>= 1`) on all other mutations.
- `payloadFingerprint`: SHA-256 of canonical recursively-sorted `{ method, sessionId, fields }` (`canonicalizeAgentSessionValue` omits `undefined` keys).
- **Non-obvious fingerprint `method` strings**:
  - `agentSession.respondToApproval` hashes with method **`'agentSession.respondTo:approval'`**
  - `agentSession.respondToQuestion` hashes with method **`'agentSession.respondTo:question'`**
- **Exclude non-fingerprinted keys**: `tabPlacement` on `create`, `retryUnknown` on `send`. Do NOT pass `userConversationName` inside `agentSession.create` (`CreateIntentParams` is `.strict()` and rejects it — call `agentSession.rename` after create instead).
- **Unwrap every mutation result** with `unwrapAgentSessionMutation<T>(raw)`: `agentSession.*` mutations return `{ ok: true, fence, cursor, value } | { ok: false, refusal }` instead of throwing JSON-RPC errors.
- **Canonical journal items (`AgentJournalRenderItem`)**:
  - All structured payloads live under `item.body` (`body.kind`: `'message' | 'tool-call' | 'diff' | 'approval' | 'question' | 'status' | 'turn'`), never top-level.
  - Always sort journal items by `(sequence, sequenceIndex ?? 0)`, never by `observedAt` or insertion order.
- **`respondToQuestion` XOR rule**: Send **either** `answers: AgentSessionQuestionAnswer[]` **or** `optionId: string` — never both.

### 3.3 Worktree & Folder Workspace Selectors (`resolveWorktreeSelector`)
Always resolve worktree selectors via `resolveWorktreeSelector({ worktreeId, cwd, fallbackToFloating })` from `@/state`:
- Git worktree → `id:<worktreeId>`
- Standalone folder workspace → `id:folder:<folderId>` (sending `id:<folderId>` fails with `selector_not_found`)
- Empty worktree for Agent Terminals → `'__floating__'` (sending `''` fails strict Zod)

### 3.4 Terminals & Live Per-Worktree Session Sync
- `terminal.create` / `terminal.createAgentSession` return `{ terminal: { handle, launchAgent, connected, ... } }`. Always unwrap with `normalizeTerminalSessionInfo`.
- `terminal.updateViewport` requires `{ terminal, client: { id, type: 'mobile' }, viewport: { cols, rows }, claim?: true }`. (`terminal.resizeForClient` is NOT in the mobile allowlist.)
- `terminal.unsubscribe` requires `{ requestId }` (pass `subHandle.id`), NOT `{ terminal }`.
- `terminal.ensureAgentSession` requires `{ kind: 'explicit', worktree, agent, providerSession: { key: 'session_id' | 'conversation_id', id, transcriptPath?, effort? } }` (`cursor` and `antigravity` use `'conversation_id'`; others use `'session_id'`).
- **Agent Terminal launch order** (`TerminalPane.tsx`): `agent.launch` (`surface: 'terminal'`) → fallback to `terminal.createAgentSession` → fallback on `agent_session_legacy_required` to `terminal.create({ command })`. Reuse one `clientOperationId` per creation attempt for idempotent replay.
- **Per-worktree sync (`hostSessionSync.ts` + `workbenchStore.ts`)**:
  - `workbenchStore.syncHostTabs` reconciles remote tabs **in place** without changing existing `tab.id`, so mounted xterm buffers and chat streams are never unmounted.
  - Never spawn a new PTY for a synced tab with `metadata.pendingHostTab === true`; call `sessionTabsApi.activate` to wake it and wait for `tab.terminalId` to arrive.
  - Never unmount inactive tabs in `WorkbenchLayout.tsx` — keep them mounted with CSS `hidden`.

### 3.5 Private Fork & Data Normalization Gotchas
- **Git Control (`fork.git-control.call`)**: All repo-scoped ops require `cwd` (absolute path), **not** `repoPath`.
- **Skills & Context (`fork.skills-context.call`)**: Write ops (`saveConfig`, `apply`, `group`) use a two-step `confirm_required` / `confirmToken` flow — handle `ForkRpcError` with `err.code === 'confirm_required'`.
- **AI Usage**: Live quotas, accounts, plans, credits, and reset timers come from `accounts.list({ refreshUsage: true })` + `accounts.subscribe`. `usage.call` is **only** for token/cost analytics on 4 prefixes (`claudeUsage`, `codexUsage`, `openCodeUsage`, `museUsage`) and requires `{ scope, range }`.
- **Memory Maintenance (`fork.memoryMaintenance.*`)**: Passes `hostId: 'local'` and enforces model ceiling (`<= claude-sonnet-5-5`, effort `low`/`medium`).
- **Primitive-safe React rendering**: Always normalize nested provider objects (e.g., Linear `state`/`assignee`/`team`, GitHub `assignees`) into strings/primitives in `src/rpc/index.ts` before storing in React state to prevent React Error #31 crashes.
- **No Graphify**: Graphify was intentionally removed from `orca-ipad` (9 fork pages total). Do not re-add it.

---

## 4. iPadOS Native Shell, Touch UX & Design System Invariants

### 4.1 Native iOS / Xcode Safety (`ios/OrcaIPad/`)
- **Never overwrite** `DEVELOPMENT_TEAM = 76Y3RA785B` or `PRODUCT_BUNDLE_IDENTIFIER = com.orca.ipad.workstation` in `ios/OrcaIPad.xcodeproj/project.pbxproj` (changing the bundle ID breaks Keychain persistence and APNs registration on the user's iPad).
- **Preserve `OrcaIPad.entitlements`** (`aps-environment`) and `Info.plist` (`UIBackgroundModes: remote-notification`, `NSLocalNetworkUsageDescription`, `UIRequiresFullScreen = false`).
- **Keep `AppIcon.png` opaque** (1024×1024 PNG with `hasAlpha: no` — alpha margins produce a white border on iPadOS).
- Any new `NativeBridge.swift` message handler MUST verify main-frame `orca-ipad://app` origin and provide a graceful browser fallback in `src/native/bridge.ts` so `pnpm dev` keeps working.

### 4.2 Hybrid Terminal Touch Selection & Keyboard (`TerminalPane.tsx`)
When editing `TerminalPane.tsx` or `WebViewContainer.swift`, **preserve all five invariants**:
1. Toolbar buttons, selection pills, and `TerminalAccessoryBar` call `e.preventDefault()` on `onPointerDown`/`onMouseDown` (`keepFocus`) so tapping them never blurs xterm's textarea (preventing the iPad software keyboard from closing and reopening).
2. `WebViewContainer.swift` sets `inputAccessoryView = nil` on `WKContentView` to hide WebKit's redundant `< > Done` bar.
3. Touch gestures use non-passive native listeners: clean tap focuses without bounce, long-press (`420ms`) seeds in-place word selection with custom start/end drag handles (`terminalSelection.ts`) and edge auto-scroll over live colored xterm.
4. Clipboard copy/paste uses `nativeBridge.copyText` / `nativeBridge.readText` (`UIPasteboard` on iPadOS, `navigator.clipboard` fallback in browser).
5. Hardware keyboard shortcuts (`⌘C`, `⌘V`, `⌘A`, `⌘K`, `⌘T`, `⌘\`, `⌘B`, `⌘I`, `⌘S`, `⌘1–5`) must never hijack `Ctrl` keys needed by remote shells/TUIs.

### 4.3 UI & Visual Identity Conventions
- **Tokens**: Neutral Orca monochrome Light & Dark themes in `src/styles/index.css` (`@custom-variant dark`). Use semantic classes (`bg-card`, `bg-surface`, `bg-sidebar`, `bg-editor-surface`, `border-border`, `text-foreground`, `text-muted-foreground`, `text-ai-action`, `text-success`, `text-warning`, `text-destructive`). Never hardcode raw hex backgrounds/text outside xterm themes.
- **Shared primitives (`src/components/ui.tsx`)**: Always reuse `Button`, `IconButton`, `Badge`, `Modal` (prop is **`maxWidthClass`**, NOT `width`), `StatusDot`, `ErrorBanner`, `EmptyState`, `LoadingState`, `cn`.
- **Logo**: Use inline `currentColor` `<OrcaLogo />` (`src/components/OrcaLogo.tsx`) — never image-filter hacks.
- **Defaults & Ergonomics**:
  - Sidebar projects open **collapsed** by default (`expandedProjects: {}`).
  - Default AI agent is **`'claude'`** across settings, launchers, and panes.
  - Gate hover styles behind `@media (hover: hover)` (`.hover-surface`, `.hover-text-fg`) so touch taps don't stick.
  - Keep touch targets comfortable (`>= 32–40px` height) and wrap pages/panes in `ErrorBoundary`.
  - Support all 3 responsive tiers from `useViewportTier.ts`: Compact (`<= 768px`, portrait/Slide Over), Standard (`769–1199px`, 11" landscape), Large (`>= 1200px`, 13" Pro landscape).

---

## 5. Recipes for Common Enhancements

### Add a New Core or Private Fork Page
1. Verify all RPC methods & Zod schemas in `/Volumes/dev/orca-new`.
2. Add typed RPC methods to `src/rpc/index.ts` and types to `src/rpc/types.ts`.
3. Create `src/pages/fork/<Feature>Page.tsx` (plus `src/pages/fork/<feature>/*` for tabs/modals) and export it from `src/pages/fork/index.ts`.
4. Register the view ID in `src/state/uiStore.ts` (`TopLevelViewId` + `ForkFeatureFlags`), `src/shell/navigation.ts`, `src/shell/AppShell.tsx` (lazy import + `ActivePageRouter`), and `src/components/CommandPalette.tsx`.
5. Update `FEATURES.md` and `IMPLEMENTATION.md`.

### Add a New Workbench Pane Kind
1. Add the kind to `PaneTabKind` and duplicate-matching rules in `src/state/workbenchStore.ts`.
2. Render it in `PaneContent` and `tabKindIcon` in `src/shell/WorkbenchLayout.tsx`.
3. If the host tracks this tab type in `session.tabs`, map it in `buildSyncedHostTabs` (`src/state/hostSessionSync.ts`).

### Add a New Native iPadOS Bridge Capability
1. Implement the Swift handler in `ios/OrcaIPad/NativeBridge.swift` (validate `orca-ipad://app` origin).
2. Expose a typed async wrapper in `src/native/bridge.ts` with a clean browser fallback for `pnpm dev`.
3. Verify compilation with `bash scripts/build-ipad.sh --sim`.

---

## 6. Verification Workflow (Required Before Finishing Any Change)

Always run the full verification suite from `/Volumes/dev/orca-ipad`:

```bash
pnpm typecheck && pnpm test && bash scripts/build-ipad.sh --sim
```

What each step checks:
1. **`pnpm typecheck`** (`tsc --noEmit`): Must pass with **0 errors**.
2. **`pnpm test`** (`vitest run`):
   - `tests/protocol.test.ts`: E2EE v2, pairing, binary terminal framing, mutation envelope canonical SHA-256 fingerprints, task normalization, terminal selection geometry, canonical journal projection, and per-worktree host tab reconciliation.
   - `tests/e2e-orcad.test.ts`: Spawns a real isolated headless `orcad` process from `/Volumes/dev/orca-new/out/orcad` and tests real E2EE v2 pairing, workspace/files RPCs, real PTY + binary streaming + reconnect survival, `agentSession.create`/`options`/`history`/`rename`/`setOption`/`close`, `session.tabs.list`, `preflight.installedAgents`, `gitApi`, and `forkApi`.
   - **Rule**: Whenever you add or fix an RPC adapter or wire contract, add a unit test in `tests/protocol.test.ts` and (when testable against headless `orcad`) a live assertion in `tests/e2e-orcad.test.ts`.
3. **`bash scripts/build-ipad.sh --sim`**: Builds the production Vite bundle (`dist/web`), syncs it to `ios/OrcaIPad/WebBundle`, and compiles the Xcode iPadOS Simulator target (`** BUILD SUCCEEDED **`).
4. **Docs**: Update `FEATURES.md` and `IMPLEMENTATION.md` in the same change whenever capabilities, architecture, or verified behavior change.

---

## 7. High-Impact Enhancement Roadmap

Prioritized areas (tracked against unchecked items in [FEATURES.md](./FEATURES.md)) where AI agents can add the most value next:

1. **QR Code Camera Pairing (`AVCaptureSession` + `NativeBridge`)**: Native iPad camera scanner in `PairingView` to scan `orca://pair?code=...` directly from Orca Desktop without copy/paste.
2. **Cloud Relay Transport (`cloud/apps/relay`)**: Support `pairing.relay` offers in `src/protocol/e2ee.ts` (`transport: 'relay'`, `relayHostId`) and `OrcaRpcClient` so iPad connects outside LAN/Tailscale.
3. **Structured Chat Text-Append Streaming (`textAppend: 1` / `toolOutputAppend: 1`)**: Implement the ~60-line LRU base reader (`agent-session-text-append.ts` in `orca-new`) to slash streaming bandwidth on cellular/VPN links.
4. **Embedded Browser Screencast Pane (`browser.screencast`)**: Interactive remote Chromium pane inside `WorkbenchLayout` with touch-to-click/scroll forwarding and URL bar.
5. **Inline Diff Review Comments & Staging**: Line-level comment threads and hunk staging in `DiffPane.tsx` and `GitControlPage`.
6. **Multi-Window iPadOS Support (Stage Manager Scenes)**: `UIApplicationSupportsMultipleScenes` so users can open two worktrees or Workbench + Plans side-by-side in separate iPadOS windows.
7. **Native PDF Export (`IpadPdfExportBridge`) & Voice Dictation**: Export Plans/Reports to PDF via `WKWebView.createPDF`, and add iOS dictation / speech-to-text button in `AgentChatPane` composer.
8. **Extended Desktop Settings Sub-Panels**: SSH host manager, MCP server editor, sparse-checkout presets, and repository hooks editor.
