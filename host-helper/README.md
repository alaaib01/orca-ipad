# ai-setup backend

ai-setup has no Git repo any more. Its files (rule sets, docs, skills, hooks, the installer and its test suites) live in
the host's agent-store Postgres database. This backend runs on the Orca host and is the only thing that changes them:

- `aisetup_helper.py`: the operations that the app's **Agent Setup** page calls (`src/pages/core/AgentSetupPage.tsx`).
- `aisetup_store.py`: the database tables, the draft and the release folders.

They need Python 3.9+ (standard library only) and the `psql` client.

## Tables

The tables sit in schema `agent_store` of `orca_agent_store`, next to orca-util's tables:

| Table | Holds |
| --- | --- |
| `ai_setup_blobs` | file contents, keyed by their sha256 |
| `ai_setup_draft` | the draft the app edits: path, blob sha, mode (644 or 755) |
| `ai_setup_releases` | published releases: number, message, author, time and `{path: [sha, mode]}`. Releases are append-only: the app's role `orca_app` can add one, never change or delete one |
| `ai_setup_state` | `draft_rev`. Every draft change raises it, and a change made from an older rev is refused as a conflict |

`aisetup_helper.py migrate` creates the tables. Run it once, as the agent-store owner, the same way as
`orca-util migrate`: set `ORCA_UTIL_MIGRATE_USER`, and `ORCA_UTIL_MIGRATE_PASSWORD` if the owner has a password. For
everything else the backend connects as `orca_app`, with orca-util's settings (`ORCA_UTIL_PGHOST`, `ORCA_UTIL_PGPORT`,
`ORCA_UTIL_DATABASE`) and its credentials file (`~/.config/orca-agent-store/credentials.env`).

## Moving ai-setup in one command

`move-ai-setup-to-db.sh` does the whole move from the old Git checkout on the host. Run it from the orca-ipad checkout
the app was built from, so the deployed backend matches the app:

```sh
bash host-helper/move-ai-setup-to-db.sh --owner <agent-store owner role>   # move; the folder stays
bash host-helper/move-ai-setup-to-db.sh --delete-repo                      # later: back the folder up, delete it
```

Its steps, each skipped when already done (so it is safe to run again):

1. Deploy the backend to `~/.local/state/ai-setup/app/bin/`.
2. Create the tables as the owner (`--owner`, or `ORCA_UTIL_MIGRATE_USER`; `ORCA_UTIL_MIGRATE_PASSWORD` if needed).
3. Import the checkout (`--source`, default `/Volumes/dev/ai-setup`) as release 1. It refuses a checkout with
   uncommitted changes.
4. Retire the checkout's own repo assignment: uninstall its repo install, remove the assignment and publish. It refuses
   while the draft has unpublished changes.
