#!/usr/bin/env python3
"""Test support for the app's render test: import an ai-setup folder into a throwaway Postgres store and print the
backend's `snapshot` response as JSON. Exits 3 when the PostgreSQL server binaries are missing (the caller skips).

    python3 -B host-helper/snapshot_fixture.py <ai-setup folder> <scratch folder> [<repo or worktree folder> ...]

The folders after the scratch folder are the snapshot's `paths` (what `coverage` scans besides the assignments).
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent


def _load(name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main(source: str, scratch: str, paths: list) -> int:
    pg_fixture = _load("pg_fixture")
    if not pg_fixture.available():
        return 3
    cluster = pg_fixture.Cluster().start()
    try:
        os.environ.update(cluster.env())
        os.environ["HOME"] = str(Path(scratch) / "home")
        helper = _load("aisetup_helper")
        helper.store_mod.migrate()
        backend = helper.default_backend_home()
        (backend / "bin").mkdir(parents=True, exist_ok=True)
        for name in ("aisetup_helper.py", "aisetup_store.py"):
            shutil.copy(HERE / name, backend / "bin" / name)
        imported = helper.execute({"id": "i", "op": "store.import", "params": {"path": source}, "root": str(backend)})
        if not imported["ok"]:
            print(json.dumps(imported))
            return 1
        request = {"id": "s", "op": "snapshot", "root": str(backend), "params": {"paths": paths}}
        print(json.dumps(helper.execute(request)))
        return 0
    finally:
        cluster.stop()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2], sys.argv[3:]))
