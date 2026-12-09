#!/usr/bin/env bash
# Moves ai-setup out of its Git checkout into the agent-store database, in one run:
#   1. deploys the backend (this folder's aisetup_helper.py + aisetup_store.py) to ~/.local/state/ai-setup/app/bin
#   2. creates the ai_setup_* tables (once, as the agent-store owner)
#   3. imports the checkout as release 1
#   4. retires the checkout's own repo assignment: uninstalls its repo install, removes the assignment, publishes
#   5. installs global from the latest release (~/.local/share/ai-setup/source then points at it)
#   6. adds the backend home to Orca as a folder project (the Agent Setup page finds it there)
#   7. with --delete-repo: backs the checkout up (git bundle, or .tar.gz) and deletes it
# Run it from the orca-ipad main checkout after the app is built from the same commit. Every step checks whether it
# is already done, so it is safe to run again (for example once without --delete-repo, then with it).
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: host-helper/move-ai-setup-to-db.sh [--source DIR] [--owner ROLE] [--delete-repo] [--yes] [--skip-orca]

  --source DIR    the ai-setup checkout to import (default /Volumes/dev/ai-setup)
  --owner ROLE    the agent-store table owner, needed once to create the tables
                  (default $ORCA_UTIL_MIGRATE_USER; a password comes from $ORCA_UTIL_MIGRATE_PASSWORD)
  --delete-repo   after the move, back the checkout up into the backend's backups/ and delete it
  --yes           delete without asking
  --skip-orca     do not add the backend home to Orca (the Agent Setup page offers it)
EOF
}

SOURCE=/Volumes/dev/ai-setup
OWNER=${ORCA_UTIL_MIGRATE_USER:-}
DELETE=0
YES=0
ORCA=1
while [ $# -gt 0 ]; do
  case "$1" in
    --source) SOURCE=${2:?--source needs a folder}; shift 2 ;;
    --owner) OWNER=${2:?--owner needs a role}; shift 2 ;;
    --delete-repo) DELETE=1; shift ;;
    --yes) YES=1; shift ;;
    --skip-orca) ORCA=0; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

step() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v python3 >/dev/null || die "python3 is not installed"
command -v "${ORCA_UTIL_PSQL:-psql}" >/dev/null || die "psql is not installed (or set ORCA_UTIL_PSQL)"
HERE=$(cd "$(dirname "$0")" && pwd -P)
for f in aisetup_helper.py aisetup_store.py; do
  [ -f "$HERE/$f" ] || die "$HERE/$f is missing: run this script from the orca-ipad checkout"
done
APP=$(python3 -B -c 'import sys; sys.path.insert(0, sys.argv[1]); import aisetup_helper as h; print(h.default_backend_home())' "$HERE")
BIN="$APP/bin"

# Reads JSON on stdin and prints a Python expression over it (d); dicts and lists print as JSON, None as nothing.
jget() {
  python3 -B -c 'import json, sys
d = json.load(sys.stdin)
v = eval(sys.argv[1], {}, {"d": d})
print("" if v is None else json.dumps(v) if isinstance(v, (dict, list, bool)) else v)' "$1"
}

# op OP [PARAMS_JSON]: runs one backend operation and prints its result as JSON; stops on the backend's error.
op() {
  local params=${2:-'{}'} out
  out=$(python3 -B "$BIN/aisetup_helper.py" call "{\"op\": \"$1\", \"params\": $params}" --root "$APP") \
    || die "the backend did not run ($1)"
  printf '%s' "$out" | python3 -B -c 'import json, sys
r = json.load(sys.stdin)
if not r.get("ok"):
    e = r.get("error") or {}
    sys.exit("error: %s: %s: %s" % (sys.argv[1], e.get("code"), e.get("message")))
print(json.dumps(r["result"]))' "$1"
}

# run_setup PARAMS_JSON LABEL: runs the installer from the latest release; shows its output when it fails.
run_setup() {
  local out code
  out=$(op setup.run "$1")
  code=$(printf '%s' "$out" | jget 'd["code"]')
  if [ "$code" != 0 ]; then
    printf '%s' "$out" | jget 'd.get("output", "")' | tail -40 >&2
    die "$2 failed (exit $code)"
  fi
  note "$2: ok (release $(printf '%s' "$out" | jget 'd["release"]'))"
}

SOURCE_EXISTS=0
if [ -d "$SOURCE" ]; then
  SOURCE=$(cd "$SOURCE" && pwd -P)
  [ -f "$SOURCE/rule-sets/rule-sets.json" ] && [ -f "$SOURCE/setup.sh" ] \
    || die "$SOURCE is not an ai-setup folder (no rule-sets/rule-sets.json and setup.sh)"
  SOURCE_EXISTS=1
