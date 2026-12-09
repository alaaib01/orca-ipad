#!/usr/bin/env python3
"""Orca app helper for ai-setup: runs on the remote Orca host, next to the ai-setup checkout it manages.

The Orca iPad/macOS app ships this file and writes it to `<ai-setup checkout>/.orca-app/bin/aisetup_helper.py` through
the host's `files.write` RPC (the folder is added to the checkout's `.git/info/exclude`, so Git never sees it).
The app and the helper talk through a mailbox folder, `<checkout>/.orca-app/`:

    inbox/<id>.json     request  {"id", "op", "params", "root"}             written by the app
    outbox/<id>.json    response {"id", "ok", "result" | "error", ...}      written by the helper (atomic rename)
    outbox/<id>.log     live output of long operations (installer, tests)
    daemon.json         heartbeat of `serve` (optional background service)

A request is executed either by the background service (`serve`, installed as a launchd agent or systemd user unit
with `service-install`) or, when no service is running, by a short-lived host terminal the app opens with
`aisetup_helper.py run <id>`. Both paths claim a request by renaming it, so it never runs twice.

Python 3.9+ standard library only. Every path is checked to stay inside the checkout; installer and test commands are
built from a fixed list of arguments, never from free text.

CLI:
    aisetup_helper.py version
    aisetup_helper.py run <id> --mailbox <dir>
    aisetup_helper.py serve --mailbox <dir>
    aisetup_helper.py call '<json request>' [--root <checkout>]      (manual use and tests; prints the response)
    aisetup_helper.py service-install|service-uninstall --mailbox <dir>
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

HELPER_VERSION = "1.0.0"
MAILBOX_NAME = ".orca-app"
SERVICE_LABEL = "com.orca.aisetup-helper"
MAX_READ_BYTES = 2 * 1024 * 1024
MAX_LIST_ENTRIES = 4000
RUN_TIMEOUT = 20 * 60
OUTBOX_TTL = 60 * 60
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
DOC_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md$")
REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,80}$")
SKILL_PREFIXES = ("Use when ", "Use before ", "Use only when ")
SKILL_MAX_DESCRIPTION = 100
SKILL_MAX_NAME_DESCRIPTION = 130
SKILL_MODES = ("auto", "name-only", "explicit-only")
SKIP_NAMES = {"__pycache__", ".DS_Store", ".pytest_cache"}
# Guards that consult user_override.allowed() before blocking: a switched-off rule passes through them.
SWITCHABLE_GUARDS = ("guard_bash", "guard_edit", "watch_bash", "guard_linear", "guard_browser")
SWITCH_MARK_BEGIN = "# >>> orca-app rule switches"
SWITCH_MARK_END = "# <<< orca-app rule switches"
SWITCH_FUNCTION = '''# >>> orca-app rule switches (added by the Orca app's ai-setup helper; the switch file is written only by the app)
def switched_off(project: Path, rule: str) -> bool:
    """True when the user switched `rule` off in the Orca app, for every repo or for this project's repo.

    The switch file lives in the hook state folder, which agents cannot write (R-MACHINERY); unreadable means on."""
    base = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state") / "ai-setup"
    try:
        data = json.loads((base / "app" / "rule-switches.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if not isinstance(data, dict):
        return False
    off = {item for item in data.get("off") or [] if isinstance(item, str)}
    projects = data.get("projects") if isinstance(data.get("projects"), dict) else {}
    if projects:
        roots = {str(project)}
        try:
            roots.add(str(project.resolve()))
            link = project / ".git"
            if link.is_file():      # a linked worktree: its main checkout owns the switch
                found = re.match(r"gitdir:\\s*(.+?)/\\.git/worktrees/", link.read_text(encoding="utf-8"))
                if found:
                    roots.add(found.group(1))
        except OSError:
            pass
        for key, rules in projects.items():
            if isinstance(rules, list) and any(r == key or r.startswith(key.rstrip("/") + "/") for r in roots):
                off.update(item for item in rules if isinstance(item, str))
    return rule in off
# <<< orca-app rule switches


'''
SWITCH_CALL = "    if switched_off(project, rule):\n        return True\n"
ALLOWED_ANCHOR = re.compile(r'(def allowed\(payload: dict, project: Path, rule: str, subject: str\) -> bool:\n'
                            r'    """[^\n]*"""\n)')
TEST_SUITE_RE = re.compile(r"^test_[a-z0-9_]+\.py$")


class HelperError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


# ---------------------------------------------------------------------------
# paths and small utilities
# ---------------------------------------------------------------------------

def home() -> Path:
    return Path(os.path.expanduser("~"))


def state_base() -> Path:
    return Path(os.environ.get("XDG_STATE_HOME") or home() / ".local" / "state") / "ai-setup"


def switch_file() -> Path:
    return state_base() / "app" / "rule-switches.json"


def installed_hooks_dir() -> Path:
    return home() / ".local" / "share" / "ai-setup" / "hooks"


def source_link() -> Path:
    return home() / ".local" / "share" / "ai-setup" / "source"


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        if path.exists():
            os.chmod(tmp, path.stat().st_mode & 0o777)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_json(path: Path, default: Any = None) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


_DECODER = json.JSONDecoder()


def _skip_ws(text: str, i: int) -> int:
    while i < len(text) and text[i] in " \t\r\n":
        i += 1
    return i


def _members(text: str, start: int) -> List[tuple]:
    """(key, key_start, value_start, value_end) for each member of the object or array opening at `start`."""
    closing = "}" if text[start] == "{" else "]"
    out: List[tuple] = []
    i = _skip_ws(text, start + 1)
    if text[i] == closing:
        return out
    while True:
        key, key_start = None, i
        if closing == "}":
            key, i = _DECODER.raw_decode(text, i)
            i = _skip_ws(text, i)
            i = _skip_ws(text, i + 1)      # ':'
        _, end = _DECODER.raw_decode(text, i)
        out.append((key, key_start, i, end))
        i = _skip_ws(text, end)
        if text[i] == closing:
            return out
        i = _skip_ws(text, i + 1)          # ','


def _line_indent(text: str, pos: int) -> int:
    line_start = text.rfind("\n", 0, pos) + 1
    return len(text[line_start:pos]) - len(text[line_start:pos].lstrip(" "))


def _splice(text: str, start: int, end: int, old: Any, new: Any) -> str:
    """The new value's text, reusing the original text of every unchanged member so a save keeps hand formatting."""
    if old == new and type(old) is type(new):
        return text[start:end]
    indent = _line_indent(text, start)
    original = text[start:end]
    if isinstance(old, dict) and isinstance(new, dict) and old and new:
        members = _members(text, start)
        if list(old.keys()) == list(new.keys()):
            out, cursor = [], start
            for key, _, vs, ve in members:
                out.append(text[cursor:vs])
                out.append(_splice(text, vs, ve, old[key], new[key]))
                cursor = ve
            out.append(text[cursor:end])
            return "".join(out)
        kept = {key: text[ks:ve] for key, ks, vs, ve in members if key in new and old.get(key) == new[key]}
        pieces = [kept.get(k) or (json.dumps(k, ensure_ascii=False) + ": " +
                                  format_json(v, indent=indent + 2, used=indent + 4 + len(k)).rstrip("\n"))
                  for k, v in new.items()]
        return _join(original, pieces, indent, "{", "}", start - text.rfind("\n", 0, start) - 1)
    if isinstance(old, list) and isinstance(new, list) and old and new:
        members = _members(text, start)
        if len(old) == len(new):
            out, cursor = [], start
            for (_, _, vs, ve), o, n in zip(members, old, new):
                out.append(text[cursor:vs])
                out.append(_splice(text, vs, ve, o, n))
                cursor = ve
            out.append(text[cursor:end])
            return "".join(out)
        unused = list(range(len(old)))
        pieces = []
        for item in new:
            match = next((j for j in unused if old[j] == item), None)
            if match is not None:
                unused.remove(match)
                pieces.append(text[members[match][2]:members[match][3]])
            else:
                pieces.append(format_json(item, indent=indent + 2, used=indent + 2).rstrip("\n"))
        return _join(original, pieces, indent, "[", "]", start - text.rfind("\n", 0, start) - 1)
    return format_json(new, indent=indent, used=indent).rstrip("\n")


