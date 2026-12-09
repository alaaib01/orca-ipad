# ai-setup host helper

`aisetup_helper.py` runs on the remote Orca host, next to the ai-setup checkout that the app's **Agent Setup** page manages
(`src/pages/core/AgentSetupPage.tsx`). It needs only Python 3.9+ and its standard library.

## How the app installs and reaches it

1. You add the ai-setup checkout as an Orca project once. The page offers this when it finds no project named `ai-setup`.
2. The app bundles this file (`?raw` import in `src/rpc/aiSetupHelper.ts`). When the copy on the host is missing or
   differs, the app writes the bundled copy with `files.write` to `<checkout>/.orca-app/bin/aisetup_helper.py`.
3. Requests use the mailbox folder `<checkout>/.orca-app/`:
   - `inbox/<id>.json` holds the request (`{id, op, params, root}`) that the app writes.
   - `outbox/<id>.json` holds the response that the helper writes, by atomic rename.
   - `outbox/<id>.log` holds live output from the installer, test and pull runs.
   - `daemon.json` holds the heartbeat of the optional background service.
4. Two runners serve requests:
   - **Service** (optional, fast): `serve` polls the inbox. On macOS the **Host helper** tab installs it as a launchd agent
     (`~/Library/LaunchAgents/com.orca.aisetup-helper.plist`); on Linux it installs a systemd user unit. A request takes
     under 1 s.
   - **Terminal** (default): when no fresh heartbeat exists, the app opens a short-lived host terminal in the checkout. The
     terminal runs `python3 -B …/aisetup_helper.py run <id> --mailbox …; exit`, then closes. A request takes about 2–3 s.

   The two runners claim a request by renaming it, so a request never runs twice. On every run the helper adds
   `/.orca-app/` to the checkout's `.git/info/exclude`.

## Operations

| Area | Ops |
| --- | --- |
| Read | `status`, `overview`, `rules.list`, `snapshot` (all three in one call), `validate`, `file.read`, `git.diff`, `git.log`, `blocks.recent` |
| Rule sets | `ruleSet.create`, `ruleSet.delete`, `doc.create`, `config.save` (whole `rule-sets.json`, validated, sha-fenced) |
| Skills | `skill.create` (frontmatter checked like `scripts/test_skills.py`), `skill.move`, `skill.delete`, `catalog.save` |
| Files | `file.write` (sha-fenced), `file.delete`, `file.rename` (paths stay inside the checkout; `.git` and `.orca-app` are refused) |
| Install | `setup.run` (`check`, `install`, `uninstall` with `--global`, `--repo`, `--installed-repos`; `repair`; `verify [--strict] [--tests]`), `tests.run` (`scripts/test_*.py`) |
| Publish | `git.commit` (your Git identity, no push), `git.discard`, `git.pull --ff-only` |
| Rule switches | `rules.enableSupport`, `rules.setSwitch` |
| Host | `source.activate` (relinks `~/.local/share/ai-setup/source`), `service` (`install`, `uninstall`, `state`) |

Saving JSON keeps the original text of every value that did not change, so the diff of a hand-formatted
`rule-sets.json` or `skill-catalog.json` stays small. Every installer and test command is built from a fixed list of
arguments; the helper never runs a shell.

## Rule switches

The page can turn a guard rule off everywhere or for one repo, including hard rules. Switches live in
`~/.local/state/ai-setup/app/rule-switches.json`. That file sits in the hook state folder, which the guards refuse to let
agents write (R-MACHINERY).

The hooks need one check: `user_override.allowed()` returns `True` when `switched_off(project, rule)` is true. Setting
it up takes three steps:

1. **Add switch check to source** (`rules.enableSupport`) inserts the function, between `# >>> orca-app rule switches`
   markers, into `rule-sets/agent-core/.claude/hooks/user_override.py`.
2. Commit the change on the **Publish** tab.
3. Run **Install global** to copy it into the live hooks.

A switch covers only what the guards that call `allowed()` enforce (`guard_bash`, `guard_edit`, `watch_bash`,
`guard_linear`, `guard_browser`). Native settings denies and other hooks still apply; the page marks those rules
*partly* or *not switchable*.

## Tests

```sh
python3 -B host-helper/test_aisetup_helper.py      # helper unit tests on a fake checkout
pnpm exec vitest run tests/agent-setup.test.ts     # transport + page logic
pnpm exec vitest run tests/e2e-agent-setup.test.ts # live orcad: deploy, terminal mode, service mode
```
