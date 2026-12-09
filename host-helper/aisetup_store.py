"""Postgres store for ai-setup: the rule sets, docs, skills, hooks and installer live in the agent-store database
instead of a Git repo. `aisetup_helper.py` (the app's host backend) is its only writer.

Tables (schema `agent_store`, created by `aisetup_helper.py migrate` as the table owner):

    ai_setup_blobs     (sha, content)                       file bodies, addressed by their sha256
    ai_setup_draft     (path, sha, mode)                    the working tree the app edits
    ai_setup_releases  (id, message, author, files, ...)    published snapshots; `files` is {path: [sha, mode]}
    ai_setup_state     (id = 1, draft_rev, updated_at)      every draft change bumps draft_rev (optimistic fence)

Releases are append-only: the app's role may insert them but never change or delete one. Installs always run from a
release, written to `<backend home>/releases/<id>/`; edits, validation and tests use the draft, materialized in
`<backend home>/draft/`.

Connection settings and credentials are orca-util's (`ORCA_UTIL_PGHOST`, `ORCA_UTIL_PGPORT`, `ORCA_UTIL_PGUSER`,
`ORCA_UTIL_DATABASE`, `ORCA_UTIL_CREDENTIALS`); `psql` does the talking, so this needs the standard library only.
"""
from __future__ import annotations

import base64
import difflib
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

SHA_RE = re.compile(r"^[0-9a-f]{64}$")
FILE_MODE, EXEC_MODE = 0o644, 0o755
MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_TREE_BYTES = 200 * 1024 * 1024
SKIP_DIRS = {".git", ".orca-app", "__pycache__", ".pytest_cache", "node_modules", ".venv", "graphify-out"}
JUNK = re.compile(r"(^|/)(\.DS_Store|nohup\.out)$|\.(pyc|log|tmp|swp|swo|bak|orig|rej)$|~$")

# Import guard: agent state (plans, audit reports) belongs in orca-util records, not in ai-setup.
AGENT_STATE = re.compile(r"^plans/|^[^/]*(AUDIT[^/]*REPORT[^/]*|-REPORT)\.md$")

Entry = Tuple[str, int]                     # (sha, mode)
Listing = Dict[str, Entry]                  # path -> entry

MIGRATION = """
create table if not exists ai_setup_blobs (
  sha text primary key check (sha ~ '^[0-9a-f]{64}$'),
  content bytea not null
);
create table if not exists ai_setup_draft (
  path text primary key check (path <> '' and path !~ '(^|/)\\.\\.(/|$)' and left(path, 1) <> '/'),
  sha text not null references ai_setup_blobs (sha),
  mode integer not null default 420 check (mode in (420, 493))
);
create table if not exists ai_setup_releases (
  id bigint generated always as identity primary key,
  message text not null check (message <> ''),
  author text not null,
  files jsonb not null,
  draft_rev bigint not null,
  created_at timestamptz not null default now()
);
create table if not exists ai_setup_state (
  id integer primary key default 1 check (id = 1),
  draft_rev bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into ai_setup_state (id) values (1) on conflict do nothing;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orca_app') then
    grant select, insert on ai_setup_blobs to orca_app;
    grant select, insert, update, delete on ai_setup_draft to orca_app;
    grant select, insert on ai_setup_releases to orca_app;
    grant select, update on ai_setup_state to orca_app;
  end if;
end $$;
"""


class StoreError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def lit(text: str) -> str:
    """A dollar-quoted SQL literal for text (never contains its own tag)."""
    if "\0" in text:
        raise StoreError("invalid_path", "text contains a NUL byte")
    while True:
        tag = f"$as{secrets.token_hex(6)}$"
        if tag not in text:
            return f"{tag}{text}{tag}"


def sha_lit(sha: str) -> str:
    if not SHA_RE.match(sha):
        raise StoreError("invalid_sha", f"not a sha256: {sha!r}")
    return f"'{sha}'"


def clean_path(rel: str) -> str:
    parts = rel.split("/")
    if not rel or rel.startswith("/") or "\0" in rel or any(p in ("", ".", "..") for p in parts):
        raise StoreError("invalid_path", f"{rel!r} is not a clean relative path")
    return rel


