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
| **Typed RPC Layer** | `src/rpc/` | `index.ts` (singleton `orcaRpc` + `workspacesApi`, `terminalApi`, `agentLaunchApi`, `sessionTabsApi`, `agentApi`, `gitApi`, `filesApi`, `tasksApi`, `activityApi`, `automationsApi`, `artifactsApi`, `skillsApi`, `pluginsApi`, `spaceApi`, `botsApi`, `settingsApi`, `forkApi`), `types.ts`, and `agentSessionTextAppend.ts` (`createTextAppendReader`, live-text delta reconstruction) |
| **Native iPad Bridge** | `src/native/` | `bridge.ts` (Keychain, clipboard `UIPasteboard`, haptics, Share Sheet, lifecycle, hardware shortcuts, push events; browser fallbacks) and `push.ts` (APNs registration & preferences) |
| **State & Live Sync** | `src/state/` | `connectionStore.ts`, `workspaceStore.ts` (`resolveWorktreeSelector`), `workbenchStore.ts` (per-worktree split panes & host tab reconciliation), `hostSessionSync.ts` (`useHostSessionSync`), `uiStore.ts` (theme, activeView, feature flags, `defaultAgent`) |
| **Adaptive Shell** | `src/shell/` | `AppShell.tsx` (lazy routes + `useHostSessionSync` + push routing), `IconRail.tsx`, `ContextSidebar.tsx` (Projects → Worktrees + Fork Studio), `TopBar.tsx`, `WorkbenchLayout.tsx`, `RightInspector.tsx`, `navigation.ts`, `useViewportTier.ts` |
| **Workbench Panes** | `src/workbench/` | `TerminalPane.tsx` + `TerminalAccessoryBar.tsx` + `terminalSelection.ts` + `agent-terminal/*`; `AgentChatPane.tsx` (small container) + `agent-chat/*` (see below); `EditorPane.tsx`; `DiffPane.tsx`; `GitGraphPane.tsx` |
| **Core Pages** | `src/pages/core/` | `TasksPage`, `ActivityPage`, `AutomationsPage`, `ArtifactsPage`, `SkillsPage`, `PluginsPage`, `SpacePage`, `BotsPage`, `SettingsPage`, `AgentSetupPage` (+ `agent-setup/*`: one file per tab, `useAgentSetupStore.ts`, pure helpers in `types.ts`/`locate.ts`) |
| **ai-setup backend** | `host-helper/`, `src/rpc/aiSetupHelper.ts` | `aisetup_helper.py` + `aisetup_store.py` (stdlib Python plus `psql`, run on the host from `~/.local/state/ai-setup/app/`, an Orca folder project; ai-setup's files live in the agent-store `ai_setup_*` tables) bundled via `?raw` and deployed with `files.write`; `AiSetupHelperClient` writes `inbox/<id>.json`, runs it through the `serve` service or a short-lived `terminal.create` command, and polls `outbox/<id>.json` / `.log`. Add an op in the backend's `OPS` table (validate every path/argument there; ops that change draft files go in `DRAFT_WRITES` so they reach the database), then call it from the page; keep `test_aisetup_helper.py` (throwaway Postgres via `pg_fixture.py`) and `tests/e2e-agent-setup.test.ts` green |
| **Agent Setup page** | `src/pages/core/AgentSetupPage.tsx`, `src/pages/core/agent-setup/*` | One tab per file; shared state in `useAgentSetupStore` (`snapshot` result: `status`, `overview`, `rules`, `coverage`; `call` sets the page banner, `callQuiet` does not, `runJob` streams into the console). The page passes `scanPaths` (every Orca repo except the backend home, plus non-archived worktrees) so `snapshot {paths}` returns the **coverage** scan; `coverage` is `null` on an older backend, so every consumer tolerates it. Pure, unit-tested helpers live in `agent-setup/types.ts` (`attentionItems` for the Overview "Needs attention" list, `groupCoverage`/`filterCoverage`, `collectScanPaths`, `coverageTone`); the selected tab is remembered under `orca.agentSetup.tab`. `FileEditorModal` reads and writes through the backend (`file.read` / `file.write` with `expectedSha`, error code `conflict`), never the host folder. `tests/agent-setup-render.test.ts` renders every tab from a real backend snapshot (skipped without Postgres) and from hand-made data in `tests/support/aiSetupFixture.ts` |
| **Private Fork Pages (9)** | `src/pages/fork/` | `GitControlPage` (`git-control/*`), `PlansPage` (`plans/*`), `ReportsPage` (`reports/*`), `OrchestraPage` (`orchestra/*`), `SkillsContextPage` (`skills-context/*`), `MemoryMaintenancePage` (`memory-maintenance/*`), `PromptRefinerPage`, `UsagePage` (`usage/*`), `MasteryPage` |
| **Shared UI & Styles** | `src/components/`, `src/styles/` | `ui.tsx` (primitives), `MarkdownView.tsx`, `CodeViewer.tsx`, `DiffViewer.tsx`, `CommandPalette.tsx`, `ErrorBoundary.tsx`, `OrcaLogo.tsx`, `styles/index.css` (Tailwind v4 + Orca tokens) |
| **Native iPadOS & macOS Apps** | `ios/OrcaIPad/`, `ios/OrcaMac/` | Shared cross-platform Swift (`OrcaIPadApp.swift`, `ContentView.swift`, `WebViewContainer.swift`, `AppSchemeHandler.swift`, `KeychainStore.swift`, `NativeBridge.swift`, `PushNotificationManager.swift`) + per-platform `Info.plist` & entitlements (`OrcaIPad` & `OrcaMac` targets in `OrcaIPad.xcodeproj`) |
| **Agent Chat modules** | `src/workbench/agent-chat/` | `useAgentChatSession.ts` (state, subscription stream, actions; `ChatModals` also calls `agentApi` for its own modals), `ChatHeader`, `ChatTranscript`, `ChatSetupCard`, `ChatComposer`, `ChatModals`, `PromptCards` (approval/question), `MessageItems`, `QueuedMessagesRail`, `journalProjection.ts` (pure journal → timeline, optimistic sends, backoff), `types.ts`; `RecoveryCards` (usage-limit / interrupted / restart-resume cards above the composer), `ChatComposer`; `composer/*` (`pickerLogic`, `PickerPopover`, `historyRecall`, `draftStorage`, `useComposerDraft`, `lostAck`, `enterKey`, `useSoftwareKeyboard`; reply: `ReplyStrip`, `replyStore`, `replyQuote`, `refusedSend`; send intent: `sendIntent`, `followUpPref`, `SendControl`, `useChordPreview`; attachments: `useComposerAttachments`, `attachmentRules`, `attachmentSizes`, `attachmentLedger`, `imageConvert`, `heicHeader`, `thumbnail`); `composer/dictation/*` (`hostDictation`, `micCapture`, `pcm`, `dictationLogic`, `dictationPhase`, `useDictation`, `DictationControls`); `session/*` (`currentRequests`, `currentRequestsController`, `continuation`, `useSessionRecovery`, `sendRefusal`, `hostFind`, `useHostFind`); `transcript/*` (`toolRuns`, `ToolRunRow`, `turns`, `TurnBlock`, `scroll`, `filePath`, `stable`, `liveItems`, `LiveElapsed`, `TranscriptChild`; windowing: `windowing`, `useRowWindow`; `outline`, `OutlineRail`; `pacedText`, `usePacedText`; images: `chatImage`, `ChatImages`, `galleryStore`, `galleryMath`, `ImageGallery`; `TranscriptSkeleton`) |
| **Tests & Scripts** | `tests/`, `scripts/` | `tests/protocol.test.ts`, `tests/chat-rpc.test.ts`, `tests/chat-session.test.ts`, `tests/chat-composer.test.ts`, `tests/chat-transcript.test.ts`, `tests/chat-ui-logic.test.ts`, `tests/chat-polish.test.ts`, `tests/composer-*.test.ts`, `tests/session-*.test.ts`, `tests/transcript-*.test.ts`, `tests/ui-modal.test.ts`, `tests/editor-line.test.ts` (unit), `tests/e2e-orcad.test.ts` (live `orcad` E2E), `scripts/build-ipad.sh`, `scripts/start-test-host.sh` |

**Modularity rule**: Keep top-level pages and panes concise; put feature types, sub-tabs, and modals in a sibling folder (e.g., `src/pages/fork/<feature>/*`, `src/workbench/agent-chat/*`). In agent chat, `AgentChatPane.tsx` only wires `useAgentChatSession` to the presentational components; put pure logic (ranking, folding, scroll math, draft storage) in `composer/*` or `transcript/*` as plain `.ts` files with unit tests, and keep RPC/stream/timer side effects in `useAgentChatSession.ts`.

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
  - The optional-model capability is `'agent-session.options.optional-model.v1'` (not `'agent-session.optional-model.v1'`). With it the host may omit `options.current.model`: treat a missing model as unknown (`optionsCurrentModel(opts)` returns `undefined`), never invent a model entry.
- **Never advertise a client capability you do not implement**:
  - `'agent-session.current-requests.v1'` is advertised because `agentSession.currentRequests` paging is implemented (`session/currentRequests*.ts`); the host then leaves pending prompts out of frames. Remove the string if that paging is ever removed.
  - Capabilities that are **checked, not advertised** (read with `orcaRpc.hasServerCapability`): `agent-session.send-usage-limit-continuation.v1` gates `usageLimitContinuationOfTurnItemId` on `send` (`session/continuation.ts`); `agent-session.find.v1` gates host `agentSession.find` (`session/hostFind.ts`) and `orca-new` defines no such string, so no host advertises it and search is local. Dictation has **no** capability string: the mic shows only when `speech.models.list` answers (`composer/dictation/dictationLogic.ts`), then uses `speech.dictation.start/chunk/finish/cancel`.
  - Do NOT add `'session-tabs.tab-delta.v1'` unless implementing tab-delta reconstruction (without it, host sends full `tabs[]` on every `session.tabs.subscribe` frame).
  - `'mobile.task-folders.v1'` is a **client** capability in `orca-new` (`MOBILE_RUNTIME_CAPABILITIES`): with it the host adds `mobileFileRoot` to `worktree.show` and lets task-folder files through the mobile file methods. This client does not implement that, so it is **not advertised**; Task Folder Git status/diff (`git.taskFolderStatus`, `git.taskFolderMemberDiff`) work without it.
  - Methods not in the mobile allowlist (`window.*`, workspace layout, `agentCliUpdate.consent*`/`auto*`, `bots.imessage.setup`) must not be called; verify in `runtime-rpc-mobile-method-routing.ts` before adding any call. Older-host handling lives in `src/rpc/hostSupport.ts` (`isMethodNotFound`, `isHostUnsupported`, `UPDATE_HOST_MESSAGE`).
- **Gate strict optional request fields** on `orcaRpc.hasServerCapability(cap)` (populated from `status.get` in `connectionStore.ts`) so older hosts never reject unknown keys.

- **File mutation owner fence**: hosts with `files.mutation-ownership.v1` refuse `files.write/createFile/createDir/delete/rename` without `expectedExecutionHostId` ("Remote file changes require a newer Orca client"). `filesApi` adds `expectedExecutionHostId: 'local'` through `fileMutationOwner()` when the capability is advertised, and retries once with it when a host demands it without advertising it. Never call those methods with `orcaRpc.call` directly.

### 3.2 Structured Agent Chat Mutation Envelopes (`src/rpc/index.ts`)
Every `agentSession.*` write RPC requires a strict `MutationEnvelope` built with `createMutationEnvelope(method, sessionId, fields, expectedRuntimeFence)`:
- `clientOperationId`: MUST match `/^(\d{13})-[0-9a-f]{32}$/` via `generateAgentOperationId()`. Plain UUIDs fail timestamp parsing.
- `expectedRuntimeFence`: MUST be `null` **only** on `agentSession.create`, and a positive integer (`>= 1`) on all other mutations.
- `payloadFingerprint`: SHA-256 of canonical recursively-sorted `{ method, sessionId, fields }` (`canonicalizeAgentSessionValue` omits `undefined` keys).
- **Non-obvious fingerprint `method` strings**:
  - `agentSession.respondToApproval` hashes with method **`'agentSession.respondTo:approval'`**
  - `agentSession.respondToQuestion` hashes with method **`'agentSession.respondTo:question'`**
- **Exclude non-fingerprinted keys**: `tabPlacement` on `create`, `retryUnknown` on `send`. Do NOT pass `userConversationName` inside `agentSession.create` (`CreateIntentParams` is `.strict()` and rejects it — call `agentSession.rename` after create instead).
- **Unwrap every mutation result** with `unwrapAgentSessionMutation<T>(raw)`: `agentSession.*` mutations return `{ ok: true, fence, cursor, value } | { ok: false, refusal }` instead of throwing JSON-RPC errors. `value` may be absent on an `ok: true` reply; the unwrapper still takes the reply's `fence`/`cursor` (it only falls back to fence 1 when the reply carries none), so callers never store a bogus fence that makes later mutations stale.
- **Idempotent retries**: `agentApi.send` and `agentApi.create` accept an optional `clientOperationId` (validated with `isAgentOperationId`; generate with `generateAgentOperationId()`). After a lost reply, retry with the **same id and identical payload** (for `create`, also the same `sessionId`) so the host replays its recorded outcome instead of delivering twice; the `payloadFingerprint` is then identical. `send` also takes `retryUnknown: true` (host `SendParams.retryUnknown`); it is a top-level param and is **not** part of the fingerprint, so adding it never changes the digest. `agentApi.create` throws on an empty worktree selector, and `agentApi.history` drops `fromSequence` unless `direction === 'before'` with a cursor and `fromSequence < cursor.sequence` (host refinement).
- **Queued messages wire shape**: the host card is `{ messageId, position, body: AgentJournalMessageItem, state: 'waiting' | 'returned', batchRevision?, batchBlock?, paused?, pausedReason?, returnedReason?: string | null, returnedRejection?: { kind, ... }, steers?, itemOwner? }`. The words are in `body.blocks`, not a top-level `text`. Always run cards through `normalizeQueuedMessage(raw)` (`text` = text blocks joined with `'\n'`; `returnedRejection` becomes a plain string label: rejection kind, else `returnedReason`, never an object; raw `body` kept). `expectedBodyFingerprint` for `queuedMessageUpdate`/`queuedMessageEditHold` is `await agentSessionSendBodyFingerprint(sessionId, message.body)`: sha256 of canonical `{ method: 'agentSession.send', sessionId, fields: { body } }` with sender metadata (`from`, `typedBy`, `origin`, `asker`, `itemOwner`, …) stripped from message bodies. The client advertises neither `queued-image-cards.v1` nor the image/skills edit capabilities, so image cards are not published to it.
- **Live text streaming (`textAppend`)**: `agentApi.subscribe` requests `capabilities.textAppend: 1` only when the host advertises `agent-session.text-append.v1`, and `toolOutputAppend: 1` only with `agent-session.tool-output-append.v1`; pass `appends: false` to reopen without them. With appends on, every frame (snapshot, reset, batch, in order, one subscription) MUST go through `createTextAppendReader({ toolOutputAppend })` (`src/rpc/agentSessionTextAppend.ts`), which rebuilds whole items and returns `{ ok: false }` on a mismatch; the caller must then discard the stream and resubscribe with `appends: false`. Rules mirrored from the host: bases are unfinished assistant/reasoning single-text replies (and running tool-call output heads with `toolOutputAppend`), capped at 8 (16 with tool output) and evicted oldest-first; snapshot/reset and an epoch change clear all bases; `removedItemIds` drop bases; a delta must start exactly at the held base length. Live text is only streamed to a subscriber that registered a shown `liveTextViewer`.
- **Hashing needs a secure context**: `sha256Hex` throws a descriptive error when `crypto.subtle` is missing (plain-HTTP browser); never fall back to a weaker or fake digest.
- **Chat stream handling (`useAgentChatSession.ts`)**:
  - The subscription reopens with jittered backoff (`createReconnectBackoff`, reset once a stream has delivered frames for a stable period); `isFinalStreamError` codes stop retrying. A `textAppend` reader mismatch reopens the session's stream with `appends: false` and keeps appends off until the session changes.
  - Async callbacks (history, options, commands, subscription frames) check `sessionIdRef.current` against the session they started for and drop stale results; the journal cursor only advances within an epoch.
  - Sends are optimistic bubbles keyed by `clientMessageId` (also the send's `clientOperationId`). They retire against the journal by that id, never by text equality; the host's accepted-send submissions (`applySubmissionsToSends`) mark them accepted. An unknown outcome is retried up to 3 times with the same id plus `retryUnknown`; a bubble that still fails shows **Send again** / **Edit** (back to the composer); a resend uses a **new** id. A pending bubble also retires when the host's queued card carries its `clientMessageId` (`sendsHandedToQueue`).
  - **Lost-ack hold** (`composer/lostAck.ts`, driven by `useAgentChatSession.ts`): after an unknown outcome the bubble stays pending for a **connected-time** deadline (time with the host out does not count). With `agent-session.send-recorded.v1`, `agentApi.sendRecorded` is asked after ~20 s: `recorded=false` → "Not sent"; `recorded=true` → keep waiting for the stream and re-ask every 60 s, at most 6 asks per `clientMessageId` (the count and a generation token live per deadlines + id, so re-holding a send never doubles the flow and a stale ask result is ignored), then "Couldn't confirm"; a failed ask over a dropped link re-holds instead of settling. Without the capability the bubble settles "Couldn't confirm" after ~30 s. Change the decision only in `decideLostAck`. `unconfirmedClientMessageIds` is unused by design (`orca-new` marks it legacy; this client never attaches it).
  - **Rendering**: transcript rows are memoized (`stabilizeRows`, `useStableCallback`); live timers live in leaf components (`LiveElapsed`, `TurnBar`) so a tick never re-renders rows; `WorkingAnnouncer` announces Working/Done. `role="alert"` only for failures newer than the loaded history (`transcript/liveItems.ts`: compares the host's `(sequence, sequenceIndex)` from `projection.sequenceMeta`, never the projection's positional fallback sequence; an unseen item older than everything held is history, one inside the known range is a late live arrival). `firstSeenAt` caches per session + real item id (LRU; ids without one are not cached).
  - **Recovery cards** (`session/useSessionRecovery.ts`, `RecoveryCards.tsx`): usage-limit, Orca-stop interruption (`agentSession.continueInterrupted`) and host restart (`restartResumable` / `restartContinue` / `restartResumableDismiss`) show above the composer. The usage-limit continue adds `usageLimitContinuationOfTurnItemId` to `send` only when the host advertises `agent-session.send-usage-limit-continuation.v1`.
  - **Send intent** (`composer/sendIntent.ts`): default is queue; the Send-menu follow-up default persists in `localStorage` key `orca-ipad:chat-follow-up-default`. Cmd/Ctrl+Enter sends the alternate way, Cmd/Ctrl+Shift+Enter steers the head queued card. Steering is offered only when `options.steering === 'inject'` **and** the session has `supportsSendOptions`; otherwise there is one way to send.
  - **Refused sends**: `dispatchSend` returns a boolean (accepted or not); a refused usage-limit Continue shows a failed state on the card. A refusal that arrives after the pane switched sessions is stashed per draft key (`session/staleRefusal.ts`, max 20 entries) and restored by that session's composer when the user returns, only if it is still empty.
  - **Reply** (`composer/replyStore.ts`, `replyQuote.ts`, `refusedSend.ts`): one reply store per chat pane; the quote goes into the message body (as in `orca-new`). A refused send restores the typed text (not the quoted body) and the reply target. Restores never drop words (`mergeRefusedText`: the refused text first, anything typed meanwhile after it); **Edit** on a failed bubble merges the same way, and ArrowUp history recall leaves the reply quote out.
  - **Send guards** (`useAgentChatSession.ts`): a message sent while the chat's first send is still creating its session waits for that create (`creatingRef`) and then queues into the created session, never a second create. A typed built-in slash command clears the line at once and runs once (`slashRunningRef`); a failure gives the line back. Canned sends (Regenerate, starter cards, auto-submit) never take the composer's attached images/skills (`composerAttachments`, true only for the composer's own text and the reply path). `switchSession` clears the composer: the text stays in the old session's draft, its images wait in `staleRefusal` for that session.
  - **Dictation**: a chunk failure stops the mic and timer; a hidden tab (inactive in its pane, `useTabShown` in `ChatComposer.tsx`) stops a recording, keeping its text; "Transcribing…" has a Cancel.
  - **Attachments** (`composer/attachmentRules.ts`): images only; HEIC/HEIF/TIFF convert to JPEG (long edge capped at 4000 px, under the WebView canvas limit); limits mirror `orca-new`: 20 images, 50 MB each, 64 MB total; SVG is accepted as a file but not previewed.
  - **Transcript images** (`transcript/chatImage.ts`): only host-served images load (`agentSessionAttachment.read` or `files.readChatImage`), 2 concurrent reads, a count- and byte-bounded LRU cache; a failed read keeps the chip. Windows drive-letter paths (`C:\x`, `C:/x`, `file:///C:/x`) count as host paths, not URL schemes. Workspace images stay cached for the session with no invalidation (the host reply carries no mtime): a known limitation. The image viewer ignores zoom keys when Cmd/Ctrl/Alt is held (`galleryMath.ts`).
  - While `agentSession.commands` reports `commandsPending`, re-poll about every 10 s for up to ~5 min.
  - Prompt cards (approval/question) lock after the first answer to prevent double-answers and gate structured answers on the host's capability (`supportsStructuredAnswers`).
- **Socket replacement**: any path that drops a socket without the normal close handler (`closeSocketOnly`, foreground verification, `connect` replacing a socket) rejects all pending requests and closes every subscription once, so consumers resubscribe; `subscribe` calls `onError` when the subscribe frame cannot be sent.
- **Canonical journal items (`AgentJournalRenderItem`)**:
  - All structured payloads live under `item.body` (`body.kind`: `'message' | 'tool-call' | 'diff' | 'approval' | 'question' | 'status' | 'turn'`), never top-level.
  - Always sort journal items by `(sequence, sequenceIndex ?? 0)`, never by `observedAt` or insertion order.
- **MCP App rows**: a `tool-call` body or block may carry `mcpApp` (`{ server, tool, resourceUri, ... }`). `readMcpAppRef` keeps only `server`/`tool` strings and the row shows "MCP App - open on desktop". The iPad does not implement the app iframe/model-context flow, so it never calls `agentSession.mcpAppDocument/CallTool/ReadResource/SetModelContext`.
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
  - **Reopen closed tab** (`reopenClosedHostTab` in `hostSessionSync.ts`): after `session.tabs.reopenClosed` succeeds, un-dismiss only that tab (`undismissReopenedHostTab`) and re-sync with `forceSyncActiveWorktree({ keepDismissed: true })`; never call `restoreDismissedHostTabs` for it, that resurrects every tab the user closed.

### 3.5 Private Fork & Data Normalization Gotchas
- **Git Control (`fork.git-control.call`)**: All repo-scoped ops require `cwd` (absolute path), **not** `repoPath`.
- **Skills & Context (`fork.skills-context.call`)**: Write ops (`saveConfig`, `apply`, `group`) use a two-step `confirm_required` / `confirmToken` flow — handle `ForkRpcError` with `err.code === 'confirm_required'`.
- **Account switching (`src/rpc/accountSwitch.ts`, `src/components/AccountSwitch.tsx`)**: build params only with the helpers there. `accounts.selectClaude` sends `{ accountId, runningSessions }` and **never** `movesRunningSessions` (that tells the host the client restarts its own panes); the host returns `runningSessions: { restarting, notMoved, canRestart?, askId?, fresh? }`, and Restart answers with `{ accountId, runningSessions: 'restart', answersAsk: true, answersAskId }`. `accounts.antigravityList` takes strict `{ runtime: 'host' }`; `accounts.antigravitySelect` takes strict `{ target: { runtime: 'host' }, accountId }` plus `runningSessions` only with `accounts.antigravity-running-terminals.v1`. Rosters in `accounts.list` are `{ accounts, activeAccountId }` objects, not arrays; `null` is System default (Claude/Codex only). Switch calls use a 30 s timeout. The Ask/Restart/Keep choice is per device (`localStorage` `orca-ipad:account-switch-running-sessions`).
- **AI Usage**: Live quotas, accounts, plans, credits, and reset timers come from `accounts.list({ refreshUsage: true })` + `accounts.subscribe`. `usage.call` is **only** for token/cost analytics on 4 prefixes (`claudeUsage`, `codexUsage`, `openCodeUsage`, `museUsage`) and requires `{ scope, range }`.
- **Memory Maintenance (`fork.memoryMaintenance.*`)**: Passes `hostId: 'local'` and enforces model ceiling (`<= claude-sonnet-5-5`, effort `low`/`medium`).
- **Provider/Model/Effort picker (`AiRunConfigPicker`)**: Models come from `agentSession.modelCatalog`; effort stops come only from the selected model's `efforts` (+ `chatEfforts` on chat) via `deriveEffortState` (`src/state/effortDerivation.ts`). Never hardcode effort levels; `effortsKnown: false` or an empty list hides the control, and `defaultEffort`/`declaredDefaultEffort` is used when the current value is not a valid stop.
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

`WebViewCoordinator` also answers `window.alert` / `confirm` / `prompt` from the bundled app's main frame with a native `UIAlertController` (iPadOS) or `NSAlert` sheet (macOS); without those delegates WebKit returns false/null silently. Each completion handler runs exactly once: when no presenter is free (another alert is up), the call answers Cancel. Prefer in-page confirms for row actions anyway; the native panel blocks the page.

### 4.3 UI & Visual Identity Conventions
- **Tokens**: Neutral Orca monochrome Light & Dark themes in `src/styles/index.css` (`@custom-variant dark`). Use semantic classes (`bg-card`, `bg-surface`, `bg-sidebar`, `bg-editor-surface`, `border-border`, `text-foreground`, `text-muted-foreground`, `text-ai-action`, `text-success`, `text-warning`, `text-destructive`). Never hardcode raw hex backgrounds/text outside xterm themes.
- **Shared primitives (`src/components/ui.tsx`)**: Always reuse `Button`, `IconButton`, `Badge`, `Modal` (prop is **`maxWidthClass`**, NOT `width`), `StatusDot`, `ErrorBanner`, `EmptyState`, `LoadingState`, `cn`.
- **Logo**: Use inline `currentColor` `<OrcaLogo />` (`src/components/OrcaLogo.tsx`) — never image-filter hacks.
- **Defaults & Ergonomics**:
  - Sidebar projects open **collapsed** by default (`expandedProjects: {}`).
  - Default AI agent is **`'claude'`** across settings, launchers, and panes.
  - Gate hover styles behind `@media (hover: hover)` (`.hover-surface`, `.hover-text-fg`) so touch taps don't stick.
  - Keep touch targets comfortable (`>= 32–40px` height) and wrap pages/panes in `ErrorBoundary`.
  - On coarse pointers, interactive controls are 44pt (`@media (pointer: coarse)` in `index.css`, `min-h-[44px]` / `pointer-coarse:` in chat components).
  - Support all 3 responsive tiers from `useViewportTier.ts`: Compact (`<= 768px`, portrait/Slide Over), Standard (`769–1199px`, 11" landscape), Large (`>= 1200px`, 13" Pro landscape).
- **Modals (`ui.tsx` + `modalStack.ts`)**: `Modal` traps focus and restores it on close. Open modals sit on a module stack (`pushModal`/`isTopModal`), so only the top one handles Escape and Tab. The backdrop closes when the click hits it and no pointerdown started inside the dialog (a text-selection drag never closes; a bare click from VoiceOver/Switch Control, with no pointerdown, does). Key handling goes through `modalKeyAction`. A menu item that opens a modal calls `setPendingReturnFocus(trigger)` so the modal returns focus to the trigger (or pass `returnFocusRef`). Pass `blockClose` while saving to disable Escape, backdrop and the close button.
- **Chat input on iPad**: the shell posts a `keyboardState` event and answers the `keyboard.state` action (`NativeBridge.swift` `KeyboardStateMonitor`, `nativeBridge.keyboardState` in `src/native/bridge.ts`); the viewport heuristic cannot work inside the shell because the WKWebView is pinned to the keyboard layout guide. `composer/enterKey.ts` `decideSoftwareKeyboard`: software keyboard → Return inserts a newline and the Send button sends; hardware keyboard → Enter sends, Shift+Enter inserts a newline; Cmd/Ctrl+Enter always sends; macOS shell is hardware; iPadOS assumes software until the first native state; plain browser falls back to the visual-viewport heuristic. `enterKeyHint` follows (`enter` / `send`).
- **Chat transcript**: above 60 rows (`VIRTUALIZE_MIN_ROWS`) the transcript windows its own rows (`transcript/windowing.ts`, `useRowWindow.ts`; estimated heights, overscan, pinned rows: focused row, reveal target, scroll anchor, live tail); the container is `role="feed"` and rows carry `aria-posinset`/`aria-setsize`. The outline (`OutlineRail.tsx`) is a tick rail when the pane is `>= 1200px`, a toggle + popover below that (the toggle has its own row above the transcript; the wide rail reserves 52px, `RAIL_RESERVE_PX`). Paced reveal (`pacedText.ts`) is off for reduced motion and for history. Loading shows `TranscriptSkeleton`; a jump-to-latest pill shows when scrolled away.
- **Composer padding / tokens**: the composer pads with `env(safe-area-inset-bottom)`, dropped only while a docked keyboard overlaps the composer (`keyboardOverlapsComposer`, `useKeyboardOverlap`), not whenever a software keyboard is in use. AA text tokens `text-success-text`, `text-warning-text` and `border-strong` exist for small text/borders; `.orca-skeleton` is the shimmer (static under reduced motion / reduce-effects). Dark-theme `--destructive` is `#f26363` (AA on every dark surface and the 12% tinted danger fill) with a dark `--destructive-foreground` for solid red fills.
- **Chat markdown (`MarkdownView.tsx`)**: images never render as `<img>` (a reply could exfiltrate via the URL): escaped alt text plus an http(s) link. Top-level fences are a React `CodeBlock` (wrap and Copy survive streaming); fences nested in lists/quotes get a Copy button from generated markup (`html: false` stops agent text injecting one) with one delegated click handler. All links go through `src/components/safeUrl.ts` `safeHttpUrl`. File paths link when relative or inside the session worktree root and open the editor at the line (`tab.metadata.line` + a fresh `tab.metadata.lineRequest` nonce from `lineRequestMetadata`, also written to an already-open tab → `CodeViewer` scrolls its own container and highlights it once the row has layout, so a repeat tap or a hidden pane still jumps).
- **Prompt cards**: the submit latch unlocks after 15 s or when the item's revision changes; `classifyOption` prefers a leading allow word in the label ("Yes, and don't ask again") unless the option is a reject. The header `⋯` menu is a `role="menu"` with focus management, and its search is labelled.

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

### Extend Agent Chat
1. Verify the RPC/schema in `/Volumes/dev/orca-new`; add the adapter to `agentApi` (`src/rpc/index.ts`) and types to `src/rpc/types.ts`; gate it on `orcaRpc.hasServerCapability(...)` if optional.
2. Put side effects in `useAgentChatSession.ts` and pure logic in `composer/*`, `transcript/*` or `journalProjection.ts`; keep the component presentational.
3. Add unit tests to the matching `tests/chat-*.test.ts`, then update `FEATURES.md` and `IMPLEMENTATION.md`.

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
   - `tests/chat-rpc.test.ts` (capabilities, mutation unwrap, idempotent send, queued-message normalization, send-body fingerprint, text-append reader), `tests/chat-session.test.ts` (text append then merge, optimistic echo by `clientMessageId`, queued ingest, reconnect backoff and retries, lost-ack decisions), `tests/chat-composer.test.ts` (picker ranking, caret token detection, history recall, draft storage, Return-key and keyboard decisions), `tests/chat-transcript.test.ts` (tool-run sentences and grouping, turn folding, search reveal, turn/reasoning labels, long messages, failure notices, file paths, `safeHttpUrl`, scroll rules, row stabilization, live-item tracking), `tests/chat-ui-logic.test.ts` (markdown rendering: images, links, worktree file links, nested code blocks; `classifyOption`; queued-rail logic; header context label), `tests/ui-modal.test.ts` (modal stack, backdrop close rule), `tests/editor-line.test.ts` (`tab.metadata.line` parsing), `tests/chat-polish.test.ts`, `tests/transcript-{fixes,gallery,message,outline,paced,window}.test.ts` (transcript windowing, outline, paced reveal, gallery, message rows), `tests/composer-{attachments,dictation,fixes,reply}.test.ts` (attachment rules/conversion, host dictation, send intent, reply store and refused-send restore), `tests/session-{fixes,recovery}.test.ts` (`currentRequests` paging, recovery cards, continuation gates, host-find gate).
   - **Rule**: Whenever you add or fix an RPC adapter or wire contract, add a unit test in `tests/protocol.test.ts` and (when testable against headless `orcad`) a live assertion in `tests/e2e-orcad.test.ts`.
3. **`bash scripts/build-ipad.sh --sim`**: Builds the production Vite bundle (`dist/web`), syncs it to `ios/OrcaIPad/WebBundle`, and compiles the Xcode iPadOS Simulator target (`** BUILD SUCCEEDED **`).
4. **Docs**: Update `FEATURES.md` and `IMPLEMENTATION.md` in the same change whenever capabilities, architecture, or verified behavior change.

---

## 7. High-Impact Enhancement Roadmap

Prioritized areas (tracked against unchecked items in [FEATURES.md](./FEATURES.md)) where AI agents can add the most value next:

1. **QR Code Camera Pairing (`AVCaptureSession` + `NativeBridge`)**: Native iPad camera scanner in `PairingView` to scan `orca://pair?code=...` directly from Orca Desktop without copy/paste.
2. **Cloud Relay Transport (`cloud/apps/relay`)**: Support `pairing.relay` offers in `src/protocol/e2ee.ts` (`transport: 'relay'`, `relayHostId`) and `OrcaRpcClient` so iPad connects outside LAN/Tailscale.
3. ~~Structured Chat Text-Append Streaming~~ — **Done** (`src/rpc/agentSessionTextAppend.ts`, requested when the host advertises it). Windowing, outline, `currentRequests` paging, recovery cards, reply, queue-vs-steer, attachments, paced reveal, gallery and dictation are also done; the remaining chat gaps (host find, non-image attachments, tool-result images, dark destructive contrast) are in FEATURES.md §3.
4. **Embedded Browser Screencast Pane (`browser.screencast`)**: Interactive remote Chromium pane inside `WorkbenchLayout` with touch-to-click/scroll forwarding and URL bar.
5. **Inline Diff Review Comments & Staging**: Line-level comment threads and hunk staging in `DiffPane.tsx` and `GitControlPage`.
6. **Multi-Window iPadOS Support (Stage Manager Scenes)**: `UIApplicationSupportsMultipleScenes` so users can open two worktrees or Workbench + Plans side-by-side in separate iPadOS windows.
7. **Native PDF Export (`IpadPdfExportBridge`)**: Export Plans/Reports to PDF via `WKWebView.createPDF`. (Chat voice dictation is done via the host `speech.dictation.*`.)
8. **Extended Desktop Settings Sub-Panels**: SSH host manager, MCP server editor, sparse-checkout presets, and repository hooks editor.
