# Orca for iPad & macOS

A dedicated, native **iPadOS + macOS** engineering workstation for connecting to a **single remote Orca host** (Orca Desktop or headless `orcad` / `orca serve`). All terminals, AI coding agents, provider subscriptions, git/worktree operations, file edits, and private fork workflows execute on the remote host and survive client disconnection or suspension.

See [FEATURES.md](./FEATURES.md) for the complete Orca feature parity checklist, [IMPLEMENTATION.md](./IMPLEMENTATION.md) for architecture and wire-protocol details, and [DEVELOPER_GUIDE.md](./DEVELOPER_GUIDE.md) for the AI agent developer guide.

---

## Requirements

- **macOS 14+** with **Xcode** (iPadOS 17+ & macOS 14+ SDKs) for building/installing the native iPad and Mac apps
- **Node.js 22+** and **pnpm**
- **iPad** running iPadOS 17+ (with Developer Mode enabled for device installs) or an Xcode **iPad Simulator**
- **Remote Orca host** reachable over LAN, Tailscale, or localhost (`orca-new` Desktop with *Share this computer*, or `orca serve` / `orcad`)

---

## Install

```bash
cd /Volumes/dev/orca-ipad
pnpm install
```

---

## Build & Run

### 1. Build for iPad Simulator

Builds the web workstation bundle (`dist/web`), copies it into `ios/OrcaIPad/WebBundle`, and compiles `OrcaIPad.app` for the iPadOS Simulator:

```bash
pnpm build:ios
# Equivalent to: bash scripts/build-ipad.sh --sim
```

To boot an iPad Simulator, install, and launch the built app:

```bash
# List available iPad simulators and pick a UDID
xcrun simctl list devices available | grep -i ipad

UDID="<IPAD_SIMULATOR_UDID>"
APP_PATH="$(find ~/Library/Developer/Xcode/DerivedData/OrcaIPad-*/Build/Products/Debug-iphonesimulator -maxdepth 1 -name 'OrcaIPad.app' | head -1)"

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP_PATH"
xcrun simctl launch "$UDID" com.orca.ipad.workstation
```

### 2. Install on a Physical iPad

1. Build and sync the web bundle into the Xcode project:
   ```bash
   bash scripts/build-ipad.sh
   ```
2. Open the Xcode project:
   ```bash
   open ios/OrcaIPad.xcodeproj
   ```
3. In Xcode, select the **OrcaIPad** target → **Signing & Capabilities**, choose your Apple Developer **Team**, and set a unique **Bundle Identifier** if needed (default: `com.orca.ipad.workstation`).
4. Select your connected iPad as the run destination and press **Run (`⌘R`)**.
5. Allow the **Local Network** permission prompt on first launch.

### 3. Build & Run Native macOS App (`Orca.app`)

Builds the shared web workstation bundle (`dist/web`), syncs it into `ios/OrcaIPad/WebBundle`, and compiles the native AppKit + SwiftUI macOS desktop app (`OrcaMac` scheme → `Orca.app`, universal `arm64`/`x86_64`):

```bash
pnpm build:mac
# Equivalent to: bash scripts/build-ipad.sh --mac
# Signed by default (automatic signing, team 76Y3RA785B; needs your Apple ID in Xcode → Settings → Accounts)
# so the push entitlement is embedded. `--unsigned` skips signing, but notifications then fail
# with "UNErrorDomain error 1" because macOS blocks notifications for unsigned builds.

# Launch the built macOS app directly:
open dist/macos-derived/Build/Products/Release/Orca.app

# Or build BOTH iPad Simulator and native macOS in one step:
pnpm build:all
```

You can also open `ios/OrcaIPad.xcodeproj` in Xcode, select the **OrcaMac** scheme + **My Mac**, and press **Run (`⌘R`)**, or copy `dist/macos-derived/Build/Products/Release/Orca.app` into `/Applications/`.

### 4. Local Browser Development Preview

Run the iPad workstation UI directly in a browser (falls back to `localStorage` instead of iOS Keychain):

```bash
pnpm dev
# Opens Vite dev server on http://localhost:5179
```

