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

### 3. Build & Run Native macOS App (`Nexora.app`)

Builds the shared web workstation bundle (`dist/web`), syncs it into `ios/OrcaIPad/WebBundle`, and compiles the native AppKit + SwiftUI macOS desktop app (`OrcaMac` scheme → `Nexora.app`, universal `arm64`/`x86_64`):

```bash
pnpm build:mac
# Equivalent to: bash scripts/build-ipad.sh --mac
# Signed by default (automatic signing, team 76Y3RA785B; needs your Apple ID in Xcode → Settings → Accounts)
# so the push entitlement is embedded. `--unsigned` skips signing, but notifications then fail
# with "UNErrorDomain error 1" because macOS blocks notifications for unsigned builds.

# Launch the built macOS app directly:
open dist/macos-derived/Build/Products/Release/Nexora.app

# Or build BOTH iPad Simulator and native macOS in one step:
pnpm build:all
```

You can also open `ios/OrcaIPad.xcodeproj` in Xcode, select the **OrcaMac** scheme + **My Mac**, and press **Run (`⌘R`)**, or copy `dist/macos-derived/Build/Products/Release/Nexora.app` into `/Applications/`.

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

`tests/e2e-agent-setup.test.ts` runs the **Agent Setup** backend against live `orcad` with an isolated HOME and a
throwaway PostgreSQL cluster (`host-helper/pg_fixture.py`). It deploys the backend with `files.write`, imports a fixture
ai-setup folder and edits it through short-lived host terminals, then publishes and installs through the background
`serve` loop. Every request first checks it uses the throwaway database. The backend's own tests run with
`python3 -B host-helper/test_aisetup_helper.py` (they need the PostgreSQL server binaries, `initdb` and `pg_ctl`).

---

## Agent Setup (ai-setup in the database)

The **Agent Setup** page (rail group *AI & Agents*) is where ai-setup lives now: rule sets and their documents, skills
and the skill catalog, repo assignments and installs, hard-rule switches, hooks, validation, tests and releases. The
files are kept in the host's agent-store Postgres database (`ai_setup_*` tables), not in a Git repo. You edit a draft,
publish it as a numbered release, and install releases with ai-setup's own installer. Setup takes four steps, and the
page guides each one:

1. **Set up backend**: the app creates `~/.local/state/ai-setup/app/` on the host, adds it to Orca as a folder project
   named `ai-setup`, and deploys the backend (`aisetup_helper.py`, `aisetup_store.py`) to its `bin/`.
2. **Create the tables once**: run the command the page shows on the host, as the agent-store owner
   (`ORCA_UTIL_MIGRATE_USER=<owner> python3 -B ~/.local/state/ai-setup/app/bin/aisetup_helper.py migrate`).
3. **Import**: point it at the old ai-setup folder (default `/Volumes/dev/ai-setup`). It becomes release 1.
4. **Install global** from the Overview tab. After that the old ai-setup folder can be deleted (see below).

The Overview leads with a **Needs attention** list, and the **Coverage** tab shows, for every Orca repo and worktree,
whether agents run under the rules (enforced = assigned, installed from the current release, agent files present) with
one-tap fixes (assign, install, reinstall, uninstall an orphan, repair worktree links). The selected tab is remembered.
Edits in the file editor save through the backend into the database; the **Blocks** tab also shows the change journal.

Or do the whole move in one command on the host, from this checkout:
`bash host-helper/move-ai-setup-to-db.sh --owner <owner> [--delete-repo]`. It deploys the backend, creates the tables,
imports, retires the repo's own assignment, installs global, adds the backend home to Orca and, with `--delete-repo`,
backs the old folder up and deletes it (details in [host-helper/README.md](./host-helper/README.md)).

Optional: **Backend → Install service** for answers in under 1 s. Without the service, each request opens a host
terminal for 2–3 s.

Retiring the old ai-setup repo: first unassign `/Volumes/dev/ai-setup` on the **Repos** tab, uninstall its repo install,
publish, and install global again. Then delete the folder and its Orca project. Larger changes (for example by an
agent) go through **Releases → Work on ai-setup in a folder**: export the draft, change the folder, and import it back
for review.

See [host-helper/README.md](./host-helper/README.md) for the protocol, operations, tables and rule switches.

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