def mode_of(path: Path) -> int:
    return EXEC_MODE if path.stat().st_mode & 0o111 else FILE_MODE


# ---------------------------------------------------------------------------
# database access
# ---------------------------------------------------------------------------

def _password() -> str:
    path = Path(os.environ.get("ORCA_UTIL_CREDENTIALS")
                or Path.home() / ".config" / "orca-agent-store" / "credentials.env")
    try:
        if os.name != "nt" and path.stat().st_mode & 0o077:
            raise StoreError("store_unavailable", f"{path} must be readable only by its owner (chmod 600)")
        text = path.read_text(encoding="utf-8")
    except OSError:
        raise StoreError("store_unavailable", f"no agent-store credentials at {path}") from None
    for line in text.splitlines():
        match = re.match(r"^ORCA_APP_PASSWORD=([A-Za-z0-9]+)$", line.strip())
        if match:
            return match.group(1)
    raise StoreError("store_unavailable", f"{path} has no ORCA_APP_PASSWORD line")


def _psql() -> str:
    for candidate in (os.environ.get("ORCA_UTIL_PSQL"), shutil.which("psql"), "/opt/homebrew/bin/psql",
                      "/usr/local/bin/psql", "/usr/bin/psql"):
        if candidate and Path(candidate).is_file():
            return candidate
    raise StoreError("store_unavailable", "psql was not found on the host (install the PostgreSQL client)")


