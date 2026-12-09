#!/usr/bin/env python3
"""Tests for aisetup_helper.py on a minimal fake ai-setup checkout (no Git, no network). Run:

    python3 -B host-helper/test_aisetup_helper.py
"""
from __future__ import annotations

import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location("aisetup_helper", Path(__file__).resolve().with_name("aisetup_helper.py"))
assert _SPEC and _SPEC.loader
helper = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(helper)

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


class HelperTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.home = base / "home"
        self.home.mkdir()
        self.old_home = os.environ.get("HOME")
        self.old_state = os.environ.pop("XDG_STATE_HOME", None)
        os.environ["HOME"] = str(self.home)
        self.root = base / "ai-setup"
        sets = self.root / "rule-sets"
        hooks = sets / "agent-core" / ".claude" / "hooks"
        hooks.mkdir(parents=True)
        (self.root / "setup.sh").write_text("#!/bin/bash\necho ok\n")
        (sets / "rule-sets.json").write_text(RULE_SETS)
        (sets / "skill-catalog.json").write_text(CATALOG)
        (hooks / "contract_reference.md").write_text(CONTRACT)
        (hooks / "user_override.py").write_text(USER_OVERRIDE)
        (sets / "agent-core" / "AGENTS.md").write_text("# Contract\n")
        (sets / "global").mkdir()
        skill = sets / "frontend" / "skills" / "demo"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text('---\nname: demo\ndescription: "Use when demoing: show it"\n---\n\n# Demo\n')

    def tearDown(self) -> None:
        if self.old_home is not None:
            os.environ["HOME"] = self.old_home
        if self.old_state is not None:
            os.environ["XDG_STATE_HOME"] = self.old_state
        self.tmp.cleanup()

    def call(self, op: str, **params: object) -> dict:
        return helper.execute({"id": "t", "op": op, "params": params, "root": str(self.root)})

    def ok(self, op: str, **params: object) -> dict:
        response = self.call(op, **params)
        self.assertTrue(response["ok"], response.get("error"))
        return response["result"]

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
        source = (self.root / "rule-sets/agent-core/.claude/hooks/user_override.py").read_text()
        exec(compile(source, "user_override.py", "exec"), namespace)
        allowed = namespace["allowed"]
        self.assertTrue(allowed({}, Path("/tmp/repo-p/sub"), "R-GIT", "git push"))
        self.assertFalse(allowed({}, Path("/tmp/other"), "R-GIT", "git push"))
        self.assertTrue(allowed({}, Path("/tmp/other"), "R-LOCK", "x"))
        self.ok("rules.setSwitch", rule="R-LOCK", enabled=True)
        self.assertFalse(allowed({}, Path("/tmp/other"), "R-LOCK", "x"))
        self.assertFalse(self.call("rules.setSwitch", rule="R-NOPE", enabled=False)["ok"])

    def test_config_save_keeps_unchanged_formatting(self) -> None:
        config = json.loads(RULE_SETS)
        self.ok("config.save", config=config)
        self.assertEqual((self.root / "rule-sets/rule-sets.json").read_text(), RULE_SETS)
        config["assignments"][0]["sets"].append("global")
        config["sets"].append({"name": "backend", "description": "BE"})
        self.ok("config.save", config=config)
        text = (self.root / "rule-sets/rule-sets.json").read_text()
        self.assertIn('{ "name": "agent-core", "description": "core" },', text)
        self.assertIn('"sets": ["agent-core", "frontend", "global"]', text)
        self.assertEqual(json.loads(text), config)

    def test_config_validation_and_conflicts(self) -> None:
        bad = json.loads(RULE_SETS)
        bad["assignments"][0]["sets"] = ["missing"]
        self.assertEqual(self.call("config.save", config=bad)["error"]["code"], "invalid_config")
        stale = self.call("config.save", config=json.loads(RULE_SETS), expectedSha="0" * 64)
        self.assertEqual(stale["error"]["code"], "conflict")

    def test_rule_set_and_skill_lifecycle(self) -> None:
        self.ok("ruleSet.create", name="team", description="Team rules", extends="agent-core")
        self.assertTrue((self.root / "rule-sets/team/.ai/rules/TEAM-RULES.md").is_file())
        self.ok("doc.create", set="team", name="EXTRA.md", location="rules")
        self.assertEqual(self.call("skill.create", set="team", name="x", description="nope")["error"]["code"],
                         "invalid_skill")
        self.ok("skill.create", set="team", name="new-skill", description="Use when testing: create it")
        catalog = json.loads((self.root / "rule-sets/skill-catalog.json").read_text())
        self.assertEqual(catalog["skills"]["new-skill"], {"origin": "team", "defaultMode": "name-only"})
        self.ok("skill.move", name="new-skill", **{"from": "team", "to": "frontend"})
        self.assertTrue((self.root / "rule-sets/frontend/skills/new-skill/SKILL.md").is_file())
        self.assertEqual(self.call("ruleSet.delete", name="frontend")["error"]["code"], "in_use")
        self.ok("skill.delete", name="demo", set="frontend")
        catalog = json.loads((self.root / "rule-sets/skill-catalog.json").read_text())
        self.assertNotIn("demo", catalog["skills"])
        self.assertEqual(catalog["globalCore"], [])
        self.assertEqual(catalog["groups"]["ui"]["skills"], [])
        self.ok("ruleSet.delete", name="team")
        self.assertFalse((self.root / "rule-sets/team").exists())

    def test_paths_stay_inside_the_checkout(self) -> None:
        for bad in ("../x", "/etc/passwd", ".git/config", ".orca-app/bin/x", ""):
            self.assertEqual(self.call("file.read", path=bad)["error"]["code"], "invalid_path", bad)
        self.ok("file.write", path="rule-sets/frontend/NOTES.md", content="hi\n")
        self.assertEqual(self.ok("file.read", path="rule-sets/frontend/NOTES.md")["content"], "hi\n")
        stale = self.call("file.write", path="rule-sets/frontend/NOTES.md", content="x", expectedSha="0" * 64)
        self.assertEqual(stale["error"]["code"], "conflict")

    def test_setup_arguments_are_whitelisted(self) -> None:
        argv = helper.setup_argv(self.root, {"action": "install", "scope": "global", "clients": ["claude"]})
        self.assertEqual(argv[2:], ["install", "--global", "--clients", "claude"])
        argv = helper.setup_argv(self.root, {"action": "check", "scope": "repo", "repo": str(self.root)})
        self.assertEqual(argv[2:], ["check", "--repo", str(self.root)])
        for params in ({"action": "rm"}, {"action": "install", "scope": "global", "clients": ["x;rm"]},
                       {"action": "install", "scope": "repo", "repo": "relative"},
                       {"action": "uninstall", "scope": "installed-repos"}):
            with self.assertRaises(helper.HelperError):
                helper.setup_argv(self.root, params)

    def test_mailbox_round_trip(self) -> None:
        mailbox = self.root / helper.MAILBOX_NAME
        (mailbox / "inbox").mkdir(parents=True)
        rid = "1700000000000-0123456789abcdef"
        (mailbox / "inbox" / f"{rid}.json").write_text(json.dumps({"op": "version", "root": str(self.root)}))
        self.assertTrue(helper.process(mailbox, rid))
        self.assertFalse(helper.process(mailbox, rid))      # claimed once
        response = json.loads((mailbox / "outbox" / f"{rid}.json").read_text())
        self.assertTrue(response["ok"])
        self.assertEqual(response["result"]["helperVersion"], helper.HELPER_VERSION)
        self.assertFalse(helper.process(mailbox, "../../etc"))

    def test_unknown_root_and_op(self) -> None:
        self.assertEqual(helper.execute({"op": "status", "root": "/nonexistent"})["error"]["code"], "not_ai_setup")
        self.assertEqual(self.call("nope")["error"]["code"], "unknown_op")


if __name__ == "__main__":
    unittest.main()