def _join(original: str, pieces: List[str], indent: int, opening: str, closing: str, column: int) -> str:
    if "\n" not in original and sum(len(p) + 2 for p in pieces) + column < 118:
        inner = ", ".join(pieces)
        padded = original[1:2] == " "
        return f"{opening} {inner} {closing}" if padded else f"{opening}{inner}{closing}"
    pad = " " * (indent + 2)
    return opening + "\n" + ",\n".join(pad + p for p in pieces) + "\n" + " " * indent + closing


def dump_preserving(old_text: str, new_value: Any) -> str:
    """Serialize new_value, keeping the original text of everything that did not change."""
    try:
        old_value = json.loads(old_text)
        start = _skip_ws(old_text, 0)
        _, end = _DECODER.raw_decode(old_text, start)
    except ValueError:
        return format_json(new_value)
    return old_text[:start] + _splice(old_text, start, end, old_value, new_value) + old_text[end:]


def format_json(value: Any, width: int = 118, indent: int = 0, used: int = 0) -> str:
    """Stable, compact JSON: a value stays on one line when it fits, else one entry per line (keeps key order)."""

    def fmt(v: Any, indent: int, used: int) -> str:
        flat = json.dumps(v, ensure_ascii=False, separators=(", ", ": "))
        if not isinstance(v, (dict, list)) or not v or used + len(flat) <= width:
            return flat
        pad = " " * (indent + 2)
        if isinstance(v, dict):
            rows = []
            for key, item in v.items():
                head = f"{pad}{json.dumps(key, ensure_ascii=False)}: "
                rows.append(head + fmt(item, indent + 2, len(head)))
            return "{\n" + ",\n".join(rows) + "\n" + " " * indent + "}"
        if all(not isinstance(item, (dict, list)) for item in v):
            lines, line = [], ""
            for item in v:
                text = json.dumps(item, ensure_ascii=False)
                if line and len(pad) + len(line) + len(text) + 2 > width:
                    lines.append(line + ",")
                    line = text
                else:
                    line = f"{line}, {text}" if line else text
            lines.append(line)
            return "[" + "".join("\n" + pad + row for row in lines) + "\n" + " " * indent + "]"
        rows = [pad + fmt(item, indent + 2, len(pad)) for item in v]
        return "[\n" + ",\n".join(rows) + "\n" + " " * indent + "]"

    return fmt(value, indent, used) + "\n"


def run(argv: List[str], cwd: Path, timeout: int = 60, log: Optional[Path] = None,
        env: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """Run a fixed argv (never a shell); stream combined output to `log` when given."""
    started = time.time()
    merged = dict(os.environ)
    merged.update(env or {})
    merged.setdefault("PYTHONDONTWRITEBYTECODE", "1")
    try:
        proc = subprocess.Popen(argv, cwd=str(cwd), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, env=merged, text=True, errors="replace")
    except OSError as exc:
        raise HelperError("spawn_failed", f"could not start {argv[0]}: {exc}") from exc
    chunks: List[str] = []
    timed_out = False

    def pump() -> None:
        assert proc.stdout is not None
        handle = open(log, "a", encoding="utf-8") if log else None
        try:
            for line in proc.stdout:
                chunks.append(line)
                if handle:
                    handle.write(line)
                    handle.flush()
        finally:
            if handle:
                handle.close()

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        proc.kill()
        proc.wait()
    reader.join(timeout=5)
    if proc.stdout is not None:
        proc.stdout.close()
    output = "".join(chunks)
    if len(output) > 400_000:
        output = output[:50_000] + "\n… output truncated …\n" + output[-300_000:]
    return {"argv": argv, "code": proc.returncode, "timedOut": timed_out, "output": output,
            "durationMs": int((time.time() - started) * 1000)}


def git(root: Path, *args: str, timeout: int = 60) -> Dict[str, Any]:
    return run(["git", "-C", str(root), *args], root, timeout=timeout)


def git_ok(root: Path, *args: str) -> str:
    done = git(root, *args)
    if done["code"] != 0:
        raise HelperError("git_failed", done["output"].strip()[-600:] or f"git {' '.join(args)} failed")
    return done["output"]


# ---------------------------------------------------------------------------
# checkout validation
# ---------------------------------------------------------------------------

def validate_root(raw: Any) -> Path:
    if not isinstance(raw, str) or not raw.startswith("/"):
        raise HelperError("invalid_root", "the ai-setup checkout path must be absolute")
    root = Path(raw).resolve()
    if not (root / "rule-sets" / "rule-sets.json").is_file() or not (root / "setup.sh").is_file():
        raise HelperError("not_ai_setup", f"{root} is not an ai-setup checkout (rule-sets/rule-sets.json, setup.sh)")
    return root


def safe_rel(root: Path, rel: Any, allow_missing: bool = True) -> Path:
    if not isinstance(rel, str) or not rel or rel.startswith("/") or "\0" in rel:
        raise HelperError("invalid_path", "a relative path inside the checkout is required")
    parts = Path(rel).parts
    if any(p in ("..", ".git", MAILBOX_NAME) for p in parts):
        raise HelperError("invalid_path", f"{rel}: not allowed")
    target = (root / rel)
    resolved = target.resolve()
    if resolved != root and root not in resolved.parents:
        raise HelperError("invalid_path", f"{rel}: leaves the checkout")
    if not allow_missing and not target.exists():
        raise HelperError("not_found", f"{rel} does not exist")
    return target


def rel_of(root: Path, path: Path) -> str:
    return path.relative_to(root).as_posix()


def ensure_mailbox_excluded(root: Path) -> None:
    """Keep `.orca-app/` out of Git: add it to the checkout's info/exclude (shared by its worktrees)."""
    done = git(root, "rev-parse", "--git-common-dir")
    if done["code"] != 0:
        return
    common = Path(done["output"].strip())
    if not common.is_absolute():
        common = (root / common).resolve()
    exclude = common / "info" / "exclude"
    line = f"/{MAILBOX_NAME}/"
    try:
        text = exclude.read_text(encoding="utf-8") if exclude.is_file() else ""
        if line not in text.splitlines():
            exclude.parent.mkdir(parents=True, exist_ok=True)
            with open(exclude, "a", encoding="utf-8") as handle:
                handle.write(("" if text.endswith("\n") or not text else "\n") + line + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------------------
# reading the ai-setup model
# ---------------------------------------------------------------------------

def load_rule_sets(root: Path) -> Dict[str, Any]:
    path = root / "rule-sets" / "rule-sets.json"
    data = read_json(path)
    if not isinstance(data, dict):
        raise HelperError("invalid_config", "rule-sets/rule-sets.json is not valid JSON")
    return data


def load_catalog(root: Path) -> Dict[str, Any]:
    data = read_json(root / "rule-sets" / "skill-catalog.json", {})
    return data if isinstance(data, dict) else {}


def frontmatter(text: str) -> Dict[str, str]:
    if not text.startswith("---\n"):
        return {}
    end = text.find("\n---", 4)
    if end < 0:
        return {}
    found: Dict[str, str] = {}
    for line in text[4:end].splitlines():
        match = re.match(r"^([A-Za-z0-9_-]+):[ \t]*(.*)$", line)
        if match:
            value = match.group(2).strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1].replace('\\"', '"')
            found[match.group(1)] = value
    return found


def classify(rel: str) -> str:
    parts = rel.split("/")
    name = parts[-1]
    if "/skills/" in f"/{rel}" and len(parts) >= 4:
        return "skill"
    if "/.claude/hooks/" in f"/{rel}" or (len(parts) > 3 and parts[2] == "hooks"):
        return "hook"
    if "/.ai/rules/" in f"/{rel}":
        return "rule"
    if name.endswith(".md"):
        return "doc"
    if name.endswith(".json") or name.endswith(".toml") or name.endswith(".yaml") or name.endswith(".yml"):
        return "config"
    return "other"


def walk_files(folder: Path, root: Path, limit: int = MAX_LIST_ENTRIES) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    if not folder.is_dir():
        return out
    for current, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_NAMES)
        for name in sorted(files):
            if name in SKIP_NAMES or name.endswith(".pyc"):
                continue
            path = Path(current) / name
            try:
                size = path.stat().st_size
            except OSError:
                continue
            rel = rel_of(root, path)
            out.append({"path": rel, "size": size, "kind": classify(rel)})
            if len(out) >= limit:
                return out
    return out