def run_sql(script: str, owner: Optional[str] = None, timeout: int = 120) -> List[Any]:
    """One transaction; each output line is one JSON value. `owner` (migrations only) is the table owner's role."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    password = os.environ.get("ORCA_UTIL_MIGRATE_PASSWORD", "") if owner else _password()
    env.update(PGPASSWORD=password, PGCONNECT_TIMEOUT="5", PGAPPNAME="orca-aisetup")
    args = [_psql(), "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "--single-transaction",
            "-h", os.environ.get("ORCA_UTIL_PGHOST", "127.0.0.1"), "-p", os.environ.get("ORCA_UTIL_PGPORT", "5432"),
            "-U", owner or os.environ.get("ORCA_UTIL_PGUSER", "orca_app"),
            "-d", os.environ.get("ORCA_UTIL_DATABASE", "orca_agent_store")]
    try:
        done = subprocess.run(args, input="set search_path = agent_store;\n" + script, capture_output=True,
                              text=True, env=env, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise StoreError("store_unavailable", f"psql could not run ({type(error).__name__})") from None
    if done.returncode == 2:
        raise StoreError("store_unavailable", "the agent store (Postgres) is not reachable")
    if done.returncode != 0:
        first = (done.stderr.strip().splitlines() or ["unknown error"])[0]
        if "ai_setup_conflict" in done.stderr:
            raise StoreError("conflict", "the ai-setup draft changed meanwhile; reload and retry")
        if re.search(r'relation "(agent_store\.)?ai_setup_\w+" does not exist', done.stderr):
            raise StoreError("store_not_migrated", "the ai-setup tables are missing: run "
                             "`aisetup_helper.py migrate` once as the agent-store owner")
        raise StoreError("store_error", re.sub(r"postgres(ql)?://\S+", "postgres://***", first)[:400])
    return [json.loads(line) for line in done.stdout.splitlines() if line.strip()]


def migrate() -> Dict[str, Any]:
    owner = os.environ.get("ORCA_UTIL_MIGRATE_USER", "").strip()
    if not owner:
        raise StoreError("invalid_request", "set ORCA_UTIL_MIGRATE_USER to the agent-store table owner role "
                         "(and ORCA_UTIL_MIGRATE_PASSWORD, if it needs one)")
    run_sql(MIGRATION, owner=owner)
    return {"migrated": True, "tables": ["ai_setup_blobs", "ai_setup_draft", "ai_setup_releases", "ai_setup_state"]}


def location() -> str:
    """Which database the store uses (host:port/database; no credentials)."""
    return (f"{os.environ.get('ORCA_UTIL_PGHOST', '127.0.0.1')}:{os.environ.get('ORCA_UTIL_PGPORT', '5432')}/"
            f"{os.environ.get('ORCA_UTIL_DATABASE', 'orca_agent_store')}")


class Store:
    """The four ai_setup tables. Every write is one transaction fenced by `draft_rev`."""

    def state(self) -> Dict[str, Any]:
        """{migrated, rev, files, release: latest release header or None, location}."""
        rows = run_sql("select json_build_object('ready', to_regclass('agent_store.ai_setup_state') is not null);")
        if not rows or not rows[0].get("ready"):
            return {"migrated": False, "rev": 0, "files": 0, "release": None, "location": location()}
        rows = run_sql(
            "select json_build_object('rev', (select draft_rev from ai_setup_state where id = 1),"
            " 'files', (select count(*) from ai_setup_draft),"
            " 'release', (select json_build_object('id', id, 'message', message, 'author', author,"
            "   'createdAt', created_at, 'files', (select count(*) from jsonb_object_keys(files)))"
            "   from ai_setup_releases order by id desc limit 1));")
        return {"migrated": True, **rows[0], "location": location()}

    def draft(self) -> Tuple[int, Listing]:
        rows = run_sql("select json_build_object('rev', draft_rev) from ai_setup_state where id = 1;"
                       "select json_build_object('path', path, 'sha', sha, 'mode', mode) from ai_setup_draft;")
        if not rows or "rev" not in rows[0]:
            raise StoreError("store_not_migrated", "ai_setup_state has no row; run `aisetup_helper.py migrate`")
        return int(rows[0]["rev"]), {r["path"]: (r["sha"], int(r["mode"])) for r in rows[1:]}

    def blobs(self, shas: Iterable[str]) -> Dict[str, bytes]:
        wanted = sorted(set(shas))
        out: Dict[str, bytes] = {}
        for start in range(0, len(wanted), 400):
            chunk = wanted[start:start + 400]
            rows = run_sql("select json_build_object('sha', sha, 'b64', encode(content, 'base64')) from ai_setup_blobs"
                           f" where sha in ({', '.join(sha_lit(s) for s in chunk)});")
            for row in rows:
                out[row["sha"]] = base64.b64decode(row["b64"])
        missing = [s for s in wanted if s not in out]
        if missing:
            raise StoreError("store_error", f"{len(missing)} file bodies are missing from ai_setup_blobs")
        return out

    def write(self, rev: int, upserts: Dict[str, Tuple[bytes, int]], deletes: Iterable[str],
              replace_all: bool = False) -> int:
        """Apply draft changes if the draft is still at `rev`; returns the new rev."""
        parts = [_fence(rev)]
        if replace_all:
            parts.append("delete from ai_setup_draft;")
        seen = set()
        for path, (data, mode) in sorted(upserts.items()):
            clean_path(path)
            if mode not in (FILE_MODE, EXEC_MODE):
                raise StoreError("invalid_request", f"{path}: unsupported mode {oct(mode)}")
            sha = sha256(data)
            if sha not in seen:
                seen.add(sha)
                parts.append(f"insert into ai_setup_blobs (sha, content) values ({sha_lit(sha)}, "
                             f"decode('{base64.b64encode(data).decode()}', 'base64')) on conflict do nothing;")
            parts.append(f"insert into ai_setup_draft (path, sha, mode) values ({lit(path)}, {sha_lit(sha)}, {mode}) "
                         "on conflict (path) do update set sha = excluded.sha, mode = excluded.mode;")
        gone = sorted(set(deletes) - set(upserts))
        if gone and not replace_all:
            parts.append("delete from ai_setup_draft where path in (" + ", ".join(lit(clean_path(p)) for p in gone)
                         + ");")
        parts.append("select json_build_object('rev', draft_rev) from ai_setup_state where id = 1;")
        return int(run_sql("\n".join(parts), timeout=300)[-1]["rev"])

    def reset(self, rev: int, files: Listing, paths: Optional[Iterable[str]] = None) -> int:
        """Point draft paths at existing blobs (discard, restore): `paths` None means the whole draft."""
        parts = [_fence(rev)]
        if paths is None:
            parts.append("delete from ai_setup_draft;")
            targets = sorted(files)
        else:
            targets = sorted(set(paths))
            absent = [p for p in targets if p not in files]
            if absent:
                parts.append("delete from ai_setup_draft where path in (" + ", ".join(lit(clean_path(p))
                                                                                      for p in absent) + ");")
            targets = [p for p in targets if p in files]
        for path in targets:
            sha, mode = files[path]
            parts.append(f"insert into ai_setup_draft (path, sha, mode) values ({lit(clean_path(path))}, "
                         f"{sha_lit(sha)}, {int(mode)}) on conflict (path) do update set sha = excluded.sha, "
                         "mode = excluded.mode;")
        parts.append("select json_build_object('rev', draft_rev) from ai_setup_state where id = 1;")
        return int(run_sql("\n".join(parts), timeout=300)[-1]["rev"])

    def publish(self, rev: int, message: str, author: str) -> Dict[str, Any]:
        """Snapshot the draft as a new release, if the draft is still at `rev`."""
        rows = run_sql(
            f"do $$ begin perform 1 from ai_setup_state where id = 1 and draft_rev = {int(rev)} for update;"
            " if not found then raise exception 'ai_setup_conflict'; end if; end $$;\n"
            "insert into ai_setup_releases (message, author, files, draft_rev) select "
            f"{lit(message)}, {lit(author)}, coalesce(jsonb_object_agg(path, jsonb_build_array(sha, mode)), "
            f"'{{}}'::jsonb), {int(rev)} from ai_setup_draft "
            "returning json_build_object('id', id, 'message', message, 'author', author, 'createdAt', created_at);")
        return rows[-1]

    def releases(self, limit: int = 30) -> List[Dict[str, Any]]:
        return run_sql("select json_build_object('id', id, 'message', message, 'author', author, 'createdAt', "
                       "created_at, 'files', (select count(*) from jsonb_object_keys(files))) from ai_setup_releases "
                       f"order by id desc limit {max(1, min(int(limit), 500))};")

    def release(self, release_id: Optional[int] = None) -> Optional[Dict[str, Any]]:
        """A release with its files ({path: (sha, mode)}); the latest one when `release_id` is None."""
        where = f"where id = {int(release_id)}" if release_id is not None else "order by id desc limit 1"
        rows = run_sql("select json_build_object('id', id, 'message', message, 'author', author, 'createdAt', "
                       f"created_at, 'files', files) from ai_setup_releases {where};")
        if not rows:
            return None
        row = rows[0]
        row["files"] = {p: (v[0], int(v[1])) for p, v in (row.get("files") or {}).items()}
        return row


def _fence(rev: int) -> str:
    return ("do $$ begin update ai_setup_state set draft_rev = draft_rev + 1, updated_at = now() "
            f"where id = 1 and draft_rev = {int(rev)}; "
            "if not found then raise exception 'ai_setup_conflict'; end if; end $$;")


# ---------------------------------------------------------------------------
# local folders: the materialized draft and releases
# ---------------------------------------------------------------------------

def scan(folder: Path) -> Listing:
    """Every file under `folder` as {path: (sha, mode)}, skipping caches and editor/OS junk."""
    out: Listing = {}
    if not folder.is_dir():
        return out
    for dirpath, dirnames, filenames in os.walk(folder):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in filenames:
            path = Path(dirpath) / name
            rel = path.relative_to(folder).as_posix()
            if JUNK.search(rel) or path.is_symlink() or not path.is_file():
                continue
            out[rel] = (sha256(path.read_bytes()), mode_of(path))
    return out


def write_tree(folder: Path, files: Listing, bodies: Dict[str, bytes], current: Optional[Listing] = None) -> None:
    """Make `folder` hold exactly `files` (only rewriting what differs from `current`)."""
    current = scan(folder) if current is None else current
    for rel in sorted(set(current) - set(files)):
        target = folder / rel
        if target.is_file():
            target.unlink()
        _prune_empty(folder, target.parent)
    for rel, (sha, mode) in files.items():
        target = folder / rel
        if current.get(rel) == (sha, mode) and target.is_file():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
        tmp.write_bytes(bodies[sha])
        os.chmod(tmp, mode)
        os.replace(tmp, target)


def _prune_empty(root: Path, folder: Path) -> None:
    while folder != root and root in folder.parents:
        try:
            folder.rmdir()
        except OSError:
            return
        folder = folder.parent


class Draft:
    """The draft materialized in `<home>/draft/`, kept in step with ai_setup_draft through `<home>/draft.json`."""

    def __init__(self, home: Path, store: Store) -> None:
        self.home = home
        self.dir = home / "draft"
        self.manifest = home / "draft.json"
        self.store = store
        self.rev = -1
        self.files: Listing = {}

    def _local(self) -> Tuple[int, Listing]:
        try:
            data = json.loads(self.manifest.read_text(encoding="utf-8"))
            return int(data["rev"]), {p: (v[0], int(v[1])) for p, v in data["files"].items()}
        except (OSError, ValueError, KeyError, TypeError):
            return -1, {}

    def _save(self) -> None:
        tmp = self.manifest.with_suffix(".tmp")
        tmp.write_text(json.dumps({"rev": self.rev, "files": {p: list(v) for p, v in self.files.items()}}),
                       encoding="utf-8")
        os.replace(tmp, self.manifest)

    def sync(self, verify: bool = False) -> int:
        """Bring the folder up to the database; `verify` also repairs local drift (before a change)."""
        rev, local = self._local()
        db_rev = int(run_sql("select json_build_object('rev', draft_rev) from ai_setup_state where id = 1;")[0]["rev"])
        on_disk = scan(self.dir) if verify or rev != db_rev or not self.dir.is_dir() else local
        if rev == db_rev and on_disk == local and self.dir.is_dir():
            self.rev, self.files = rev, local
            return rev
        db_rev, files = self.store.draft()
        needed = {sha for p, (sha, _m) in files.items() if on_disk.get(p, ("", 0))[0] != sha}
        bodies = self.store.blobs(needed)
        bodies.update(self._bodies_on_disk(files, on_disk, needed))
        self.dir.mkdir(parents=True, exist_ok=True)
        write_tree(self.dir, files, bodies, on_disk)
        self.rev, self.files = db_rev, files
        self._save()
        return db_rev

    def _bodies_on_disk(self, files: Listing, on_disk: Listing, needed: set) -> Dict[str, bytes]:
        out: Dict[str, bytes] = {}
        for rel, (sha, _mode) in files.items():
            if sha not in needed and sha not in out and on_disk.get(rel, ("", 0))[0] == sha:
                out[sha] = (self.dir / rel).read_bytes()
        return out

    def push(self) -> Dict[str, Any]:
        """Send what changed in the folder since the last sync to the database (fenced by rev)."""
        after = scan(self.dir)
        changed = {p: e for p, e in after.items() if self.files.get(p) != e}
        deleted = [p for p in self.files if p not in after]
        if not changed and not deleted:
            return {"rev": self.rev, "changed": [], "deleted": []}
        bodies = {p: ((self.dir / p).read_bytes(), mode) for p, (_sha, mode) in changed.items()}
        _check_sizes(bodies, after)
        try:
            self.rev = self.store.write(self.rev, bodies, deleted)
        except StoreError:
            self.manifest.unlink(missing_ok=True)       # the folder no longer matches: rebuild it next time
            raise
        self.files = after
        self._save()
        return {"rev": self.rev, "changed": sorted(changed), "deleted": sorted(deleted)}

    def replace(self, files: Dict[str, Tuple[bytes, int]]) -> int:
        """Replace the whole draft (import)."""
        _check_sizes(files, {p: (sha256(d), m) for p, (d, m) in files.items()})
        self.rev = self.store.write(self.rev, files, [], replace_all=True)
        self.manifest.unlink(missing_ok=True)
        return self.sync()


def _check_sizes(bodies: Dict[str, Tuple[bytes, int]], tree: Listing) -> None:
    for rel, (data, _mode) in bodies.items():
        if len(data) > MAX_FILE_BYTES:
            raise StoreError("too_large", f"{rel} is larger than {MAX_FILE_BYTES // (1024 * 1024)} MB")
    if sum(len(d) for d, _m in bodies.values()) > MAX_TREE_BYTES:
        raise StoreError("too_large", "the change is larger than 200 MB")
    if len(tree) > 20_000:
        raise StoreError("too_large", "more than 20000 files")


def read_folder(folder: Path) -> Dict[str, Tuple[bytes, int]]:
    """Files to import from a folder: Git's tracked and staged files when it is a checkout, else every file."""
    listed: Optional[List[str]] = None
    if (folder / ".git").exists():
        done = subprocess.run(["git", "-C", str(folder), "ls-files", "-z", "--cached"], capture_output=True,
                              timeout=60, check=False)
        if done.returncode == 0:
            listed = [p for p in done.stdout.decode("utf-8", "surrogateescape").split("\0") if p]
    if listed is None:
        listed = list(scan(folder))
    out: Dict[str, Tuple[bytes, int]] = {}
    for rel in listed:
        path = folder / rel
        if path.is_symlink() or not path.is_file() or JUNK.search(rel) or set(rel.split("/")) & SKIP_DIRS:
            continue
        if AGENT_STATE.search(rel):
            continue
        out[clean_path(rel)] = (path.read_bytes(), mode_of(path))
    return out