5. Install global from the latest release.
6. Add the backend home to Orca as a folder project (`orca repo add`; `--skip-orca` leaves it to the page).
7. With `--delete-repo`: check that no shell startup file, launch agent, hook file or the `source` link still uses
   the folder, and that it has no other worktrees and no uncommitted or untracked files. Then back it up to
   `backups/ai-setup-repo-<time>.bundle` (every branch; `git clone <bundle>` restores it), ask you to type `DELETE`
   (`--yes` skips the question), delete it and hide its Orca project. Agent settings that only list the folder (Claude's
   `additionalDirectories`, Codex's trusted projects) are reported but harmless.

## Backend home

The backend home is `~/.local/state/ai-setup/app/`. It sits in the hook state folder, which agents cannot write
(R-MACHINERY), so an agent can neither post a request nor change the draft folder. It contains:

| Path | What it is |
| --- | --- |
| `bin/` | the two Python files, written by the app with `files.write` whenever they are missing or differ from the app's bundle |
| `inbox/`, `outbox/`, `daemon.json` | the mailbox (below) |
| `draft/` + `draft.json` | the draft as files, so the page and the validation can read it. It is rebuilt from the database whenever `draft_rev` moves or the folder drifts, so never edit it by hand |
| `releases/<n>/` | release `n` as files. The installer runs from here, and `~/.local/share/ai-setup/source` points at the installed one. The newest 5 are kept, plus the installed one |
| `backups/release-<n>.tar.gz` | a second copy of every release, outside the database (newest 30 kept) |
| `backups/ai-setup-repo-<time>.bundle` | the old Git checkout, all branches, written by `move-ai-setup-to-db.sh --delete-repo` |
| `rule-switches.json` | the hard-rule switches (below) |

The home is added to Orca as a folder project named `ai-setup`, because the host's `files.*` and `terminal.create` RPCs
only reach project folders.

## How a request works

1. The app writes `inbox/<id>.json` (`{id, op, params, root: <backend home>}`).
2. A runner claims it by renaming it, so a request never runs twice:
   - **Service** (optional, fast): `serve` polls the inbox. On macOS the **Backend** tab installs it as a launchd agent
     (`~/Library/LaunchAgents/com.orca.aisetup-helper.plist`); on Linux, as a systemd user unit. A request takes under 1 s.
   - **Terminal** (default): with no fresh heartbeat, the app opens a short-lived host terminal that runs
     `python3 -B …/bin/aisetup_helper.py run <id> --mailbox <home>; exit`. A request takes about 2–3 s.
3. The backend writes `outbox/<id>.json` by atomic rename, and streams installer and test output to `outbox/<id>.log`.

Ops that change files run on the `draft/` folder under a file lock. Right after the op, the changed files go to the
database in one transaction, fenced by `draft_rev`. Reads first bring `draft/` up to the database.

## Operations

| Area | Ops |
| --- | --- |
| Read | `status` (with `store`: migrated, imported, latest release, unpublished changes, installed release, database location), `overview`, `rules.list`, `snapshot` (all three in one call), `validate`, `file.read`, `blocks.recent` |
| Rule sets | `ruleSet.create`, `ruleSet.delete`, `doc.create`, `config.save` (whole `rule-sets.json`, validated, sha-fenced) |
| Skills | `skill.create` (frontmatter checked like `scripts/test_skills.py`), `skill.move`, `skill.delete`, `catalog.save` |
| Files | `file.write` (sha-fenced), `file.delete`, `file.rename` (paths stay inside the draft) |
| Releases | `release.diff` (draft against the latest release, Git-style), `release.publish` (refused while `validate` finds problems; writes the backup), `release.list`, `release.discard` (paths back to the latest release), `release.restore` (draft = an earlier release; publish it to roll back) |
| Import and export | `store.import` (a folder replaces the draft: a Git checkout's tracked and staged files, else every file except caches and junk; a top-level `plans/` folder and root `*AUDIT*REPORT*.md` / `*-REPORT.md` files are skipped, since agent state belongs in orca-util records; into an empty store it is published as release 1), `store.export` (the draft or a release into a new folder) |
| Install | `setup.run` (`check`, `install`, `uninstall` with `--global`, `--repo`, `--installed-repos`; `repair`; `verify [--strict] [--tests]`), always from the latest release; `tests.run` (`scripts/test_*.py` on a throwaway copy of the draft) |
| Rule switches | `rules.enableSupport`, `rules.setSwitch` |
| Host | `service` (`install`, `uninstall`, `state`) |
| Scope map | `scopes.sync` (`paths`: project folders added in the app; adds the missing ones to `~/.local/share/ai-setup/scopes.json`, which `orca-util` resolves projects from, with ids derived from the path; no database needed). A global `setup.run` `install`/`repair` keeps these entries when the release's own map replaces the file. The app calls it after adding or cloning a project. |

Saving JSON keeps the original text of every value that did not change, so the diff of a hand-formatted
`rule-sets.json` or `skill-catalog.json` stays small. Every installer and test command is built from a fixed list of
arguments; the backend never runs a shell. The store keeps files, not empty folders, so a new rule set always gets a
starter `.ai/rules/<NAME>-RULES.md`.

## Rule switches

The page can turn a guard rule off everywhere or for one repo, including hard rules. Switches live in
`~/.local/state/ai-setup/app/rule-switches.json`. That file sits in the hook state folder, which the guards refuse to let
agents write (R-MACHINERY).

The hooks need one check: `user_override.allowed()` returns `True` when `switched_off(project, rule)` is true. Setting
it up takes three steps:

1. **Add switch check to source** (`rules.enableSupport`) inserts the function, between `# >>> orca-app rule switches`
   markers, into `rule-sets/agent-core/.claude/hooks/user_override.py` in the draft.
2. Publish the change on the **Releases** tab.
3. Run **Install global** to copy it into the live hooks.

A switch covers only what the guards that call `allowed()` enforce (`guard_bash`, `guard_edit`, `watch_bash`,
`guard_linear`, `guard_browser`, and `stop_check` for R-CLEAN, the strict cleanup rule that blocks the end of a turn
while an agent's leftover files or debug code remain). Native settings denies and other hooks still apply; the page
marks those rules *partly* or *not switchable*.

## Tests

```sh
python3 -B host-helper/test_aisetup_helper.py      # backend tests on a throwaway Postgres cluster (initdb, pg_ctl)
pnpm exec vitest run tests/agent-setup.test.ts     # transport + page logic
pnpm exec vitest run tests/agent-setup-render.test.ts  # renders every tab from a real snapshot (snapshot_fixture.py)
pnpm exec vitest run tests/e2e-agent-setup.test.ts # live orcad + throwaway Postgres: deploy, import, terminal and service mode
```

`pg_fixture.py` starts the throwaway cluster: `initdb` in a temp folder, a Unix socket only, trust auth, the agent
store's database, schema and `orca_app` role. The tests never touch the host's database.
