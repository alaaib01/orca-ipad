#!/usr/bin/env python3
"""Tests for the ai-setup backend (aisetup_helper.py + aisetup_store.py) on a throwaway PostgreSQL cluster
(pg_fixture.py: initdb in a temp folder, Unix socket only) and a minimal fake ai-setup folder. No network, and the
host's own database is never touched. Run:

    python3 -B host-helper/test_aisetup_helper.py
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path
from typing import Any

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
        self.ok("rules.setSwitch", rule="R-GIT", enabled=False, project="/tmp/repo-p")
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


if __name__ == "__main__":
    unittest.main()