fi
IS_GIT=0
if [ "$SOURCE_EXISTS" = 1 ] && git -C "$SOURCE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  IS_GIT=1
fi

step "Deploy the backend to $BIN"
mkdir -p "$BIN" "$APP/inbox" "$APP/outbox"
for f in aisetup_helper.py aisetup_store.py; do
  if cmp -s "$HERE/$f" "$BIN/$f"; then
    note "$f: up to date"
  else
    install -m 0644 "$HERE/$f" "$BIN/$f"
    note "$f: deployed"
  fi
done

step "Create the tables"
STATUS=$(op status)
DB_ERROR=$(printf '%s' "$STATUS" | jget 'd["store"].get("error")')
if [ "$(printf '%s' "$STATUS" | jget 'd["store"]["migrated"]')" = true ]; then
  note "already there ($(printf '%s' "$STATUS" | jget 'd["store"].get("location")'))"
else
  [ -z "$DB_ERROR" ] || die "the agent-store database is not reachable: $DB_ERROR"
  [ -n "$OWNER" ] || die "the tables do not exist yet: pass --owner <agent-store owner role> (or set ORCA_UTIL_MIGRATE_USER)"
  ORCA_UTIL_MIGRATE_USER=$OWNER python3 -B "$BIN/aisetup_helper.py" migrate >/dev/null \
    || die "creating the tables as $OWNER failed (see above)"
  note "created as $OWNER"
fi

step "Import $SOURCE"
RELEASE=$(op status | jget 'd["store"].get("release") and d["store"]["release"]["id"]')
if [ -n "$RELEASE" ]; then
  note "already imported: the latest release is $RELEASE"
else
  [ "$SOURCE_EXISTS" = 1 ] || die "$SOURCE does not exist and the database holds no release yet"
  if [ "$IS_GIT" = 1 ] && [ -n "$(git -C "$SOURCE" status --porcelain --untracked-files=no)" ]; then
    die "$SOURCE has uncommitted changes: commit or discard them first (the import takes the committed files)"
  fi
  PARAMS=$(python3 -B -c 'import json, sys; print(json.dumps({"path": sys.argv[1]}))' "$SOURCE")
  IMPORTED=$(op store.import "$PARAMS")
  PROBLEMS=$(printf '%s' "$IMPORTED" | jget 'd.get("problems")')
  [ -z "$PROBLEMS" ] || die "the import is in the draft but does not validate, so it was not published: $PROBLEMS"
  RELEASE=$(printf '%s' "$IMPORTED" | jget 'd["release"]["id"]')
  note "$(printf '%s' "$IMPORTED" | jget 'd["imported"]') files imported as release $RELEASE"
fi

