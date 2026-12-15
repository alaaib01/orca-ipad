#!/usr/bin/env python3
"""Tests for the ai-setup backend (aisetup_helper.py + aisetup_store.py) on a throwaway PostgreSQL cluster
(pg_fixture.py: initdb in a temp folder, Unix socket only) and a minimal fake ai-setup folder. No network, and the
host's own database is never touched. Run:

    python3 -B host-helper/test_aisetup_helper.py
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
import types
import unittest
from pathlib import Path
from typing import Any, Dict, List, Optional

HERE = Path(__file__).resolve().parent


def _load(name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


helper = _load("aisetup_helper")
store_mod = helper.store_mod
pg_fixture = _load("pg_fixture")

RULE_SETS = """{
  "sets": [
    { "name": "agent-core", "description": "core" },
    { "name": "global", "description": "global", "global": true },
    { "name": "frontend", "description": "FE" }
  ],
  "localHosts": ["a.test", "b.test"],
  "assignments": [
    { "workspace": "w", "project": "p", "path": "/tmp/repo-p", "sets": ["agent-core", "frontend"] }
  ]
}
"""
CATALOG = """{
  "version": 1,
  "skills": {
    "demo": {"origin": "frontend", "defaultMode": "name-only"}
  },
  "globalCore": ["demo"],
  "groups": {"ui": {"description": "UI", "skills": ["demo"]}}
}
"""
CONTRACT = """## 11. Rule index
<!-- enforcement-matrix:start -->
| ID | Rule | Enforced by | Claude | Codex | Override |
| --- | --- | --- | --- | --- | --- |
| R-GIT | read-only Git | `guard_bash`, `commit_guard`, settings deny | native deny | hook | never |
| R-LOCK | one writer | `guard_edit`, `guard_bash` | hook | hook | USER-OVERRIDE |
| R-WEB | web approvals | `guard_web` | hook | hook | never |
<!-- enforcement-matrix:end -->
"""
USER_OVERRIDE = '''import json
import os
import re
from pathlib import Path

HARD = {"R-GIT", "R-WEB"}


def allowed(payload: dict, project: Path, rule: str, subject: str) -> bool:
    """True when a typed override for rule covers subject in this session."""
    if rule in HARD:
        return False
    return False
'''
SETUP_SH = '#!/bin/bash\necho "setup from $(pwd) $*"\n'
TEST_SUITE = "import os\nprint('suite ran in', os.getcwd())\n"


def make_fake_ai_setup(root: Path) -> None:
    sets = root / "rule-sets"
    hooks = sets / "agent-core" / ".claude" / "hooks"
    hooks.mkdir(parents=True)
    (root / "setup.sh").write_text(SETUP_SH)
    os.chmod(root / "setup.sh", 0o755)
    (root / "scripts").mkdir()
    (root / "scripts" / "test_demo.py").write_text(TEST_SUITE)
    (sets / "rule-sets.json").write_text(RULE_SETS)
    (sets / "skill-catalog.json").write_text(CATALOG)
    (hooks / "contract_reference.md").write_text(CONTRACT)
    (hooks / "user_override.py").write_text(USER_OVERRIDE)
    (sets / "agent-core" / "AGENTS.md").write_text("# Contract\n")
    (sets / "global").mkdir()
    (sets / "global" / "CLAUDE.md").write_text("# Global\n")
    skill = sets / "frontend" / "skills" / "demo"
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text('---\nname: demo\ndescription: "Use when demoing: show it"\n---\n\n# Demo\n')
    (root / "__pycache__").mkdir()
    (root / "__pycache__" / "junk.pyc").write_bytes(b"\0")
    (root / "debug.log").write_text("junk\n")


def make_backend_home(base: Path) -> Path:
    bin_dir = base / "bin"
    bin_dir.mkdir(parents=True)
    for name in ("aisetup_helper.py", "aisetup_store.py"):
        shutil.copy(HERE / name, bin_dir / name)
    return base


@unittest.skipUnless(pg_fixture.available(), "PostgreSQL server binaries (initdb, pg_ctl) are not installed")
class BackendTest(unittest.TestCase):
    cluster: Any = None
    saved_env: dict = {}

    @classmethod
    def setUpClass(cls) -> None:
        cls.cluster = pg_fixture.Cluster().start()
        cls.saved_env = {k: os.environ.get(k) for k in cls.cluster.env()}
        os.environ.update(cls.cluster.env())

    @classmethod
    def tearDownClass(cls) -> None:
        for key, value in cls.saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        cls.cluster.stop()

    def setUp(self) -> None:
        self.cluster.reset()
        store_mod.migrate()
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.home = base / "home"
        self.home.mkdir()
        self.old_home = os.environ.get("HOME")
        self.old_state = os.environ.pop("XDG_STATE_HOME", None)
        os.environ["HOME"] = str(self.home)
        self.source = base / "ai-setup"
        make_fake_ai_setup(self.source)
        self.backend = make_backend_home(helper.default_backend_home())
        self.draft = self.backend / "draft"
        imported = self.ok("store.import", path=str(self.source))
        self.assertEqual(imported["release"]["id"], 1, imported)

    def tearDown(self) -> None:
        if self.old_home is not None:
            os.environ["HOME"] = self.old_home
        if self.old_state is not None:
            os.environ["XDG_STATE_HOME"] = self.old_state
        self.tmp.cleanup()

    def call(self, op: str, root: Any = None, **params: object) -> dict:
        return helper.execute({"id": "t", "op": op, "params": params, "root": str(root or self.backend)})

    def ok(self, op: str, **params: object) -> dict:
        response = self.call(op, **params)
        self.assertTrue(response["ok"], response.get("error"))
        return response["result"]

    def changed(self) -> list:
        return self.ok("status")["store"]["files"]

    # ---- the ai-setup model, now read from the materialized draft -------------------------------------------

    def test_import_skips_junk_and_keeps_modes(self) -> None:
        listing = store_mod.scan(self.draft)
        self.assertNotIn("debug.log", listing)
        self.assertFalse(any("__pycache__" in p for p in listing))
        self.assertEqual(listing["setup.sh"][1], 0o755)
        self.assertEqual(listing["rule-sets/rule-sets.json"][1], 0o644)
        self.assertEqual(self.changed(), [])

    def test_overview_reads_sets_skills_and_assignments(self) -> None:
        result = self.ok("overview")
        self.assertEqual([s["name"] for s in result["sets"]], ["agent-core", "global", "frontend"])
        frontend = result["sets"][2]
        self.assertEqual([s["name"] for s in frontend["skills"]], ["demo"])
        self.assertEqual(frontend["skills"][0]["defaultMode"], "name-only")
        self.assertEqual(frontend["assignedTo"], ["/tmp/repo-p"])
        self.assertEqual(result["skillProblems"], [])

    def test_rules_parse_hardness_and_switchability(self) -> None:
        rules = {r["id"]: r for r in self.ok("rules.list")["rules"]}
        self.assertTrue(rules["R-GIT"]["hard"])
        self.assertEqual(rules["R-GIT"]["switchable"], "partial")
        self.assertEqual(rules["R-LOCK"]["switchable"], "full")
        self.assertEqual(rules["R-WEB"]["switchable"], "none")

    def test_switch_support_patch_turns_rules_off(self) -> None:
        self.assertTrue(self.ok("rules.enableSupport")["changed"])
        self.assertFalse(self.ok("rules.enableSupport")["changed"])
        self.ok("rules.setSwitch", rule="R-GIT", enabled=False, project="/tmp/repo-p", confirmHard=True)
        self.ok("rules.setSwitch", rule="R-LOCK", enabled=False)
        namespace: dict = {}
        source = (self.draft / "rule-sets/agent-core/.claude/hooks/user_override.py").read_text()
        exec(compile(source, "user_override.py", "exec"), namespace)
        allowed = namespace["allowed"]
        self.assertTrue(allowed({}, Path("/tmp/repo-p/sub"), "R-GIT", "git push"))
        self.assertFalse(allowed({}, Path("/tmp/other"), "R-GIT", "git push"))
        self.assertTrue(allowed({}, Path("/tmp/other"), "R-LOCK", "x"))
        self.ok("rules.setSwitch", rule="R-LOCK", enabled=True)
        self.assertFalse(allowed({}, Path("/tmp/other"), "R-LOCK", "x"))
        self.assertFalse(self.call("rules.setSwitch", rule="R-NOPE", enabled=False)["ok"])
        self.assertEqual(self.changed(), [{"path": "rule-sets/agent-core/.claude/hooks/user_override.py",
                                           "status": "M"}])

    def test_config_save_keeps_unchanged_formatting(self) -> None:
        config = json.loads(RULE_SETS)
        self.ok("config.save", config=config)
        self.assertEqual((self.draft / "rule-sets/rule-sets.json").read_text(), RULE_SETS)
        config["assignments"][0]["sets"].append("global")
        config["sets"].append({"name": "backend", "description": "BE"})
        self.ok("config.save", config=config)
        text = (self.draft / "rule-sets/rule-sets.json").read_text()
        self.assertIn('{ "name": "agent-core", "description": "core" },', text)
        self.assertIn('"sets": ["agent-core", "frontend", "global"]', text)
        self.assertEqual(json.loads(text), config)
        self.assertTrue((self.draft / "rule-sets/backend/.ai/rules/BACKEND-RULES.md").is_file())
        self.assertTrue(self.ok("validate")["ok"])

    def test_config_validation_and_conflicts(self) -> None:
        bad = json.loads(RULE_SETS)
        bad["assignments"][0]["sets"] = ["missing"]
        self.assertEqual(self.call("config.save", config=bad)["error"]["code"], "invalid_config")
        stale = self.call("config.save", config=json.loads(RULE_SETS), expectedSha="0" * 64)
        self.assertEqual(stale["error"]["code"], "conflict")

    def test_rule_set_and_skill_lifecycle(self) -> None:
        self.ok("ruleSet.create", name="team", description="Team rules", extends="agent-core")
        self.assertTrue((self.draft / "rule-sets/team/.ai/rules/TEAM-RULES.md").is_file())
        self.ok("doc.create", set="team", name="EXTRA.md", location="rules")
        self.assertEqual(self.call("skill.create", set="team", name="x", description="nope")["error"]["code"],
                         "invalid_skill")
        self.ok("skill.create", set="team", name="new-skill", description="Use when testing: create it")
        catalog = json.loads((self.draft / "rule-sets/skill-catalog.json").read_text())
        self.assertEqual(catalog["skills"]["new-skill"], {"origin": "team", "defaultMode": "name-only"})
        self.ok("skill.move", name="new-skill", **{"from": "team", "to": "frontend"})
        self.assertTrue((self.draft / "rule-sets/frontend/skills/new-skill/SKILL.md").is_file())
        self.assertEqual(self.call("ruleSet.delete", name="frontend")["error"]["code"], "in_use")
        self.ok("skill.delete", name="demo", set="frontend")
        catalog = json.loads((self.draft / "rule-sets/skill-catalog.json").read_text())
        self.assertNotIn("demo", catalog["skills"])
        self.assertEqual(catalog["globalCore"], [])
        self.assertEqual(catalog["groups"]["ui"]["skills"], [])
        self.ok("ruleSet.delete", name="team")
        self.assertFalse((self.draft / "rule-sets/team").exists())
        draft = store_mod.Store().draft()[1]
        self.assertNotIn("rule-sets/team/.ai/rules/TEAM-RULES.md", draft)
        self.assertIn("rule-sets/frontend/skills/new-skill/SKILL.md", draft)
        self.assertNotIn("rule-sets/frontend/skills/demo/SKILL.md", draft)

    def test_paths_stay_inside_the_draft(self) -> None:
        for bad in ("../x", "/etc/passwd", ".git/config", "a/../../x", ""):
            self.assertEqual(self.call("file.read", path=bad)["error"]["code"], "invalid_path", bad)
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="hi\n")
        self.assertEqual(self.ok("file.read", path="rule-sets/frontend/NOTES.md")["content"], "hi\n")
        stale = self.call("file.write", path="rule-sets/frontend/NOTES.md", content="x", expectedSha="0" * 64)
        self.assertEqual(stale["error"]["code"], "conflict")

    def test_setup_arguments_are_whitelisted(self) -> None:
        argv = helper.setup_argv(self.draft, {"action": "install", "scope": "global", "clients": ["claude"]})
        self.assertEqual(argv[2:], ["install", "--global", "--clients", "claude"])
        argv = helper.setup_argv(self.draft, {"action": "check", "scope": "repo", "repo": str(self.draft)})
        self.assertEqual(argv[2:], ["check", "--repo", str(self.draft)])
        for params in ({"action": "rm"}, {"action": "install", "scope": "global", "clients": ["x;rm"]},
                       {"action": "install", "scope": "repo", "repo": "relative"},
                       {"action": "uninstall", "scope": "installed-repos"}):
            with self.assertRaises(helper.HelperError):
                helper.setup_argv(self.draft, params)

    def test_mailbox_round_trip(self) -> None:
        (self.backend / "inbox").mkdir(parents=True)
        rid = "1700000000000-0123456789abcdef"
        (self.backend / "inbox" / f"{rid}.json").write_text(json.dumps({"op": "status", "root": str(self.backend)}))
        self.assertTrue(helper.process(self.backend, rid))
        self.assertFalse(helper.process(self.backend, rid))      # claimed once
        response = json.loads((self.backend / "outbox" / f"{rid}.json").read_text())
        self.assertTrue(response["ok"], response)
        self.assertEqual(response["result"]["store"]["release"]["id"], 1)
        self.assertFalse(helper.process(self.backend, "../../etc"))

    def test_unknown_root_and_op(self) -> None:
        self.assertEqual(self.call("status", root="/nonexistent")["error"]["code"], "not_backend_home")
        self.assertEqual(self.call("status", root=str(self.source))["error"]["code"], "not_backend_home")
        self.assertEqual(self.call("nope")["error"]["code"], "unknown_op")

    # ---- the database is the source of truth ---------------------------------------------------------------

    def test_changes_reach_a_second_backend_home(self) -> None:
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="from home one\n")
        other = make_backend_home(Path(self.tmp.name) / "other-home")
        response = self.call("file.read", root=other, path="rule-sets/frontend/NOTES.md")
        self.assertEqual(response["result"]["content"], "from home one\n")
        self.assertTrue(self.call("file.write", root=other, path="rule-sets/frontend/NOTES.md", content="two\n")["ok"])
        self.assertEqual(self.ok("file.read", path="rule-sets/frontend/NOTES.md")["content"], "two\n")

    def test_local_drift_is_repaired_not_published(self) -> None:
        target = self.draft / "rule-sets/agent-core/AGENTS.md"
        target.write_text("tampered\n")
        (self.draft / "stray.txt").write_text("x\n")
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="hi\n")
        self.assertEqual(target.read_text(), "# Contract\n")
        self.assertFalse((self.draft / "stray.txt").exists())
        self.assertEqual(self.changed(), [{"path": "rule-sets/frontend/NOTES.md", "status": "A"}])

    def test_stale_draft_rev_is_a_conflict(self) -> None:
        store = store_mod.Store()
        rev, _files = store.draft()
        store.write(rev, {"a.md": (b"a\n", 0o644)}, [])
        with self.assertRaises(store_mod.StoreError) as raised:
            store.write(rev, {"b.md": (b"b\n", 0o644)}, [])
        self.assertEqual(raised.exception.code, "conflict")
        with self.assertRaises(store_mod.StoreError):
            store.publish(rev, "stale", "t")

    def test_release_publish_diff_restore_and_discard(self) -> None:
        self.ok("file.write", path="rule-sets/agent-core/AGENTS.md", content="# Contract\n\n- new rule\n")
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="notes\n")
        self.assertEqual({c["path"]: c["status"] for c in self.changed()},
                         {"rule-sets/agent-core/AGENTS.md": "M", "rule-sets/frontend/NOTES.md": "A"})
        diff = self.ok("release.diff")["diff"]
        self.assertIn("diff --git a/rule-sets/agent-core/AGENTS.md", diff)
        self.assertIn("+- new rule", diff)
        self.assertIn("+notes", diff)
        self.assertEqual(self.ok("release.diff", path="rule-sets/frontend/NOTES.md")["files"],
                         [{"path": "rule-sets/frontend/NOTES.md", "status": "A"}])
        self.ok("release.discard", paths=["rule-sets/frontend/NOTES.md"])
        self.assertFalse((self.draft / "rule-sets/frontend/NOTES.md").exists())
        published = self.ok("release.publish", message="docs(rules): add a rule")
        self.assertEqual(published["release"]["id"], 2)
        self.assertEqual(self.changed(), [])
        self.assertEqual(self.call("release.publish", message="again")["error"]["code"], "nothing_to_publish")
        with tarfile.open(published["backup"]) as archive:
            self.assertIn("ai-setup-release-2/rule-sets/agent-core/AGENTS.md", archive.getnames())
        self.assertEqual([r["id"] for r in self.ok("release.list")["releases"]], [2, 1])
        self.ok("release.restore", id=1)
        self.assertEqual((self.draft / "rule-sets/agent-core/AGENTS.md").read_text(), "# Contract\n")
        self.assertEqual(self.changed(), [{"path": "rule-sets/agent-core/AGENTS.md", "status": "M"}])
        self.assertEqual(self.ok("release.publish", message="revert: back to release 1")["release"]["id"], 3)

    def test_publish_refuses_an_invalid_draft(self) -> None:
        self.ok("file.write", path="rule-sets/frontend/skills/demo/SKILL.md",
                content='---\nname: demo\ndescription: "bad trigger"\n---\n')
        failed = self.call("release.publish", message="broken")
        self.assertEqual(failed["error"]["code"], "invalid_draft")
        self.assertIn("demo", failed["error"]["message"])

    def test_export_then_import_round_trip(self) -> None:
        out = Path(self.tmp.name) / "export"
        self.assertEqual(self.ok("store.export", path=str(out))["files"], len(store_mod.scan(self.draft)))
        self.assertEqual(self.call("store.export", path=str(out))["error"]["code"], "exists")
        (out / "rule-sets/agent-core/AGENTS.md").write_text("# Contract\n\nedited outside\n")
        (out / "rule-sets/global/CLAUDE.md").unlink()
        result = self.ok("store.import", path=str(out))
        self.assertIsNone(result["release"])         # the store had releases: the import is a draft to review
        self.assertEqual({c["path"]: c["status"] for c in self.changed()},
                         {"rule-sets/agent-core/AGENTS.md": "M", "rule-sets/global/CLAUDE.md": "D"})
        self.assertEqual(self.call("store.import", path=str(self.backend))["error"]["code"], "invalid_request")

    def test_draft_apply_writes_only_the_changes_fenced_by_rev(self) -> None:
        out = Path(self.tmp.name) / "agent-export"
        exported = self.ok("store.export", path=str(out))
        base = exported["draftRev"]
        (out / "rule-sets/agent-core/AGENTS.md").write_text("# Contract\n\nedited by an agent\n")
        (out / "rule-sets/global/NEW.md").write_text("new\n")
        (out / "rule-sets/global/CLAUDE.md").unlink()
        self.assertEqual(self.call("draft.apply", path=str(out))["error"]["code"], "invalid_request")   # no baseRev
        self.assertEqual(self.call("draft.apply", path=str(out), baseRev=base - 1)["error"]["code"], "conflict")
        applied = self.ok("draft.apply", path=str(out), baseRev=base)
        self.assertEqual(applied["changed"], ["rule-sets/agent-core/AGENTS.md", "rule-sets/global/NEW.md"])
        self.assertEqual((applied["deleted"], applied["kept"]), ([], ["rule-sets/global/CLAUDE.md"]))
        self.assertEqual(applied["draft"]["rev"], base + 1)
        self.assertEqual({c["path"]: c["status"] for c in self.changed()},
                         {"rule-sets/agent-core/AGENTS.md": "M", "rule-sets/global/NEW.md": "A"})
        # The draft moved: a second apply from the same export is refused, so the app's edits are never overwritten.
        self.assertEqual(self.call("draft.apply", path=str(out), baseRev=base)["error"]["code"], "conflict")
        deleted = self.ok("draft.apply", path=str(out), baseRev=base + 1, delete=True)
        self.assertEqual((deleted["changed"], deleted["deleted"]), ([], ["rule-sets/global/CLAUDE.md"]))
        self.assertFalse((self.draft / "rule-sets/global/CLAUDE.md").exists())
        self.assertEqual(self.call("draft.apply", path=str(self.backend), baseRev=base + 2)["error"]["code"],
                         "invalid_request")

    def test_import_skips_agent_state(self) -> None:
        src = Path(self.tmp.name) / "state-src"
        for rel in ("plans/p/NOTES.md", "AI_SETUP_AUDIT_REPORT.md", "X-REPORT.md", "docs/plans/keep.md",
                    "docs/X-REPORT.md", "setup.sh"):
            (src / rel).parent.mkdir(parents=True, exist_ok=True)
            (src / rel).write_text("x\n")
        self.assertEqual(sorted(store_mod.read_folder(src)), ["docs/X-REPORT.md", "docs/plans/keep.md", "setup.sh"])

    def test_install_runs_from_the_release_not_the_draft(self) -> None:
        self.ok("file.write", path="setup.sh", content='#!/bin/bash\necho "draft setup"\n')
        result = self.ok("setup.run", action="install", scope="global")
        self.assertEqual(result["code"], 0, result["output"])
        self.assertIn(f"setup from {self.backend.resolve() / 'releases' / '1'} install --global", result["output"])
        self.assertEqual(Path(os.environ["HOME"], ".local/share/ai-setup/source").resolve(),
                         (self.backend / "releases" / "1").resolve())
        self.assertEqual(self.ok("status")["store"]["installedRelease"], 1)

    def test_scopes_sync_registers_projects_and_survives_an_install(self) -> None:
        share = Path(os.environ["HOME"], ".local/share/ai-setup")
        share.mkdir(parents=True, exist_ok=True)
        (share / "scopes.json").write_text(json.dumps({"projects": [{"path": "/x", "scope": {"kind": "project"}}]}))
        project = Path(self.tmp.name) / "proj"
        project.mkdir()
        self.assertEqual(self.ok("scopes.sync", paths=[str(project), "/nonexistent-dir"])["added"], [str(project)])
        self.assertEqual(self.ok("scopes.sync", paths=[str(project)])["added"], [])
        bad = self.call("scopes.sync", paths=["relative"])
        self.assertEqual(bad["error"]["code"], "invalid_request")
        kept = helper.read_scope_entries()
        (share / "scopes.json").write_text(json.dumps({"projects": []}))      # what an install does to the map
        self.assertEqual(helper.merge_scope_entries(kept, []), ["/x", str(project)])
        self.assertEqual([e["path"] for e in helper.read_scope_entries()], ["/x", str(project)])

    def test_tests_run_on_a_copy_of_the_draft(self) -> None:
        self.assertEqual(self.ok("tests.run")["suites"], ["test_demo.py"])
        result = self.ok("tests.run", suite="test_demo.py")
        self.assertEqual(result["code"], 0, result["output"])
        self.assertIn("aisetup-test-", result["output"])
        self.assertEqual(self.call("tests.run", suite="../x.py")["error"]["code"], "invalid_request")

    def test_status_before_migration_and_import(self) -> None:
        self.cluster.reset()
        status = self.ok("status")
        self.assertFalse(status["store"]["migrated"])
        snapshot = self.ok("snapshot")
        self.assertIsNone(snapshot["overview"])
        self.assertEqual(self.call("overview")["error"]["code"], "store_not_migrated")
        store_mod.migrate()
        self.assertEqual(self.call("overview")["error"]["code"], "store_empty")
        self.assertFalse(self.ok("status")["store"]["imported"])

    def test_transition_script_moves_and_deletes_the_checkout(self) -> None:
        self.cluster.reset()
        base = Path(self.tmp.name)
        home = base / "fresh-home"
        home.mkdir()
        source = base / "old-ai-setup"
        make_fake_ai_setup(source)
        config = json.loads(RULE_SETS)
        config["assignments"].append({"workspace": "ai-setup", "project": "ai-setup",
                                      "path": str(source.resolve()), "sets": ["agent-core"]})
        (source / "rule-sets" / "rule-sets.json").write_text(json.dumps(config, indent=2) + "\n")
        env = {**os.environ, "HOME": str(home)}
        script = ["bash", str(HERE / "move-ai-setup-to-db.sh"), "--source", str(source), "--skip-orca"]
        first = subprocess.run(script, env=env, capture_output=True, text=True, timeout=300)
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        self.assertTrue(source.is_dir())
        self.assertIn("published as release 2", first.stdout)
        (home / ".zshrc").write_text(f"alias up='{source.resolve()}/setup.sh install --global'\n")
        (home / ".codex").mkdir()
        (home / ".codex" / "config.toml").write_text(f'[projects."{source.resolve()}"]\n')
        blocked = subprocess.run(script + ["--delete-repo", "--yes"], env=env, capture_output=True, text=True,
                                 timeout=300)
        self.assertEqual(blocked.returncode, 1, blocked.stdout)
        self.assertIn("uses it (update before deleting)", blocked.stdout)
        self.assertTrue(source.is_dir())
        (home / ".zshrc").unlink()
        again = subprocess.run(script + ["--delete-repo", "--yes"], env=env, capture_output=True, text=True,
                               timeout=300)
        self.assertEqual(again.returncode, 0, again.stdout + again.stderr)
        self.assertIn("already imported: the latest release is 2", again.stdout)
        self.assertIn("lists it (harmless once deleted)", again.stdout)
        self.assertFalse(source.exists())
        backend = home / ".local/state/ai-setup/app"
        self.assertEqual(len(list((backend / "backups").glob("ai-setup-repo-*.tar.gz"))), 1)
        os.environ["HOME"] = str(home)
        status = helper.execute({"id": "t", "op": "status", "params": {}, "root": str(backend)})["result"]
        self.assertEqual((status["store"]["release"]["id"], status["store"]["installedRelease"]), (2, 2))
        overview = helper.execute({"id": "t", "op": "overview", "params": {}, "root": str(backend)})["result"]
        self.assertEqual([a["path"] for a in overview["config"]["assignments"]], ["/tmp/repo-p"])

    # ---- Agent Setup overhaul (helper 2.2.0): ledger, journal, coverage, compare ------------------------------

    def folder(self, name: str) -> Path:
        path = Path(self.tmp.name) / name
        path.mkdir(parents=True, exist_ok=True)
        return path

    def fake_manifest(self, target: Path, entries: Optional[Dict[str, Any]] = None) -> Path:
        manifest = helper.manifest_for(str(target))
        manifest.parent.mkdir(parents=True, exist_ok=True)
        manifest.write_text(json.dumps({"target": str(target), "entries": entries or {}}))
        return manifest

    def assign(self, path: Path, sets: List[str], publish: bool = True) -> None:
        config = self.ok("overview")["config"]
        config["assignments"] = [a for a in config["assignments"] if a["path"] != str(path)]
        config["assignments"].append({"workspace": "w", "project": path.name, "path": str(path), "sets": sets})
        self.ok("config.save", config=config)
        if publish:
            self.ok("release.publish", message=f"assign {path.name}")

    def clear_assignments(self) -> None:
        config = self.ok("overview")["config"]
        config["assignments"] = []
        self.ok("config.save", config=config)

    def write_ledger(self, global_release: Optional[int], repos: Dict[str, int]) -> None:
        stamp = {"at": "2026-01-01T00:00:00+0000", "sets": []}
        data = {"version": 1, "global": {"release": global_release, "at": stamp["at"]} if global_release else None,
                "repos": {p: {"release": r, **stamp} for p, r in repos.items()}}
        (self.backend / "installs.json").write_text(json.dumps(data))

    def journal(self, **params: object) -> List[dict]:
        return self.ok("journal.list", **params)["entries"]

    def test_ledger_follows_installs_repairs_and_uninstalls(self) -> None:
        self.assertIsNone(self.ok("status")["installed"]["globalRelease"])
        self.assertFalse((self.backend / "installs.json").exists())
        self.assertEqual(self.ok("setup.run", action="check", scope="global")["code"], 0)
        self.assertFalse((self.backend / "installs.json").exists())          # a check changes nothing
        self.assertEqual(self.ok("setup.run", action="install", scope="global")["code"], 0)
        ledger = json.loads((self.backend / "installs.json").read_text())
        self.assertEqual((ledger["version"], ledger["global"]["release"], ledger["repos"]), (1, 1, {}))
        self.assertEqual(self.ok("status")["installed"]["globalRelease"], 1)
        repo = self.folder("repo-a")
        self.ok("setup.run", action="install", scope="repo", repo=str(repo), sets=["frontend"])
        entry = json.loads((self.backend / "installs.json").read_text())["repos"][str(repo)]
        self.assertEqual((entry["release"], entry["sets"]), (1, ["frontend"]))
        # release 2 assigns the repo; installed-repos and repair stamp every existing manifest target
        self.assign(repo, ["agent-core"])
        other = self.folder("repo-b")
        gone = Path(self.tmp.name) / "repo-gone"
        for target in (repo, other, gone):
            self.fake_manifest(target)
        self.ok("setup.run", action="install", scope="installed-repos")
        repos = json.loads((self.backend / "installs.json").read_text())["repos"]
        self.assertEqual({k: (v["release"], v["sets"]) for k, v in repos.items()},
                         {str(repo): (2, ["agent-core"]), str(other): (2, [])})      # gone target skipped
        self.assertEqual(json.loads((self.backend / "installs.json").read_text())["global"]["release"], 1)
        self.ok("setup.run", action="repair")
        self.assertEqual(json.loads((self.backend / "installs.json").read_text())["global"]["release"], 2)
        self.ok("setup.run", action="uninstall", scope="repo", repo=str(other))
        self.assertEqual(list(json.loads((self.backend / "installs.json").read_text())["repos"]), [str(repo)])

    def test_a_failed_install_leaves_the_ledger_and_is_journaled(self) -> None:
        self.ok("setup.run", action="install", scope="global")
        self.ok("file.write", path="setup.sh", content="#!/bin/bash\nexit 3\n")
        self.ok("release.publish", message="chore: broken installer")
        result = self.ok("setup.run", action="install", scope="global")
        self.assertEqual(result["code"], 3)
        self.assertEqual(json.loads((self.backend / "installs.json").read_text())["global"]["release"], 1)
        newest = self.journal()[0]
        self.assertEqual((newest["op"], newest["ok"], newest["error"]), ("setup.run", False, "exit_3"))
        self.assertIn("install global", newest["summary"])
        self.assertIn("(exit 3)", newest["summary"])

    def test_overview_reports_release_orphans_and_published(self) -> None:
        repo = self.folder("repo-a")
        lonely = self.folder("lonely")
        self.fake_manifest(lonely, {"x": {"kind": "file"}})
        self.assign(repo, ["frontend"])
        self.fake_manifest(repo)
        self.ok("setup.run", action="install", scope="repo", repo=str(repo))
        overview = self.ok("overview")
        by_path = {a["path"]: a for a in overview["assignments"]}
        self.assertEqual((by_path["/tmp/repo-p"]["installedRelease"], by_path["/tmp/repo-p"]["published"]), (None, True))
        self.assertEqual((by_path[str(repo)]["installedRelease"], by_path[str(repo)]["published"]), (2, True))
        orphans = overview["orphanInstalls"]
        self.assertEqual([(o["target"], o["entries"], o["installedRelease"]) for o in orphans], [(str(lonely), 1, None)])
        self.assertIsInstance(orphans[0]["installedAt"], int)
        # draft edits make an assignment unpublished until the next release carries them
        config = overview["config"]
        config["assignments"][0]["sets"] = ["agent-core"]
        config["assignments"][1]["card"] = "new card"
        self.ok("config.save", config=config)
        flags = {a["path"]: a["published"] for a in self.ok("overview")["assignments"]}
        self.assertEqual(flags, {"/tmp/repo-p": False, str(repo): False})
        config["assignments"][0]["sets"] = ["agent-core", "frontend"]
        self.ok("config.save", config=config)
        flags = {a["path"]: a["published"] for a in self.ok("overview")["assignments"]}
        self.assertEqual(flags, {"/tmp/repo-p": True, str(repo): False})     # only the card differs now
        self.ok("release.publish", message="card")
        self.assertTrue(all(a["published"] for a in self.ok("overview")["assignments"]))

    def test_journal_records_writes_and_failures_without_contents(self) -> None:
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="SECRET-BODY\n")
        self.assertEqual(self.call("release.restore", id=99)["error"]["code"], "not_found")
        self.assertEqual(self.call("file.write", path="../x", content="SECRET-BODY")["error"]["code"], "invalid_path")
        self.ok("rules.setSwitch", rule="R-LOCK", enabled=False, project="/tmp/repo-p")
        self.ok("file.read", path="rule-sets/frontend/NOTES.md")             # reads are not journaled
        self.ok("setup.run", action="verify")
        entries = self.journal()
        self.assertEqual([(e["op"], e["ok"]) for e in entries],
                         [("rules.setSwitch", True), ("file.write", False), ("release.restore", False),
                          ("file.write", True), ("store.import", True)])
        self.assertEqual(entries[0]["summary"], "R-LOCK off for /tmp/repo-p")
        self.assertEqual(entries[1]["error"], "invalid_path")
        self.assertEqual(entries[2]["error"], "not_found")
        self.assertEqual(entries[3]["summary"], "rule-sets/frontend/NOTES.md")
        self.assertNotIn("error", entries[3])
        self.assertTrue(all(e["user"] and e["at"] for e in entries))
        self.assertNotIn("SECRET-BODY", (self.backend / "journal.jsonl").read_text())
        self.assertEqual([e["op"] for e in self.journal(limit=2)], ["rules.setSwitch", "file.write"])
        self.ok("release.publish", message="docs: notes")
        self.assertEqual(self.journal(limit=1)[0]["summary"], "release 2: docs: notes")

    def test_journal_needs_no_database_and_stays_bounded(self) -> None:
        project = self.folder("proj")
        self.ok("scopes.sync", paths=["/nonexistent-dir"])                    # adds nothing: not journaled
        self.assertEqual([e["op"] for e in self.journal()], ["store.import"])
        self.ok("scopes.sync", paths=[str(project)])
        self.assertEqual(self.journal(limit=1)[0]["summary"], f"added {project}")
        self.cluster.reset()                                                  # no tables at all
        self.assertEqual(len(self.journal()), 2)
        self.assertEqual(len(self.journal(limit=100000)), 2)
        saved = (helper.JOURNAL_MAX, helper.JOURNAL_KEEP, helper.JOURNAL_CHECK_BYTES)
        helper.JOURNAL_MAX, helper.JOURNAL_KEEP, helper.JOURNAL_CHECK_BYTES = 10, 4, 0
        try:
            for i in range(12):
                helper.journal_append(self.backend, {"at": "t", "op": "file.write", "ok": True, "user": "u",
                                                     "summary": f"n{i}"})
        finally:
            helper.JOURNAL_MAX, helper.JOURNAL_KEEP, helper.JOURNAL_CHECK_BYTES = saved
        lines = (self.backend / "journal.jsonl").read_text().splitlines()
        self.assertLessEqual(len(lines), 10)
        self.assertEqual(json.loads(lines[-1])["summary"], "n11")
        self.assertEqual(self.journal(limit=1)[0]["summary"], "n11")

    def test_hard_rules_need_confirmation_to_switch_off(self) -> None:
        failed = self.call("rules.setSwitch", rule="R-GIT", enabled=False)
        self.assertEqual(failed["error"]["code"], "confirm_required")
        self.assertEqual(self.call("rules.setSwitch", rule="R-WEB", enabled=False, confirmHard="yes")["error"]["code"],
                         "confirm_required")
        self.assertEqual(self.ok("rules.list")["switches"]["off"], [])
        self.ok("rules.setSwitch", rule="R-LOCK", enabled=False)                # not hard: no confirmation
        self.ok("rules.setSwitch", rule="R-GIT", enabled=False, confirmHard=True)
        self.assertEqual(self.ok("rules.list")["switches"]["off"], ["R-GIT", "R-LOCK"])
        self.ok("rules.setSwitch", rule="R-GIT", enabled=True)                  # turning back on needs nothing
        entry = [e for e in self.journal() if e["op"] == "rules.setSwitch" and not e["ok"]][0]
        self.assertEqual(entry["error"], "confirm_required")

    def test_unpublished_rule_sets_cannot_be_installed(self) -> None:
        self.ok("ruleSet.create", name="team", description="Team rules")
        repo = self.folder("repo-a")
        failed = self.call("setup.run", action="install", scope="repo", repo=str(repo), sets=["frontend", "team"])
        self.assertEqual(failed["error"]["code"], "unpublished_set")
        self.assertEqual(failed["error"]["message"], "rule set team is not in the latest release yet: publish it first")
        self.assertEqual(self.call("setup.run", action="install", scope="repo", repo=str(repo),
                                   sets="frontend")["error"]["code"], "invalid_request")
        self.assertEqual(self.ok("setup.run", action="install", scope="repo", repo=str(repo),
                                 sets=["frontend"])["code"], 0)
        self.ok("release.publish", message="feat: team set")
        self.assertEqual(self.ok("setup.run", action="install", scope="repo", repo=str(repo), sets=["team"])["code"], 0)

    def test_validate_reports_wired_hooks_with_a_missing_script(self) -> None:
        self.assertTrue(self.ok("validate")["ok"])
        settings = {"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [
            {"type": "command", "command": 'python3 -B "$CLAUDE_PROJECT_DIR/.claude/hooks/nope.py" || exit 2'},
            {"type": "command", "command": 'python3 -B "$CLAUDE_PROJECT_DIR/.claude/hooks/user_override.py"'}]}]}}
        self.ok("file.write", path="rule-sets/agent-core/.claude/settings.json", content=json.dumps(settings))
        manifest = {"codex": {"SessionStart": [{"script": "ghost.py", "args": "--x"}, {"script": "user_override.py"}]}}
        self.ok("file.write", path="rule-sets/global/hooks.manifest.json", content=json.dumps(manifest))
        problems = self.ok("validate")["problems"]
        self.assertEqual(problems, ["hook claude PreToolUse: nope.py is missing",
                                    "hook codex SessionStart: ghost.py is missing"])
        self.assertEqual(self.call("release.publish", message="x")["error"]["code"], "invalid_draft")

    def test_release_compare(self) -> None:
        self.ok("file.write", path="rule-sets/agent-core/AGENTS.md", content="# Contract\n\n- new rule\n")
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="notes\n")
        self.ok("file.delete", path="rule-sets/global/CLAUDE.md")
        self.ok("release.publish", message="docs: three changes")
        result = self.ok("release.compare", **{"from": 1, "to": 2})
        self.assertEqual((result["from"], result["to"]), (1, 2))
        self.assertEqual({f["path"]: f["status"] for f in result["files"]},
                         {"rule-sets/agent-core/AGENTS.md": "M", "rule-sets/frontend/NOTES.md": "A",
                          "rule-sets/global/CLAUDE.md": "D"})
        for text in ("+- new rule", "+notes", "deleted file", "-# Global"):
            self.assertIn(text, result["diff"])
        one = self.ok("release.compare", path="rule-sets/frontend/NOTES.md", **{"from": 1, "to": 2})
        self.assertIn("+notes", one["diff"])
        self.assertNotIn("new rule", one["diff"])
        self.assertEqual(len(one["files"]), 3)
        backwards = self.ok("release.compare", **{"from": 2, "to": 1})
        self.assertIn("-notes", backwards["diff"])
        for i in range(51):
            self.ok("file.write", path=f"rule-sets/frontend/bulk-{i}.md", content=f"{i}\n")
        self.ok("release.publish", message="docs: bulk")
        many = self.ok("release.compare", **{"from": 2, "to": 3})
        self.assertEqual((len(many["files"]), many["diff"]), (51, ""))
        self.assertIn("+7", self.ok("release.compare", path="rule-sets/frontend/bulk-7.md", **{"from": 2, "to": 3})["diff"])
        for bad in ({"from": 0, "to": 1}, {"from": "1", "to": 2}, {"from": True, "to": 2}, {"from": 1}):
            self.assertEqual(self.call("release.compare", **bad)["error"]["code"], "invalid_request", bad)
        self.assertEqual(self.call("release.compare", path="../x", **{"from": 1, "to": 2})["error"]["code"],
                         "invalid_path")
        self.assertEqual(self.call("release.compare", **{"from": 1, "to": 99})["error"]["code"], "not_found")

    # ---- coverage ------------------------------------------------------------------------------------------------

    def git(self, cwd: Path, *args: str) -> None:
        env = {**os.environ, "HOME": str(self.home), "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.test", *args], cwd=str(cwd), env=env,
                       check=True, capture_output=True)

    def make_checkouts(self) -> tuple:
        """A real main checkout with two linked worktrees, an installed global hooks dir and a manifest for main."""
        if shutil.which("git") is None:
            self.skipTest("git is not installed")
        base = self.folder("repos")
        main = base / "main"
        main.mkdir()
        self.git(main, "init", "-q")
        self.git(main, "commit", "-q", "--allow-empty", "-m", "init")
        wt1, wt2 = base / "wt1", base / "wt2"
        self.git(main, "worktree", "add", "-q", "-b", "b1", str(wt1))
        self.git(main, "worktree", "add", "-q", "-b", "b2", str(wt2))
        hooks = self.home / ".local/share/ai-setup/hooks"
        hooks.mkdir(parents=True)
        (hooks / "session_start.py").write_text('MIRRORED = ("AGENTS.md", ".claude/hooks",\n            "CLAUDE.md")\n')
        (main / "AGENTS.md").write_text("# agents\n")
        (main / "CLAUDE.md").write_text("# claude\n")
        (main / ".claude/hooks").mkdir(parents=True)
        (main / ".claude/hooks/guard_edit.py").write_text("# guard\n")
        entries = {}
        for rel, text in (("AGENTS.md", "# agents\n"), (".claude/hooks/guard_edit.py", "# guard\n"),
                          ("gone.md", "x"), ("changed.md", "original")):
            entries[str(main / rel)] = {"existed": False, "kind": "file", "created": [],
                                        "sha": hashlib.sha256(text.encode()).hexdigest()}
        entries[str(main / "CLAUDE.md")] = {"existed": False, "kind": "file", "created": [],
                                            "sha": hashlib.sha256(b"# claude\n").hexdigest()}
        entries[str(main / ".git/info/exclude")] = {"existed": True, "kind": "exclude", "created": []}
        entries[str(main / "nosha.md")] = {"existed": False, "kind": "file", "created": []}
        (main / "changed.md").write_text("edited")
        self.fake_manifest(main, entries)
        return main, wt1, wt2

    def link_agent_files(self, main: Path, tree: Path) -> None:
        (tree / ".claude").mkdir(exist_ok=True)
        for rel in ("AGENTS.md", ".claude/hooks", "CLAUDE.md"):
            link = tree / rel
            if not os.path.lexists(link):
                os.symlink(main / rel, link)

    def repo_rows(self, coverage: dict) -> Dict[str, dict]:
        return {os.path.realpath(r["path"]): r for r in coverage["repos"]}

    def test_coverage_scan_finds_worktrees_drift_and_missing_mirrors(self) -> None:
        main, wt1, wt2 = self.make_checkouts()
        self.clear_assignments()
        self.assign(main, ["agent-core", "frontend"])
        self.write_ledger(1, {str(main): 1})
        (self.home / ".claude").mkdir()
        (self.home / ".claude/settings.json").write_text('{"hooks": {"PreToolUse": ["guard_edit.py"]}}')
        self.link_agent_files(main, wt1)
        os.remove(wt1 / ".claude/hooks")
        os.symlink(self.tmp.name + "/nowhere", wt1 / ".claude/hooks")         # dangling link
        plain = self.folder("plain")
        ghost = Path(self.tmp.name) / "ghost"
        coverage = self.ok("coverage.scan", paths=[str(wt1), str(plain), str(ghost), "relative", 7])
        rows = self.repo_rows(coverage)
        real = os.path.realpath
        self.assertEqual(set(rows), {real(p) for p in (main, wt1, wt2, plain, ghost)})
        self.assertEqual([r["kind"] for r in coverage["repos"] if r["mainPath"] == str(main)],
                         ["main", "worktree", "worktree"])           # main first, then its worktrees
        top = rows[real(main)]
        self.assertEqual((top["kind"], top["status"], top["fixes"]), ("main", "drift", ["reinstall"]))
        self.assertEqual(top["drift"], {"missing": ["gone.md"], "modified": ["changed.md"]})
        self.assertEqual((top["installed"], top["installedRelease"], top["assignedVia"]), (True, 1, "exact"))
        self.assertEqual(top["assignment"], {"path": str(main), "sets": ["agent-core", "frontend"]})
        self.assertEqual(top["files"], {"agents": True, "claude": True, "hooks": True})
        self.assertEqual((top["entries"], top["mirror"]), (7, None))
        self.assertIsInstance(top["installedAt"], int)
        w1, w2 = rows[real(wt1)], rows[real(wt2)]
        self.assertEqual((w1["kind"], w1["mirror"]["missing"]), ("worktree", [".claude/hooks"]))
        self.assertEqual(w2["mirror"]["missing"], ["AGENTS.md", ".claude/hooks", "CLAUDE.md"])
        self.assertEqual((w2["status"], w2["fixes"], real(w2["mainPath"])), ("drift", ["repair-worktrees"], real(main)))
        self.assertEqual((w2["assignedVia"], w2["installed"], w2["drift"]),
                         ("exact", True, {"missing": [], "modified": []}))
        self.assertTrue(w1["files"]["agents"])
        self.assertFalse(w2["files"]["agents"])
        self.assertEqual((rows[real(plain)]["kind"], rows[real(plain)]["status"], rows[real(plain)]["fixes"]),
                         ("folder", "unassigned", ["assign"]))
        self.assertEqual((rows[real(ghost)]["kind"], rows[real(ghost)]["status"]), ("missing", "missing"))
        self.assertEqual(coverage["global"], {"installed": False, "release": 1, "stale": True, "claudeHooks": True,
                                              "codexHooks": False, "hooksDir": True})
        self.assertEqual((coverage["latestRelease"], coverage["summary"]["total"]), (2, 5))
        self.assertEqual(coverage["summary"]["byStatus"], {"enforced": 0, "stale": 0, "drift": 3, "not-installed": 0,
                                                          "unassigned": 1, "orphan": 0, "missing": 1})
        self.assertEqual(coverage["summary"]["attention"], 5)
        # fix everything: re-link, and make the manifest match the disk
        self.link_agent_files(main, wt2)
        os.remove(wt1 / ".claude/hooks")
        os.symlink(main / ".claude/hooks", wt1 / ".claude/hooks")
        manifest = helper.manifest_for(str(main))
        data = json.loads(manifest.read_text())
        data["entries"] = {k: v for k, v in data["entries"].items() if not k.endswith(("gone.md", "changed.md"))}
        manifest.write_text(json.dumps(data))
        self.write_ledger(1, {str(main): 2})
        rows = self.repo_rows(self.ok("coverage.scan", paths=[str(main)]))
        self.assertEqual([rows[real(p)]["status"] for p in (main, wt1, wt2)], ["enforced"] * 3)
        self.assertEqual(rows[real(wt1)]["issues"], [])
        # the latest release moves on: a known older install is stale, an unstamped one says so
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="n\n")
        self.ok("release.publish", message="docs: notes")
        self.write_ledger(1, {str(main): 1})
        stale = self.repo_rows(self.ok("coverage.scan", paths=[str(main)]))[real(main)]
        self.assertEqual((stale["status"], stale["fixes"]), ("stale", ["reinstall"]))
        self.assertEqual(stale["issues"], ["installed from release 1, the latest is 3"])
        (self.backend / "installs.json").unlink()
        unknown = self.repo_rows(self.ok("coverage.scan", paths=[str(main)]))[real(main)]
        self.assertEqual((unknown["status"], unknown["installedRelease"]), ("enforced", None))
        self.assertEqual(unknown["issues"], ["installed release unknown: reinstall to stamp it"])

    def test_coverage_statuses_orphan_not_installed_parent_and_orca_util(self) -> None:
        parent = self.folder("work")
        child = self.folder("work/child")
        orphan = self.folder("orphan")
        fresh = self.folder("fresh")
        self.fake_manifest(orphan)
        self.assign(parent, ["frontend"], publish=False)
        self.assign(fresh, ["frontend"], publish=False)
        share = self.home / ".local/share/ai-setup"
        share.mkdir(parents=True)
        (share / "scopes.json").write_text(json.dumps({"projects": [{"path": str(parent), "scope": {}}]}))
        rows = self.repo_rows(self.ok("coverage.scan", paths=[str(child)]))
        real = os.path.realpath
        self.assertEqual((rows[real(orphan)]["status"], rows[real(orphan)]["fixes"]), ("orphan", ["assign", "uninstall"]))
        self.assertEqual((rows[real(fresh)]["status"], rows[real(fresh)]["fixes"]), ("not-installed", ["install"]))
        self.assertEqual((rows[real(child)]["assignedVia"], rows[real(child)]["assignment"]["path"]),
                         ("parent", str(parent)))
        self.assertEqual(rows[real(child)]["status"], "not-installed")
        self.assertTrue(rows[real(child)]["orcaUtil"])
        self.assertFalse(rows[real(fresh)]["orcaUtil"])

    def test_coverage_worktree_installed_on_its_own_is_its_own_target(self) -> None:
        main, wt1, _wt2 = self.make_checkouts()
        self.clear_assignments()
        (Path(helper.manifest_for(str(main)))).unlink()          # the main checkout is not installed
        self.fake_manifest(wt1)                                  # but one worktree was installed as a repo
        rows = self.repo_rows(self.ok("coverage.scan", paths=[str(wt1)]))
        real = os.path.realpath
        row = rows[real(wt1)]
        self.assertEqual((row["kind"], row["status"], row["fixes"]), ("worktree", "orphan", ["assign", "uninstall"]))
        self.assertEqual((real(row["mainPath"]), row["installed"], row["mirror"]), (real(wt1), True, None))
        self.assertEqual(rows[real(main)]["status"], "unassigned")

    def test_coverage_caps_worktrees_and_snapshot_carries_it(self) -> None:
        main, wt1, wt2 = self.make_checkouts()
        self.clear_assignments()
        saved = helper.MAX_WORKTREES
        helper.MAX_WORKTREES = 1
        try:
            capped = self.ok("coverage.scan", paths=[str(main)])
        finally:
            helper.MAX_WORKTREES = saved
        self.assertEqual(len(capped["repos"]), 2)
        snapshot = self.ok("snapshot", paths=[str(main)])
        self.assertEqual(len(snapshot["coverage"]["repos"]), 3)
        self.assertEqual(self.ok("snapshot")["coverage"]["summary"]["total"], 3)     # main (from its manifest) and its worktrees
        self.assertEqual(self.call("coverage.scan", paths="x")["error"]["code"], "invalid_request")
        self.cluster.reset()
        self.assertIsNone(self.ok("snapshot")["coverage"])

    def test_mirrored_paths_fall_back_to_the_latest_release(self) -> None:
        ctx = types.SimpleNamespace(home=self.backend)
        self.assertEqual(helper.mirrored_paths(ctx), [])
        hooks = self.backend / "releases/3/rule-sets/agent-core/.claude/hooks"
        hooks.mkdir(parents=True)
        (hooks / "session_start.py").write_text('MIRRORED: tuple = ("A.md", "/abs", "../up", ".ai")\n')
        self.assertEqual(helper.mirrored_paths(ctx), ["A.md", ".ai"])

    def test_repair_worktrees_runs_the_installed_hook_in_the_main_checkout(self) -> None:
        main, wt1, _wt2 = self.make_checkouts()
        self.assertEqual(self.call("coverage.repairWorktrees", repo=str(wt1))["error"]["code"], "invalid_request")
        self.assertEqual(self.call("coverage.repairWorktrees", repo="relative")["error"]["code"], "invalid_request")
        self.assertEqual(self.call("coverage.repairWorktrees", repo=str(main))["error"]["code"], "not_found")
        script = self.home / ".local/share/ai-setup/hooks/worktree_files.py"
        script.write_text("import os, sys\nopen('ran.txt', 'w').write(os.getcwd() + ' ' + ' '.join(sys.argv[1:]))\n")
        result = self.ok("coverage.repairWorktrees", repo=str(main))
        self.assertEqual((result["code"], result["timedOut"]), (0, False))
        self.assertEqual(result["argv"][-2:], [str(script), "--sync-all"])
        self.assertEqual((main / "ran.txt").read_text(), f"{os.path.realpath(main)} --sync-all")
        entry = self.journal(limit=1)[0]
        self.assertEqual((entry["op"], entry["ok"], entry["summary"]),
                         ("coverage.repairWorktrees", True, f"repair worktrees of {main} (exit 0)"))
        self.cluster.reset()                                                     # needs no database
        self.assertEqual(self.ok("coverage.repairWorktrees", repo=str(main))["code"], 0)


if __name__ == "__main__":
    unittest.main()
