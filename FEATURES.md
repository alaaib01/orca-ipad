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

## 2. Native iPadOS App & Workstation UX

- [x] Native SwiftUI + `WKWebView` iPadOS 17+ app (`ios/OrcaIPad.xcodeproj`)
- [x] Secure custom URL scheme (`orca-ipad://app/`) via `WKURLSchemeHandler` with path-traversal protection
- [x] Adaptive 3-tier iPad layout (Compact/Portrait/Slide Over `<=768px`, Standard 11"/mini Landscape `769–1199px`, iPad Pro 13" Landscape `>=1200px`)
- [x] Split View, Slide Over, and Stage Manager support (`UIRequiresFullScreen = false`, all 4 orientations)
- [x] Recursive horizontal & vertical split-pane workbench with touch/pointer-resizable dividers
- [x] Orca visual identity: neutral monochrome Light & Dark themes, `Geist` + `SF Mono` + `Orca Nerd Font Symbols`, semantic agent & git-lane colors
- [x] Hardware keyboard shortcuts (`⌘K`, `⌘T`, `⌘\`, `⌘B`, `⌘I`, `⌘⇧F`, `⌘1–5`, `⌘S`)
- [x] Spotlight-style Command Palette (`⌘K`) across actions, worktrees, core views, and fork pages
- [x] Native iPadOS Haptics (`UIImpactFeedbackGenerator` / `UINotificationFeedbackGenerator`)
- [x] Native iPadOS Share Sheet export (`UIActivityViewController`)
- [x] Touch-safe hover guards (`@media (hover: hover)`) and safe-area / `keyboardLayoutGuide` avoidance
- [ ] Multiple simultaneous iPadOS app windows (multi-scene)
- [ ] Native APNs push notifications via local fork push gateway (`ORCA_FORK_IPAD_PUSH_GATEWAY_URL`)
- [ ] Native PDF export bridge (`IpadPdfExportBridge`)

---

## 3. Terminals & Workbench Panes

- [x] Interactive remote PTY terminals (`@xterm/xterm` + Fit + Unicode11 + WebLinks + WebGL fallback)
- [x] iPad Terminal Touch Accessory Bar (`Paste`, `Esc`, `Tab`, sticky one-shot `Ctrl`/`Alt`, arrow keys, `⌫`, `⏎`, `^C`/`^D`/`^Z`, `Clear`, `Font -/+`, `Hide Keyboard`)
- [x] Quick-launch TUI AI agents inside remote PTYs (`claude`, `codex`, `gemini`, `opencode`, `aider`, `cursor`, etc.)
- [x] Structured AI Agent Chat pane (`agentSession.*` streaming turns, Markdown rendering, collapsible tool-call cards, inline approval/question action cards, model & reasoning effort picker, `/` slash & `@` composer helpers, interrupt/cancel)
- [x] AI Vault session history & resume
- [x] Remote Code/File Editor pane (`files.read` / `files.write`, line numbers, language badge, dirty state, `⌘S` save, `.md` Source/Split/Preview toggle)
- [x] Unified & Side-by-Side Git Diff pane (unstaged/staged toggle, stage/unstage/discard, inline quick commit)
- [x] Interactive SVG Git Commit Graph pane (multi-lane palette, ref pills, tap-to-inspect commit diff)
- [ ] Embedded Chromium Browser pane (`browser.screencast` / computer-use)
- [ ] Mobile Emulator / Simulator pane
- [ ] Jupyter `.ipynb` notebook interactive kernel execution
- [ ] Audio voice dictation / speech-to-text in chat composer
- [ ] Inline diff review comment threads

---

## 4. Workspaces, Repositories, Git & Right Inspector

- [x] Projects & Git Worktrees sidebar (repo grouping, worktree switching, status & agent activity dots, Create Worktree modal, remove worktree)
- [x] Folder workspaces & execution host metadata display
- [x] Right Inspector — **Files** (remote directory tree browser, tap to open in Editor)
- [x] Right Inspector — **Search** (remote ripgrep workspace search)
- [x] Right Inspector — **Git / Source Control** (changed files, stage/unstage, commit box, tap to open Diff)
- [x] Right Inspector — **AI Vault** (provider session history)
- [x] Right Inspector — **Ports** (listening host ports)
- [x] Right Inspector — **Checks** (CI / PR check runs)
- [ ] Sparse-checkout preset editor & repository hooks editor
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
- [x] **Bots** (bot list, connector badges, bot rooms & message stream)
- [x] **Settings** — Host & Connection (status, E2EE v2 info, latency, Reconnect / Disconnect / Unpair)
- [x] **Settings** — Appearance & iPad Layout (Light / Dark / System theme, sidebar/inspector defaults)
- [x] **Settings** — AI Providers & Accounts (connected provider accounts, profiles, rate-limit summary)
- [x] **Settings** — Agents & Terminal defaults
- [x] **Settings** — Private Fork Feature Flags (live toggles for all fork flags)
- [x] **Settings** — Hardware Keyboard Shortcuts reference
- [ ] Full desktop Settings sub-panels (SSH host manager, WSL Move, Ephemeral VMs, Computer-Use permissions, MCP server editor, OAuth connector wizard)

---

## 6. Private Fork Pages (10/10 Implemented)

Organized in the 3 collapsible sidebar groups (**Workflows**, **Agent tools**, **Engineering**) with feature-flag gating:

### Workflows
- [x] **Git Control** (`fork.git-control.call` + `gitApi` fallback): 9-tab Git workbench (Graph, Commit, Branches, Worktrees, Stash, Reflog, Conflicts, PR / MR, Pipelines)
- [x] **Plans** (`fork.plans.call`): Plan list, List/Board/Focus views, task CRUD & status cycling, Run in Agent, Create Worktree, Linear & Markdown export
- [x] **Reports** (`fork.plans.call` record ops): Filterable project records/reports list + Markdown document reader with text-scale, copy, and Share Sheet
- [x] **Orchestra** (`fork.orchestra.call`): Runs tab (All/Active/Failed filter, Task Board, SVG dependency DAG, Worker Output, Decision/Gate approve & reject, model ceiling badge) + Workflows tab

### Agent tools
- [x] **Skills & Agent Context** (`fork.skills-context.call`): Projects, Catalog & Groups, Status, and Sources tabs with Preview/Apply flow
- [x] **AI Memory Maintenance** (`fork.memoryMaintenance.*`): Review (attention, consolidation proposals, audit), Memory records, Sessions (handoff & cleanup), and Activity (stats & run history)
- [x] **Prompt Refiner** (`fork.promptRefiner.*`): Two-column iPad refiner with clarifying questions, refined output, Send to Agent, and History tab
- [x] **AI Usage** (`usage.call` + `accounts.list`): Unified multi-provider rate-limit dashboard with utilization meters, reset timers, and near-limit alerts

### Engineering
- [x] **Graphify** (`fork.graphify.call`): Project list with freshness badges, Graph tab (init/update/rebuild, node/edge/community/file metrics, logs), and Semantic enrichment tab (Colab Qwen / agy backend status)
- [x] **Engineering Mastery** (`fork.mastery.call`): Overview, Programs & Roadmap, interactive Socratic Learning Workspace, Spaced Review queue, and competency progress meters

---

## 7. Non-Page Private Fork Features

- [x] Private fork feature flags (`fork.pages.enabled`, per-page flags, `fork.ipadWebParity.enabled`)
- [x] Collapsible sidebar fork groups (**Workflows**, **Agent tools**, **Engineering**)
- [x] iPad Web Parity RPC client (`fork.ipadParity.*`)
- [ ] Desktop Pet overlay, Pet Hub popover & Floating Pet OS window (`fork.pet.*`)
- [ ] Detached OS pop-out windows (`popout.html?fork=pet|plan|record`)
- [ ] Right-sidebar plugin panel full-area expand (`fork.pluginPanelExpand.enabled`)