step "Retire the repo's own assignment"
OVERVIEW=$(op overview)
NEW_CONFIG=$(printf '%s' "$OVERVIEW" | python3 -B -c 'import json, os, sys
source = sys.argv[1]
d = json.load(sys.stdin)
config = d["config"]
def retired(a):
    path = os.path.realpath(os.path.expanduser(str(a.get("path") or "")))
    return path == source or path.startswith(source + "/")
kept = [a for a in config.get("assignments") or [] if not retired(a)]
if len(kept) != len(config.get("assignments") or []):
    config["assignments"] = kept
    print(json.dumps({"config": config, "expectedSha": d["configSha"]}))' "$SOURCE")
if [ -z "$NEW_CONFIG" ]; then
  note "no assignment points at $SOURCE"
else
  PENDING=$(op status | jget 'len(d["store"].get("files") or [])')
  [ "$PENDING" = 0 ] || die "the draft has $PENDING unpublished change(s): publish or discard them in Agent Setup → Releases first"
  if [ "$SOURCE_EXISTS" = 1 ]; then
    PARAMS=$(python3 -B -c 'import json, sys; print(json.dumps({"action": "uninstall", "scope": "repo", "repo": sys.argv[1]}))' "$SOURCE")
    run_setup "$PARAMS" "uninstall the repo install"
  fi
  op config.save "$NEW_CONFIG" >/dev/null
  RELEASE=$(op release.publish '{"message": "chore: retire the ai-setup Git repo"}' | jget 'd["release"]["id"]')
  note "assignment removed and published as release $RELEASE"
fi

step "Install global from release $RELEASE"
run_setup '{"action": "install", "scope": "global"}' "install global"
LINK="$HOME/.local/share/ai-setup/source"
note "$LINK -> $(readlink "$LINK" 2>/dev/null || echo '?')"

if [ "$ORCA" = 1 ]; then
  step "Add the backend home to Orca"
  if ! command -v orca >/dev/null; then
    note "orca CLI not found: open Agent Setup and click Set up backend instead"
  elif orca repo list --json 2>/dev/null | python3 -B -c 'import json, sys
r = json.load(sys.stdin).get("result") or {}
repos = r.get("repos", r) if isinstance(r, dict) else r
sys.exit(0 if any(x.get("path") == sys.argv[1] for x in repos) else 1)' "$APP"; then
    note "already added"
  elif orca repo add --path "$APP" --kind folder --json >/dev/null 2>&1; then
    note "added $APP as a folder project"
  else
    note "Orca did not answer: open Agent Setup and click Set up backend instead"
  fi
fi

step "Check for files that still point at $SOURCE"
# mentions FILE...: the files that name $SOURCE (missing files are skipped)
mentions() {
  local f
  for f in "$@"; do
    [ -f "$f" ] && grep -q -F -- "$SOURCE" "$f" 2>/dev/null && printf '%s\n' "$f"
  done
  return 0
}
# Things that run or load from the folder: deleting it would break them, so they stop --delete-repo.
REFS=$(mentions "$HOME"/.local/share/ai-setup/hooks/*.json "$HOME"/Library/LaunchAgents/*.plist \
  "$HOME"/.zshrc "$HOME"/.zprofile "$HOME"/.zshenv "$HOME"/.bashrc "$HOME"/.bash_profile "$HOME"/.profile)
case "$(readlink "$LINK" 2>/dev/null || true)" in
  "$SOURCE" | "$SOURCE"/*) REFS=$(printf '%s\n%s' "$REFS" "$LINK" | sed '/^$/d') ;;
esac
# Agent settings that only list the folder (Claude's additionalDirectories, Codex's trusted projects and writable
# roots): a missing folder there is harmless.
INFO=$(mentions "$HOME"/.claude/settings.json "$HOME"/.claude[0-9]*/settings.json "$HOME"/.codex/config.toml \
  "$HOME"/.gemini/settings.json)
[ -n "$REFS$INFO" ] || note "none"
[ -z "$REFS" ] || printf '%s\n' "$REFS" | sed 's/^/    uses it (update before deleting): /'
[ -z "$INFO" ] || printf '%s\n' "$INFO" | sed 's/^/    lists it (harmless once deleted): /'

if [ "$DELETE" = 1 ]; then
  step "Delete $SOURCE"
  if [ "$SOURCE_EXISTS" = 0 ]; then
    note "already gone"
  else
    [ -z "$REFS" ] || die "not deleted: the files marked 'uses it' above still run or load from $SOURCE"
    mkdir -p "$APP/backups"
    STAMP=$(date +%Y%m%d-%H%M%S)
    if [ "$IS_GIT" = 1 ]; then
      WORKTREES=$(git -C "$SOURCE" worktree list --porcelain | grep '^worktree ' | sed 's/^worktree //' | grep -v -x -F -- "$SOURCE" || true)
      [ -z "$WORKTREES" ] || die "not deleted: remove its worktrees first (in Orca):
$WORKTREES"
      [ -z "$(git -C "$SOURCE" status --porcelain)" ] || die "not deleted: $SOURCE has uncommitted or untracked files"
      BACKUP="$APP/backups/ai-setup-repo-$STAMP.bundle"
      git -C "$SOURCE" bundle create "$BACKUP" --all >/dev/null 2>&1 || die "not deleted: the git bundle backup failed"
      git -C "$SOURCE" bundle verify "$BACKUP" >/dev/null 2>&1 || die "not deleted: the git bundle backup does not verify"
    else
      BACKUP="$APP/backups/ai-setup-repo-$STAMP.tar.gz"
      tar -czf "$BACKUP" -C "$(dirname "$SOURCE")" "$(basename "$SOURCE")" || die "not deleted: the backup failed"
    fi
    note "backup: $BACKUP"
    if [ "$YES" != 1 ]; then
      printf 'Delete %s now? Type DELETE to confirm: ' "$SOURCE"
      read -r ANSWER
      [ "$ANSWER" = DELETE ] || die "not deleted"
    fi
    rm -rf -- "$SOURCE"
    note "deleted"
    if [ "$ORCA" = 1 ] && command -v orca >/dev/null; then
      orca repo hide --repo "path:$SOURCE" --json >/dev/null 2>&1 && note "hid its Orca project (remove it in Orca's settings to drop it)" || true
    fi
  fi
fi

step "Done"
note "ai-setup now lives in the database: edit, publish and install it in Orca → Agent Setup"
[ "$DELETE" = 1 ] || note "to delete $SOURCE, run this again with --delete-repo"