---

## Pairing with Your Remote Orca Host

1. **From Orca Desktop**: Open **Settings → Remote Orca Servers → Share this computer**, copy the pairing URL (`orca://pair?code=...`).
2. **From Headless `orca serve`**:
   ```bash
   orca serve --pairing-address <lan-or-tailscale-ip>
   ```
3. In **Orca for iPad**, paste the `orca://pair?code=...` URL (or base64 code) under **Pairing Code** and tap **Connect to Orca Host**.
   - You can also switch to **Direct Host** to connect directly via `ws://<host>:6768` (with optional device token and Curve25519 public key).
   - Credentials are stored in the **iOS Keychain** (`orca.ipad.pairing.v1`) and traffic uses **E2EE v2** (X25519 + HKDF-SHA256 + XSalsa20-Poly1305 / AES-256-GCM).

---

## Testing & Verification

### Typecheck

```bash
pnpm typecheck
```

### Unit + Live `orcad` End-to-End Tests

Runs both protocol/store unit tests (`tests/protocol.test.ts`) and live end-to-end tests (`tests/e2e-orcad.test.ts`) against a real headless `orcad` process from `/Volumes/dev/orca-new/out/orcad`:

```bash
pnpm test
```

What `tests/e2e-orcad.test.ts` verifies against live `orcad`:
- `orca://pair?code=...` decoding and live **E2EE v2** handshake
- `status.get`, `repo.list`, `worktree.list`
- Remote file listing and reading (`files.readDir`, `files.read`)
- Remote PTY creation (`terminal.create`), real shell execution (`echo ORCA_IPAD_E2E_VERIFIED`), binary `TerminalStreamFrame` v1 streaming, resize, and disconnect/reconnect PTY survival
- `settings.get`, `agentSession.agents`, and `fork.plans.call`

`tests/e2e-agent-setup.test.ts` runs the **Agent Setup** host helper against live `orcad` with an isolated HOME. It
deploys the helper with `files.write`, answers requests through a short-lived host terminal, and then runs them through
the background `serve` loop, with installer output streamed and rule switches saved. The helper's own tests run with
`python3 -B host-helper/test_aisetup_helper.py`.

---

## Agent Setup (ai-setup management)

The **Agent Setup** page (rail group *AI & Agents*) manages the host's ai-setup checkout from the app. It covers rule
sets and their documents, skills and the skill catalog, repo assignments and installs, hard-rule switches, hooks,
validation, tests, and commit-and-publish. Setup takes three steps:

1. Add the ai-setup checkout as an Orca project (the page offers this when none is found).
2. Open **Agent Setup**. The app deploys its helper to `<checkout>/.orca-app/bin/aisetup_helper.py`, and Git ignores
   that folder.
3. Optional: open **Host helper → Install service** for answers in under 1 s. Without the service, each request opens a
   host terminal for 2–3 s.

See [host-helper/README.md](./host-helper/README.md) for the protocol, operations and rule switches.

### Start a Local Standalone Test Host

```bash
bash scripts/start-test-host.sh
# Starts orcad on 127.0.0.1:16768 with an isolated temp ORCA_USER_DATA and prints JSON with the pairing URL
```

Optional environment variables: `ORCA_NEW_DIR`, `ORCA_TEST_PORT`, `ORCA_TEST_BIND`, `ORCA_TEST_DATA_DIR`.

---

## Scripts Reference

| Command | Description |
|---|---|
| `pnpm dev` | Start Vite dev server on port `5179` |
| `pnpm typecheck` | Run `tsc --noEmit` |
| `pnpm test` | Run Vitest unit + live `orcad` E2E suite |
| `pnpm build` | Typecheck + production web build (`dist/web`) |
| `pnpm build:web` | Production web build only |
| `pnpm build:ios` | Build web bundle + compile iPadOS Simulator app |
| `bash scripts/build-ipad.sh [--skip-web] [--sim]` | Sync web bundle to `ios/OrcaIPad/WebBundle` and optionally build Simulator |
| `bash scripts/start-test-host.sh` | Launch local headless `orcad` host for manual/E2E testing |