def skill_record(root: Path, skill_dir: Path, set_name: str, catalog: Dict[str, Any]) -> Dict[str, Any]:
    skill_md = skill_dir / "SKILL.md"
    meta: Dict[str, str] = {}
    try:
        meta = frontmatter(skill_md.read_text(encoding="utf-8", errors="replace")[:20000])
    except OSError:
        pass
    name = skill_dir.name
    entry = (catalog.get("skills") or {}).get(name) or {}
    files = walk_files(skill_dir, root, 400)
    return {
        "name": name, "set": set_name, "path": rel_of(root, skill_dir), "skillFile": rel_of(root, skill_md),
        "title": meta.get("name", name), "description": meta.get("description", ""),
        "disableModelInvocation": meta.get("disable-model-invocation") == "true",
        "defaultMode": entry.get("defaultMode"), "catalogOrigin": entry.get("origin"),
        "fileCount": len(files), "problems": skill_problems(name, meta.get("description", ""), skill_md.is_file()),
    }


def skill_problems(name: str, description: str, has_file: bool = True) -> List[str]:
    problems = []
    if not has_file:
        problems.append("SKILL.md is missing")
    if not NAME_RE.match(name):
        problems.append("name must be lowercase and dash-separated")
    if not description:
        problems.append("frontmatter has no one-line description")
    else:
        if not description.startswith(SKILL_PREFIXES):
            problems.append("description must start with 'Use when', 'Use before' or 'Use only when'")
        if len(description) > SKILL_MAX_DESCRIPTION:
            problems.append(f"description is {len(description)} chars (max {SKILL_MAX_DESCRIPTION})")
        if len(name) + len(description) > SKILL_MAX_NAME_DESCRIPTION:
            problems.append(f"name + description is {len(name) + len(description)} chars "
                            f"(max {SKILL_MAX_NAME_DESCRIPTION})")
    return problems


def manifest_for(target: str) -> Path:
    key = "repo-" + hashlib.sha256(target.encode()).hexdigest()[:16]
    return state_base() / "install" / f"{key}.json"


def install_state(target: str) -> Dict[str, Any]:
    candidates = [target]
    try:
        real = str(Path(target).resolve())
        if real != target:
            candidates.append(real)
    except OSError:
        pass
    for candidate in candidates:
        manifest = manifest_for(candidate)
        if manifest.is_file():
            data = read_json(manifest, {}) or {}
            return {"installed": True, "entries": len(data.get("entries") or {}),
                    "installedAt": int(manifest.stat().st_mtime * 1000), "manifest": str(manifest)}
    return {"installed": False, "entries": 0}


def list_manifests() -> List[Dict[str, Any]]:
    folder = state_base() / "install"
    out = []
    for manifest in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        data = read_json(manifest, {}) or {}
        target = data.get("target") if manifest.name != "global.json" else "global"
        out.append({"manifest": manifest.name, "target": target, "entries": len(data.get("entries") or {}),
                    "installedAt": int(manifest.stat().st_mtime * 1000),
                    "exists": target == "global" or bool(target and Path(str(target)).exists())})
    return out


def switch_support(root: Path) -> Dict[str, Any]:
    source = root / "rule-sets" / "agent-core" / ".claude" / "hooks" / "user_override.py"
    installed = installed_hooks_dir() / "user_override.py"

    def patched(path: Path) -> Optional[bool]:
        try:
            return SWITCH_MARK_BEGIN in path.read_text(encoding="utf-8")
        except OSError:
            return None

    return {"sourcePatched": patched(source), "installedPatched": patched(installed),
            "sourceFile": rel_of(root, source), "installedFile": str(installed)}


def load_switches() -> Dict[str, Any]:
    data = read_json(switch_file(), {}) or {}
    off = [r for r in data.get("off") or [] if isinstance(r, str)]
    projects = {k: [r for r in v if isinstance(r, str)] for k, v in (data.get("projects") or {}).items()
                if isinstance(k, str) and isinstance(v, list)}
    return {"version": 1, "off": sorted(set(off)), "projects": projects, "updatedAt": data.get("updatedAt")}


def parse_rules(root: Path) -> List[Dict[str, Any]]:
    reference = root / "rule-sets" / "agent-core" / ".claude" / "hooks" / "contract_reference.md"
    try:
        text = reference.read_text(encoding="utf-8")
    except OSError:
        return []
    hard: set = set()
    try:
        source = (reference.parent / "user_override.py").read_text(encoding="utf-8")
        match = re.search(r"^HARD = \{([^}]*)\}", source, re.M)
        if match:
            hard = set(re.findall(r'"(R-[A-Z-]+)"', match.group(1)))
    except OSError:
        pass
    block = text.split("<!-- enforcement-matrix:start -->", 1)[-1].split("<!-- enforcement-matrix:end -->", 1)[0]
    rules = []
    header: List[str] = []
    for line in block.splitlines():
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if cells and cells[0] == "ID":
            header = cells
            continue
        if not cells or not cells[0].startswith("R-"):
            continue
        row = dict(zip(header, cells)) if header else {}
        enforced = row.get("Enforced by", "")
        guards = re.findall(r"`([a-z_]+)`", enforced)
        switchable = [g for g in guards if g in SWITCHABLE_GUARDS]
        native = "settings deny" in enforced or "native deny" in row.get("Claude", "")
        rules.append({
            "id": cells[0], "summary": row.get("Rule", ""), "enforcedBy": guards,
            "hard": cells[0] in hard or row.get("Override", "") == "never",
            "override": row.get("Override", ""),
            "agents": {k: row.get(k, "") for k in header[3:-1]} if header else {},
            "switchable": "full" if switchable and len(switchable) == len(guards) and not native
            else "partial" if switchable else "none",
            "notSwitchableBy": [g for g in guards if g not in SWITCHABLE_GUARDS] + (["native settings deny"]
                                                                                     if native else []),
        })
    return rules


# ---------------------------------------------------------------------------
# operations
# ---------------------------------------------------------------------------