def materialize_release(home: Path, store: Store, release: Dict[str, Any]) -> Path:
    """`<home>/releases/<id>/` holding the release's files (written once, then reused)."""
    folder = home / "releases" / str(int(release["id"]))
    done_mark = folder / ".orca-release.json"
    if done_mark.is_file():
        return folder
    files: Listing = release["files"]
    bodies = store.blobs(sha for sha, _m in files.values())
    tmp = home / "releases" / f".tmp-{release['id']}-{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    write_tree(tmp, files, bodies, {})
    (tmp / ".orca-release.json").write_text(json.dumps({"id": release["id"], "message": release["message"],
                                                        "createdAt": release["createdAt"]}), encoding="utf-8")
    shutil.rmtree(folder, ignore_errors=True)
    os.replace(tmp, folder)
    return folder


def prune_releases(home: Path, keep: Iterable[int], newest: int = 5) -> None:
    base = home / "releases"
    if not base.is_dir():
        return
    ids = sorted((int(p.name) for p in base.iterdir() if p.is_dir() and p.name.isdigit()), reverse=True)
    keep_set = set(ids[:newest]) | set(keep)
    for rid in ids:
        if rid not in keep_set:
            shutil.rmtree(base / str(rid), ignore_errors=True)


def changes(base: Listing, draft: Listing) -> List[Dict[str, str]]:
    """Draft paths that differ from `base` (a release), as {path, status: A|M|D}."""
    out = []
    for rel in sorted(set(base) | set(draft)):
        if rel not in base:
            out.append({"path": rel, "status": "A"})
        elif rel not in draft:
            out.append({"path": rel, "status": "D"})
        elif base[rel] != draft[rel]:
            out.append({"path": rel, "status": "M"})
    return out


def unified_diff(rel: str, old: Optional[bytes], new: Optional[bytes]) -> str:
    """A Git-style diff of one file (binary files are summarized)."""
    head = f"diff --git a/{rel} b/{rel}\n"
    if old is None:
        head += "new file\n"
    elif new is None:
        head += "deleted file\n"
    try:
        a = (old or b"").decode("utf-8").splitlines(keepends=True)
        b = (new or b"").decode("utf-8").splitlines(keepends=True)
    except UnicodeDecodeError:
        return head + "Binary files differ\n"
    body = "".join(line if line.endswith("\n") else line + "\n\\ No newline at end of file\n"
                   for line in difflib.unified_diff(a, b, "/dev/null" if old is None else f"a/{rel}",
                                                    "/dev/null" if new is None else f"b/{rel}"))
    return head + (body or "(mode changed)\n")