def op_status(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    branch_line, files = "", []
    done = git(root, "status", "--porcelain=v1", "--branch", "--untracked-files=all")
    for line in done["output"].splitlines():
        if line.startswith("## "):
            branch_line = line[3:]
        elif len(line) > 3:
            path = line[3:]
            if " -> " in path:
                path = path.split(" -> ", 1)[1]
            files.append({"path": path.strip('"'), "status": line[:2]})
    ahead = re.search(r"ahead (\d+)", branch_line)
    behind = re.search(r"behind (\d+)", branch_line)
    head = git(root, "log", "-1", "--format=%h%x1f%s%x1f%an%x1f%cI")["output"].strip().split("\x1f")
    link = None
    try:
        link = str(source_link().resolve()) if source_link().exists() else None
    except OSError:
        pass
    common = git(root, "rev-parse", "--git-common-dir")["output"].strip()
    return {
        "helperVersion": HELPER_VERSION, "root": str(root), "python": platform.python_version(),
        "platform": platform.system(), "user": os.environ.get("USER", ""), "home": str(home()),
        "git": {"branch": branch_line.split("...")[0].split(" ")[0], "upstream": branch_line, "files": files,
                "ahead": int(ahead.group(1)) if ahead else 0, "behind": int(behind.group(1)) if behind else 0,
                "head": {"hash": head[0], "subject": head[1], "author": head[2], "date": head[3]}
                if len(head) == 4 else None,
                "isLinkedWorktree": (root / ".git").is_file(), "commonDir": common},
        "sourceLink": link, "isActiveSource": link == str(root),
        "installed": {"global": (state_base() / "install" / "global.json").is_file(),
                      "hooksDir": installed_hooks_dir().is_dir(),
                      "repoManifests": sum(1 for m in list_manifests() if m["target"] != "global")},
        "switchSupport": switch_support(root), "switchFile": str(switch_file()),
        "service": service_state(ctx.mailbox),
    }


def op_overview(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    config = load_rule_sets(root)
    catalog = load_catalog(root)
    sets_dir = root / "rule-sets"
    declared = [s for s in config.get("sets") or [] if isinstance(s, dict) and s.get("name")]
    names = {s["name"] for s in declared}
    assignments = [a for a in config.get("assignments") or [] if isinstance(a, dict)]
    sets_out = []
    all_skills: List[Dict[str, Any]] = []
    for item in declared:
        name = item["name"]
        folder = sets_dir / name
        skills = []
        if (folder / "skills").is_dir():
            for skill_dir in sorted(p for p in (folder / "skills").iterdir() if p.is_dir() and p.name not in SKIP_NAMES):
                skills.append(skill_record(root, skill_dir, name, catalog))
        files = [f for f in walk_files(folder, root) if f["kind"] != "skill"]
        all_skills.extend(skills)
        sets_out.append({
            **item, "folder": rel_of(root, folder), "exists": folder.is_dir(), "files": files, "skills": skills,
            "assignedTo": [a.get("path") for a in assignments if name in (a.get("sets") or [])],
            "extendedBy": [s["name"] for s in declared if s.get("extends") == name],
        })
    orphans = sorted(p.name for p in sets_dir.iterdir() if p.is_dir() and p.name not in names
                     and p.name not in SKIP_NAMES and not p.name.startswith(".")) if sets_dir.is_dir() else []
    assignment_out = []
    for a in assignments:
        path = str(a.get("path") or "")
        assignment_out.append({**a, "exists": bool(path) and Path(path).exists(), **install_state(path)})
    counts: Dict[str, int] = {}
    for skill in all_skills:
        counts[skill["name"]] = counts.get(skill["name"], 0) + 1
    catalog_names = set((catalog.get("skills") or {}).keys())
    problems = [f"{n}: shipped by {c} rule sets" for n, c in counts.items() if c > 1]
    problems += [f"{s['name']}: not in skill-catalog.json" for s in all_skills if s["name"] not in catalog_names]
    problems += [f"{n}: in skill-catalog.json but no skill folder" for n in sorted(catalog_names - set(counts))]
    top_docs = [{"path": p.name, "size": p.stat().st_size, "kind": "doc"} for p in sorted(root.glob("*.md"))]
    config_text = (sets_dir / "rule-sets.json").read_text(encoding="utf-8")
    catalog_path = sets_dir / "skill-catalog.json"
    catalog_text = catalog_path.read_text(encoding="utf-8") if catalog_path.is_file() else ""
    return {
        "config": config, "configSha": sha256_text(config_text), "catalog": catalog,
        "catalogSha": sha256_text(catalog_text), "sets": sets_out, "orphanFolders": orphans,
        "assignments": assignment_out, "manifests": list_manifests(), "topDocs": top_docs,
        "skillProblems": problems + [f"{s['name']}: {p}" for s in all_skills for p in s["problems"]],
        "hooks": hooks_overview(root),
    }


def hooks_overview(root: Path) -> Dict[str, Any]:
    hooks_dir = root / "rule-sets" / "agent-core" / ".claude" / "hooks"
    settings = read_json(root / "rule-sets" / "agent-core" / ".claude" / "settings.json", {}) or {}
    wiring = []
    for event, groups in (settings.get("hooks") or {}).items():
        for group in groups if isinstance(groups, list) else []:
            for hook in group.get("hooks") or []:
                command = str(hook.get("command", ""))
                script = re.search(r"([A-Za-z0-9_]+\.py)", command)
                wiring.append({"harness": "claude", "event": event, "matcher": group.get("matcher", ""),
                               "script": script.group(1) if script else command, "timeout": hook.get("timeout")})
    manifest = read_json(root / "rule-sets" / "global" / "hooks.manifest.json", {}) or {}
    for harness, events in manifest.items():
        for event, specs in (events or {}).items():
            for spec in specs or []:
                wiring.append({"harness": harness, "event": event, "matcher": spec.get("matcher", ""),
                               "script": spec.get("script", ""), "args": spec.get("args", ""),
                               "timeout": spec.get("timeout")})
    scripts = []
    for path in sorted(hooks_dir.glob("*")) if hooks_dir.is_dir() else []:
        if path.is_file() and path.suffix in (".py", ".md", ".json", ".sh"):
            doc = ""
            if path.suffix == ".py":
                match = re.search(r'^"""(.+?)(?:\n|""")', path.read_text(encoding="utf-8", errors="replace"), re.M)
                doc = match.group(1).strip() if match else ""
            scripts.append({"name": path.name, "path": rel_of(root, path), "size": path.stat().st_size, "doc": doc})
    return {"scripts": scripts, "wiring": wiring}


def op_rules(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    return {"rules": parse_rules(root), "switches": load_switches(), "support": switch_support(root),
            "switchFile": str(switch_file())}


def op_snapshot(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    """Everything the app's page shows, in one round trip (a terminal-launched request costs about a second)."""
    return {"status": op_status(root, params, ctx), "overview": op_overview(root, params, ctx),
            "rules": op_rules(root, params, ctx)}


def op_set_switch(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    rule = params.get("rule")
    known = {r["id"] for r in parse_rules(root)}
    if not isinstance(rule, str) or rule not in known:
        raise HelperError("invalid_rule", f"unknown rule {rule!r}")
    enabled = params.get("enabled")
    if not isinstance(enabled, bool):
        raise HelperError("invalid_request", "enabled must be true or false")
    project = params.get("project")
    data = load_switches()
    if project is None:
        bucket = set(data["off"])
    else:
        if not isinstance(project, str) or not project.startswith("/"):
            raise HelperError("invalid_request", "project must be an absolute repo path")
        bucket = set(data["projects"].get(project, []))
    if enabled:
        bucket.discard(rule)
    else:
        bucket.add(rule)
    if project is None:
        data["off"] = sorted(bucket)
    elif bucket:
        data["projects"][project] = sorted(bucket)
    else:
        data["projects"].pop(project, None)
    data["updatedAt"] = now_iso()
    atomic_write(switch_file(), json.dumps(data, indent=2) + "\n")
    return {"switches": data}


def op_enable_switch_support(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    source = root / "rule-sets" / "agent-core" / ".claude" / "hooks" / "user_override.py"
    text = source.read_text(encoding="utf-8")
    if SWITCH_MARK_BEGIN in text:
        return {"changed": False, "file": rel_of(root, source)}
    match = ALLOWED_ANCHOR.search(text)
    if not match:
        raise HelperError("unsupported_hooks", "user_override.allowed() has an unexpected shape; add the switch "
                                               "check by hand (see host-helper/README.md)")
    patched = text[:match.start()] + SWITCH_FUNCTION + match.group(1) + SWITCH_CALL + text[match.end():]
    atomic_write(source, patched)
    return {"changed": True, "file": rel_of(root, source)}


def save_json_file(root: Path, rel: str, value: Any, expected_sha: Any) -> str:
    path = root / rel
    current = path.read_text(encoding="utf-8") if path.is_file() else ""
    if isinstance(expected_sha, str) and expected_sha and sha256_text(current) != expected_sha:
        raise HelperError("conflict", f"{rel} changed on the host since it was loaded; reload and retry")
    text = dump_preserving(current, value) if current else format_json(value)
    if not text.endswith("\n"):
        text += "\n"
    if text != current:
        atomic_write(path, text)
    return sha256_text(text)


def validate_config(config: Any, root: Path) -> List[str]:
    errors: List[str] = []
    if not isinstance(config, dict):
        return ["the configuration must be an object"]
    sets = config.get("sets")
    if not isinstance(sets, list):
        return ["`sets` must be a list"]
    names: List[str] = []
    for item in sets:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            errors.append("every rule set needs a name")
            continue
        if not NAME_RE.match(item["name"]):
            errors.append(f"{item['name']}: names are lowercase, digits and dashes")
        names.append(item["name"])
    for dup in sorted({n for n in names if names.count(n) > 1}):
        errors.append(f"{dup}: declared twice")
    for item in sets:
        if isinstance(item, dict) and item.get("extends") and item["extends"] not in names:
            errors.append(f"{item.get('name')}: extends unknown set {item['extends']}")
    seen_paths: List[str] = []
    for a in config.get("assignments") or []:
        if not isinstance(a, dict):
            errors.append("assignments must be objects")
            continue
        path = a.get("path")
        if not isinstance(path, str) or not path.startswith("/"):
            errors.append(f"assignment {a.get('project')}: path must be absolute")
        elif path in seen_paths:
            errors.append(f"{path}: assigned twice")
        else:
            seen_paths.append(path)
        for s in a.get("sets") or []:
            if s not in names:
                errors.append(f"{path}: unknown rule set {s}")
        if not a.get("sets"):
            errors.append(f"{path}: needs at least one rule set")
    for key in ("retire", "localHosts", "ignoredPaths"):
        if key in config and not (isinstance(config[key], list) and all(isinstance(x, str) for x in config[key])):
            errors.append(f"`{key}` must be a list of strings")
    return errors


def op_save_config(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    config = params.get("config")
    errors = validate_config(config, root)
    if errors:
        raise HelperError("invalid_config", "; ".join(errors[:12]))
    sha = save_json_file(root, "rule-sets/rule-sets.json", config, params.get("expectedSha"))
    for item in config["sets"]:
        (root / "rule-sets" / item["name"]).mkdir(parents=True, exist_ok=True)
    return {"configSha": sha}


def op_save_catalog(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    catalog = params.get("catalog")
    if not isinstance(catalog, dict) or not isinstance(catalog.get("skills"), dict):
        raise HelperError("invalid_catalog", "the catalog needs a `skills` object")
    for name, entry in catalog["skills"].items():
        if not isinstance(entry, dict) or entry.get("defaultMode") not in SKILL_MODES:
            raise HelperError("invalid_catalog", f"{name}: defaultMode must be one of {', '.join(SKILL_MODES)}")
    sha = save_json_file(root, "rule-sets/skill-catalog.json", catalog, params.get("expectedSha"))
    return {"catalogSha": sha}


def op_create_rule_set(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    name = params.get("name")
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise HelperError("invalid_name", "rule set names are lowercase, digits and dashes")
    config = load_rule_sets(root)
    if any(s.get("name") == name for s in config.get("sets") or []):
        raise HelperError("exists", f"rule set {name} already exists")
    entry: Dict[str, Any] = {"name": name, "description": str(params.get("description") or "").strip()}
    if params.get("extends"):
        entry["extends"] = str(params["extends"])
    if params.get("global") is True:
        entry["global"] = True
    config.setdefault("sets", []).append(entry)
    errors = validate_config(config, root)
    if errors:
        raise HelperError("invalid_config", "; ".join(errors))
    folder = root / "rule-sets" / name
    rules = folder / ".ai" / "rules"
    rules.mkdir(parents=True, exist_ok=True)
    doc = rules / f"{name.upper()}-RULES.md"
    if not doc.exists():
        atomic_write(doc, f"# {name} rules\n\n{entry['description'] or 'Rules for repos assigned the ' + name + ' set.'}"
                          "\n\n- \n")
    sha = save_json_file(root, "rule-sets/rule-sets.json", config, None)
    return {"created": rel_of(root, folder), "doc": rel_of(root, doc), "configSha": sha}


def op_delete_rule_set(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    name = params.get("name")
    config = load_rule_sets(root)
    if name in ("agent-core", "global"):
        raise HelperError("protected", f"{name} is required by the installer and cannot be deleted")
    if not any(s.get("name") == name for s in config.get("sets") or []):
        raise HelperError("not_found", f"no rule set {name}")
    users = [a.get("path") for a in config.get("assignments") or [] if name in (a.get("sets") or [])]
    if users:
        raise HelperError("in_use", f"{name} is assigned to {', '.join(map(str, users))}; unassign it first")
    children = [s["name"] for s in config.get("sets") or [] if s.get("extends") == name]
    if children:
        raise HelperError("in_use", f"{', '.join(children)} extend {name}")
    config["sets"] = [s for s in config["sets"] if s.get("name") != name]
    folder = root / "rule-sets" / str(name)
    if folder.is_dir():
        shutil.rmtree(folder)
    catalog = load_catalog(root)
    dropped = [k for k, v in (catalog.get("skills") or {}).items() if isinstance(v, dict) and v.get("origin") == name]
    if dropped:
        for key in dropped:
            catalog["skills"].pop(key, None)
        save_json_file(root, "rule-sets/skill-catalog.json", catalog, None)
    return {"deleted": name, "configSha": save_json_file(root, "rule-sets/rule-sets.json", config, None),
            "droppedSkills": dropped}


def op_create_doc(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    set_name, name = params.get("set"), params.get("name")
    location = params.get("location", "rules")
    config = load_rule_sets(root)
    if not any(s.get("name") == set_name for s in config.get("sets") or []):
        raise HelperError("not_found", f"no rule set {set_name}")
    if not isinstance(name, str) or not DOC_RE.match(name):
        raise HelperError("invalid_name", "document names look like NAME.md (letters, digits, . _ -)")
    folder = root / "rule-sets" / str(set_name) / (".ai/rules" if location == "rules" else "")
    path = folder / name
    if path.exists():
        raise HelperError("exists", f"{rel_of(root, path)} already exists")
    title = name[:-3].replace("-", " ").replace("_", " ")
    atomic_write(path, str(params.get("content") or f"# {title}\n\n"))
    return {"path": rel_of(root, path)}


def find_skill(root: Path, name: str) -> List[Path]:
    return sorted(p for p in (root / "rule-sets").glob(f"*/skills/{name}") if p.is_dir())


def op_create_skill(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    set_name, name = params.get("set"), params.get("name")
    description = str(params.get("description") or "").strip()
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise HelperError("invalid_name", "skill names are lowercase, digits and dashes")
    config = load_rule_sets(root)
    if not any(s.get("name") == set_name for s in config.get("sets") or []):
        raise HelperError("not_found", f"no rule set {set_name}")
    if find_skill(root, name):
        raise HelperError("exists", f"a skill named {name} already exists")
    problems = skill_problems(name, description)
    if problems:
        raise HelperError("invalid_skill", "; ".join(problems))
    mode = params.get("defaultMode") or "name-only"
    if mode not in SKILL_MODES:
        raise HelperError("invalid_skill", f"defaultMode must be one of {', '.join(SKILL_MODES)}")
    folder = root / "rule-sets" / str(set_name) / "skills" / name
    body = str(params.get("body") or f"# {name.replace('-', ' ').title()}\n\n## When to use\n\n- \n\n## Steps\n\n1. \n")
    quoted = description.replace('"', '\\"')
    atomic_write(folder / "SKILL.md", f'---\nname: {name}\ndescription: "{quoted}"\n---\n\n{body}')
    catalog = load_catalog(root)
    catalog.setdefault("skills", {})[name] = {"origin": set_name, "defaultMode": mode}
    catalog["skills"] = dict(sorted(catalog["skills"].items()))
    save_json_file(root, "rule-sets/skill-catalog.json", catalog, None)
    return {"path": rel_of(root, folder), "skillFile": rel_of(root, folder / "SKILL.md")}


def op_move_skill(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    name, target, copy = params.get("name"), params.get("to"), params.get("copy") is True
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise HelperError("invalid_name", "unknown skill")
    found = find_skill(root, name)
    source = root / "rule-sets" / str(params.get("from")) / "skills" / name
    if source not in found:
        raise HelperError("not_found", f"{name} is not in rule set {params.get('from')}")
    config = load_rule_sets(root)
    if not any(s.get("name") == target for s in config.get("sets") or []):
        raise HelperError("not_found", f"no rule set {target}")
    if copy:
        raise HelperError("invalid_request", "skill names must be unique across rule sets; move it instead")
    dest = root / "rule-sets" / str(target) / "skills" / name
    if dest.exists():
        raise HelperError("exists", f"{rel_of(root, dest)} already exists")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(dest))
    catalog = load_catalog(root)
    if name in (catalog.get("skills") or {}):
        catalog["skills"][name]["origin"] = target
        save_json_file(root, "rule-sets/skill-catalog.json", catalog, None)
    return {"path": rel_of(root, dest)}


def op_delete_skill(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    name = params.get("name")
    source = root / "rule-sets" / str(params.get("set")) / "skills" / str(name)
    if not isinstance(name, str) or not NAME_RE.match(name) or source not in find_skill(root, name):
        raise HelperError("not_found", f"{name} is not in rule set {params.get('set')}")
    shutil.rmtree(source)
    catalog = load_catalog(root)
    if name in (catalog.get("skills") or {}):
        catalog["skills"].pop(name)
        catalog["globalCore"] = [s for s in catalog.get("globalCore") or [] if s != name]
        for group in (catalog.get("groups") or {}).values():
            if isinstance(group, dict) and isinstance(group.get("skills"), list):
                group["skills"] = [s for s in group["skills"] if s != name]
        save_json_file(root, "rule-sets/skill-catalog.json", catalog, None)
    return {"deleted": rel_of(root, source)}


def op_file_read(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    path = safe_rel(root, params.get("path"), allow_missing=False)
    if path.stat().st_size > MAX_READ_BYTES:
        raise HelperError("too_large", "file is larger than 2 MB")
    text = path.read_text(encoding="utf-8", errors="replace")
    return {"path": rel_of(root, path), "content": text, "sha": sha256_text(text)}


def op_file_write(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    path = safe_rel(root, params.get("path"))
    content = params.get("content")
    if not isinstance(content, str):
        raise HelperError("invalid_request", "content must be text")
    expected = params.get("expectedSha")
    if isinstance(expected, str) and expected and path.is_file():
        if sha256_text(path.read_text(encoding="utf-8", errors="replace")) != expected:
            raise HelperError("conflict", f"{rel_of(root, path)} changed on the host; reload and retry")
    atomic_write(path, content)
    return {"path": rel_of(root, path), "sha": sha256_text(content)}


def op_file_delete(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    path = safe_rel(root, params.get("path"), allow_missing=False)
    if path.is_dir():
        raise HelperError("invalid_request", "delete folders through the skill or rule set actions")
    path.unlink()
    return {"deleted": rel_of(root, path)}


def op_file_rename(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    source = safe_rel(root, params.get("from"), allow_missing=False)
    dest = safe_rel(root, params.get("to"))
    if dest.exists():
        raise HelperError("exists", f"{params.get('to')} already exists")
    dest.parent.mkdir(parents=True, exist_ok=True)
    os.replace(source, dest)
    return {"path": rel_of(root, dest)}


def op_validate(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    overview = op_overview(root, {}, ctx)
    config_errors = validate_config(overview["config"], root)
    missing = [s["name"] for s in overview["sets"] if not s["exists"]]
    problems = ([f"rule-sets.json: {e}" for e in config_errors] + [f"{m}: folder missing" for m in missing]
                + [f"{o}: folder not declared in rule-sets.json" for o in overview["orphanFolders"]]
                + overview["skillProblems"])
    for name in ("rule-sets.json", "skill-catalog.json", "skill-upstream-lock.json"):
        path = root / "rule-sets" / name
        if path.is_file() and read_json(path) is None:
            problems.append(f"{name}: invalid JSON")
    return {"problems": problems, "ok": not problems}


SETUP_ACTIONS = ("check", "install", "uninstall", "repair", "verify")
CLIENTS = ("claude", "codex", "agy", "gemini")


def setup_argv(root: Path, params: Dict[str, Any]) -> List[str]:
    action = params.get("action")
    if action not in SETUP_ACTIONS:
        raise HelperError("invalid_request", f"action must be one of {', '.join(SETUP_ACTIONS)}")
    argv = ["bash", str(root / "setup.sh"), str(action)]
    if action == "repair":
        return argv
    if action == "verify":
        if params.get("strict"):
            argv.append("--strict")
        if params.get("tests"):
            argv.append("--tests")
        return argv
    scope = params.get("scope")
    if scope == "global":
        argv.append("--global")
        clients = params.get("clients")
        if clients:
            if not isinstance(clients, list) or any(c not in CLIENTS for c in clients):
                raise HelperError("invalid_request", f"clients are {', '.join(CLIENTS)}")
            argv += ["--clients", ",".join(clients)]
    elif scope == "repo":
        repo = params.get("repo")
        if not isinstance(repo, str) or not repo.startswith("/") or not Path(repo).is_dir():
            raise HelperError("invalid_request", "repo must be an existing absolute folder")
        argv += ["--repo", repo]
        sets = params.get("sets")
        if sets:
            known = {s.get("name") for s in load_rule_sets(root).get("sets") or []}
            if not isinstance(sets, list) or any(s not in known for s in sets):
                raise HelperError("invalid_request", "unknown rule set")
            argv += ["--sets", ",".join(sets)]
    elif scope == "installed-repos" and action != "uninstall":
        argv.append("--installed-repos")
    else:
        raise HelperError("invalid_request", "scope must be global, repo or installed-repos")
    return argv


def op_setup(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    argv = setup_argv(root, params)
    return run(argv, root, timeout=RUN_TIMEOUT, log=ctx.log)


def op_tests(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    suites = sorted(p.name for p in (root / "scripts").glob("test_*.py"))
    suite = params.get("suite")
    if suite is None:
        return {"suites": suites}
    if not isinstance(suite, str) or not TEST_SUITE_RE.match(suite) or suite not in suites:
        raise HelperError("invalid_request", "unknown test suite")
    return run([sys.executable, "-B", str(root / "scripts" / suite)], root, timeout=RUN_TIMEOUT, log=ctx.log)


def op_git_diff(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    path = params.get("path")
    args = ["diff", "HEAD", "--no-color", "--no-ext-diff"]
    if path is not None:
        safe_rel(root, path)
        args += ["--", str(path)]
    diff = git(root, *args)["output"]
    untracked = git(root, "ls-files", "--others", "--exclude-standard", *(["--", str(path)] if path else []))
    for rel in untracked["output"].splitlines()[:50]:
        file = root / rel
        try:
            if file.stat().st_size > 200_000:
                diff += f"\nnew file {rel} (large, not shown)\n"
                continue
            lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        diff += f"diff --git a/{rel} b/{rel}\nnew file\n--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{len(lines)} @@\n"
        diff += "".join(f"+{line}\n" for line in lines)
    return {"diff": diff[:1_500_000]}


def op_git_commit(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    message = params.get("message")
    if not isinstance(message, str) or not message.strip():
        raise HelperError("invalid_request", "a commit message is required")
    paths = params.get("paths")
    if paths:
        if not isinstance(paths, list):
            raise HelperError("invalid_request", "paths must be a list")
        for p in paths:
            safe_rel(root, p)
        git_ok(root, "add", "-A", "--", *paths)
    else:
        git_ok(root, "add", "-A")
    done = run(["git", "-C", str(root), "commit", "-m", message.strip()], root, timeout=120)
    if done["code"] != 0:
        raise HelperError("commit_failed", done["output"].strip()[-1500:])
    head = git_ok(root, "log", "-1", "--format=%h %s").strip()
    return {"commit": head, "output": done["output"]}


def op_git_discard(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    paths = params.get("paths")
    if not isinstance(paths, list) or not paths:
        raise HelperError("invalid_request", "name the paths to discard")
    tracked, untracked = [], []
    for p in paths:
        safe_rel(root, p)
        known = git(root, "ls-files", "--error-unmatch", "--", p)
        (tracked if known["code"] == 0 else untracked).append(p)
    if tracked:
        git_ok(root, "restore", "--staged", "--worktree", "--source=HEAD", "--", *tracked)
    for p in untracked:
        target = safe_rel(root, p)
        if target.is_file():
            target.unlink()
    return {"discarded": paths}


def op_git_log(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    limit = params.get("limit") if isinstance(params.get("limit"), int) else 30
    out = git_ok(root, "log", f"-{max(1, min(limit, 200))}", "--format=%h%x1f%s%x1f%an%x1f%cI")
    commits = []
    for line in out.splitlines():
        parts = line.split("\x1f")
        if len(parts) == 4:
            commits.append({"hash": parts[0], "subject": parts[1], "author": parts[2], "date": parts[3]})
    return {"commits": commits}


def op_git_pull(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    return run(["git", "-C", str(root), "pull", "--ff-only"], root, timeout=180, log=ctx.log)


def op_blocks(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    limit = params.get("limit") if isinstance(params.get("limit"), int) else 200
    rows: List[Dict[str, Any]] = []
    base = state_base()
    for log in base.glob("*/blocks.jsonl") if base.is_dir() else []:
        workspace = re.sub(r"-[0-9a-f]{8}$", "", log.parent.name)
        try:
            lines = log.read_text(encoding="utf-8", errors="replace").splitlines()[-limit:]
        except OSError:
            continue
        for line in lines:
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if isinstance(entry, dict) and entry.get("rule"):
                rows.append({"at": entry.get("at"), "rule": entry.get("rule"), "harness": entry.get("harness"),
                             "workspace": workspace})
    rows.sort(key=lambda r: str(r.get("at") or ""), reverse=True)
    counts: Dict[str, int] = {}
    for row in rows:
        counts[row["rule"]] = counts.get(row["rule"], 0) + 1
    return {"blocks": rows[:limit], "byRule": counts}


def op_set_source(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    """Point ~/.local/share/ai-setup/source at this checkout (what setup.sh records as the installed source)."""
    link = source_link()
    link.parent.mkdir(parents=True, exist_ok=True)
    tmp = link.with_name(".source.tmp")
    if tmp.is_symlink() or tmp.exists():
        tmp.unlink()
    os.symlink(str(root), str(tmp))
    os.replace(tmp, link)
    return {"source": str(root)}


def op_service(root: Path, params: Dict[str, Any], ctx: "Context") -> Dict[str, Any]:
    action = params.get("action")
    if action == "install":
        return service_install(ctx.mailbox)
    if action == "uninstall":
        return service_uninstall()
    return service_state(ctx.mailbox)


OPS: Dict[str, Callable[[Path, Dict[str, Any], "Context"], Dict[str, Any]]] = {
    "status": op_status, "overview": op_overview, "validate": op_validate, "snapshot": op_snapshot,
    "rules.list": op_rules, "rules.setSwitch": op_set_switch, "rules.enableSupport": op_enable_switch_support,
    "config.save": op_save_config, "catalog.save": op_save_catalog,
    "ruleSet.create": op_create_rule_set, "ruleSet.delete": op_delete_rule_set, "doc.create": op_create_doc,
    "skill.create": op_create_skill, "skill.move": op_move_skill, "skill.delete": op_delete_skill,
    "file.read": op_file_read, "file.write": op_file_write, "file.delete": op_file_delete,
    "file.rename": op_file_rename,
    "setup.run": op_setup, "tests.run": op_tests,
    "git.diff": op_git_diff, "git.commit": op_git_commit, "git.discard": op_git_discard, "git.log": op_git_log,
    "git.pull": op_git_pull, "blocks.recent": op_blocks, "source.activate": op_set_source, "service": op_service,
}
READ_ONLY = {"status", "overview", "validate", "snapshot", "rules.list", "file.read", "git.diff", "git.log", "blocks.recent"}
MUTATION_LOCK = threading.Lock()


class Context:
    def __init__(self, mailbox: Optional[Path], log: Optional[Path]) -> None:
        self.mailbox = mailbox
        self.log = log


def execute(request: Dict[str, Any], mailbox: Optional[Path] = None, log: Optional[Path] = None) -> Dict[str, Any]:
    started = now_iso()
    rid = request.get("id")
    try:
        op = request.get("op")
        if op == "version":
            return {"id": rid, "ok": True, "result": {"helperVersion": HELPER_VERSION}, "helperVersion": HELPER_VERSION}
        if op not in OPS:
            raise HelperError("unknown_op", f"unknown operation {op!r}")
        params = request.get("params") or {}
        if not isinstance(params, dict):
            raise HelperError("invalid_request", "params must be an object")
        root = validate_root(request.get("root"))
        ensure_mailbox_excluded(root)
        ctx = Context(mailbox, log)
        if op in READ_ONLY:
            result = OPS[op](root, params, ctx)
        else:
            with MUTATION_LOCK:
                result = OPS[op](root, params, ctx)
        return {"id": rid, "ok": True, "result": result, "startedAt": started, "finishedAt": now_iso(),
                "helperVersion": HELPER_VERSION}
    except HelperError as exc:
        return {"id": rid, "ok": False, "error": {"code": exc.code, "message": exc.message}, "startedAt": started,
                "finishedAt": now_iso(), "helperVersion": HELPER_VERSION}
    except Exception as exc:  # the app shows the message; the helper keeps serving
        return {"id": rid, "ok": False, "error": {"code": "internal", "message": f"{type(exc).__name__}: {exc}"},
                "startedAt": started, "finishedAt": now_iso(), "helperVersion": HELPER_VERSION}


# ---------------------------------------------------------------------------
# mailbox transport
# ---------------------------------------------------------------------------

def claim(mailbox: Path, rid: str) -> Optional[Dict[str, Any]]:
    if not REQUEST_ID_RE.match(rid):
        return None
    inbox = mailbox / "inbox" / f"{rid}.json"
    claimed = mailbox / "inbox" / f"{rid}.claimed-{os.getpid()}"
    try:
        os.replace(inbox, claimed)
    except OSError:
        return None
    try:
        data = json.loads(claimed.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {"id": rid, "op": "invalid"}
    finally:
        claimed.unlink(missing_ok=True)
    return data if isinstance(data, dict) else {"id": rid, "op": "invalid"}


def process(mailbox: Path, rid: str) -> bool:
    request = claim(mailbox, rid)
    if request is None:
        return False
    request["id"] = rid
    log = mailbox / "outbox" / f"{rid}.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    response = execute(request, mailbox, log)
    atomic_write(mailbox / "outbox" / f"{rid}.json", json.dumps(response))
    return True


def sweep(mailbox: Path) -> None:
    limit = time.time() - OUTBOX_TTL
    for folder in (mailbox / "outbox", mailbox / "inbox"):
        for path in folder.glob("*") if folder.is_dir() else []:
            try:
                if path.stat().st_mtime < limit:
                    path.unlink()
            except OSError:
                pass


def serve(mailbox: Path) -> int:
    (mailbox / "inbox").mkdir(parents=True, exist_ok=True)
    (mailbox / "outbox").mkdir(parents=True, exist_ok=True)
    pool = ThreadPoolExecutor(max_workers=4)
    beat = 0.0
    swept = 0.0
    while True:
        now = time.time()
        if now - beat > 2:
            atomic_write(mailbox / "daemon.json", json.dumps({"pid": os.getpid(), "version": HELPER_VERSION,
                                                              "at": int(now * 1000), "python": sys.executable}))
            beat = now
        if now - swept > 300:
            sweep(mailbox)
            swept = now
        for path in sorted((mailbox / "inbox").glob("*.json")):
            pool.submit(process, mailbox, path.stem)
        time.sleep(0.2)


def service_paths() -> Dict[str, Path]:
    return {"launchd": home() / "Library" / "LaunchAgents" / f"{SERVICE_LABEL}.plist",
            "systemd": home() / ".config" / "systemd" / "user" / "orca-aisetup-helper.service"}


def service_state(mailbox: Optional[Path]) -> Dict[str, Any]:
    beat = read_json(mailbox / "daemon.json", {}) if mailbox else {}
    alive = isinstance(beat, dict) and isinstance(beat.get("at"), int) and time.time() * 1000 - beat["at"] < 10_000
    paths = service_paths()
    return {"installed": paths["launchd"].is_file() or paths["systemd"].is_file(), "running": bool(alive),
            "version": beat.get("version") if isinstance(beat, dict) else None,
            "kind": "launchd" if platform.system() == "Darwin" else "systemd"}


def service_install(mailbox: Optional[Path]) -> Dict[str, Any]:
    if mailbox is None:
        raise HelperError("invalid_request", "the service needs the mailbox folder")
    script = mailbox / "bin" / "aisetup_helper.py"
    if not script.is_file():
        raise HelperError("not_found", f"{script} is missing; let the app deploy the helper first")
    argv = [sys.executable, "-B", str(script), "serve", "--mailbox", str(mailbox)]
    paths = service_paths()
    if platform.system() == "Darwin":
        args = "".join(f"<string>{a.replace('&', '&amp;').replace('<', '&lt;')}</string>" for a in argv)
        log = mailbox / "service.log"
        plist = ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
                 '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>'
                 f"<key>Label</key><string>{SERVICE_LABEL}</string>"
                 f"<key>ProgramArguments</key><array>{args}</array>"
                 "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>"
                 f"<key>StandardOutPath</key><string>{log}</string><key>StandardErrorPath</key><string>{log}</string>"
                 "</dict></plist>\n")
        atomic_write(paths["launchd"], plist)
        domain = f"gui/{os.getuid()}"
        run(["launchctl", "bootout", domain, str(paths["launchd"])], home(), timeout=30)
        done = run(["launchctl", "bootstrap", domain, str(paths["launchd"])], home(), timeout=30)
        if done["code"] != 0:
            raise HelperError("service_failed", done["output"].strip()[-600:])
        return {"installed": True, "kind": "launchd", "file": str(paths["launchd"])}
    unit = ("[Unit]\nDescription=Orca app ai-setup helper\n\n[Service]\n"
            f"ExecStart={' '.join(json.dumps(a) for a in argv)}\nRestart=always\n\n[Install]\nWantedBy=default.target\n")
    atomic_write(paths["systemd"], unit)
    for args in (["daemon-reload"], ["enable", "--now", "orca-aisetup-helper.service"]):
        done = run(["systemctl", "--user", *args], home(), timeout=30)
        if done["code"] != 0:
            raise HelperError("service_failed", done["output"].strip()[-600:])
    return {"installed": True, "kind": "systemd", "file": str(paths["systemd"])}


def service_uninstall() -> Dict[str, Any]:
    paths = service_paths()
    if paths["launchd"].is_file():
        run(["launchctl", "bootout", f"gui/{os.getuid()}", str(paths["launchd"])], home(), timeout=30)
        paths["launchd"].unlink()
    if paths["systemd"].is_file():
        run(["systemctl", "--user", "disable", "--now", "orca-aisetup-helper.service"], home(), timeout=30)
        paths["systemd"].unlink()
    return {"installed": False}


def main(argv: List[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    command = argv[0]
    mailbox = None
    if "--mailbox" in argv:
        mailbox = Path(argv[argv.index("--mailbox") + 1]).resolve()
    if command == "version":
        print(json.dumps({"helperVersion": HELPER_VERSION}))
        return 0
    if command == "run" and len(argv) > 1 and mailbox:
        ok = process(mailbox, argv[1])
        sweep(mailbox)
        return 0 if ok else 1
    if command == "serve" and mailbox:
        return serve(mailbox)
    if command == "call" and len(argv) > 1:
        request = json.loads(argv[1])
        if "--root" in argv:
            request["root"] = argv[argv.index("--root") + 1]
        print(json.dumps(execute(request, mailbox), indent=2))
        return 0
    if command == "service-install" and mailbox:
        print(json.dumps(service_install(mailbox)))
        return 0
    if command == "service-uninstall":
        print(json.dumps(service_uninstall()))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
