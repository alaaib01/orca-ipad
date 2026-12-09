"""A throwaway PostgreSQL cluster for the backend tests: initdb in a temp folder, Unix socket only, trust auth.

It mirrors the agent store's layout (database orca_agent_store, schema agent_store, login role orca_app, a separate
owner role that runs the migration), so the tests exercise the real SQL and grants without touching the host's
database. Needs the PostgreSQL server binaries (initdb, pg_ctl); `available()` says whether they are installed.
"""
from __future__ import annotations

import importlib.util
import os
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path
from typing import Dict, Optional

OWNER = "aisetup_owner"
SEARCH = ("/opt/homebrew/bin", "/usr/local/bin", "/usr/lib/postgresql/18/bin", "/usr/lib/postgresql/17/bin",
          "/usr/lib/postgresql/16/bin")


def _binary(name: str) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    for folder in SEARCH:
        if Path(folder, name).is_file():
            return str(Path(folder, name))
    return None


def available() -> bool:
    return all(_binary(n) for n in ("initdb", "pg_ctl", "psql"))


class Cluster:
    def __init__(self) -> None:
        self.tmp = tempfile.mkdtemp(prefix="pg")
        self.data = Path(self.tmp) / "data"
        self.socket_dir = Path(self.tmp)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = str(probe.getsockname()[1])
        self.credentials = Path(self.tmp) / "credentials.env"

    def start(self) -> "Cluster":
        run([_binary("initdb"), "-D", str(self.data), "-U", OWNER, "--auth=trust", "-E", "UTF8", "--no-instructions"])
        run([_binary("pg_ctl"), "-D", str(self.data), "-l", str(Path(self.tmp) / "log"), "-w", "start", "-o",
             f"-k {self.socket_dir} -p {self.port} -c listen_addresses=''"])
        try:
            self.psql("postgres", "create role orca_app login password 'x';")
            self.psql("postgres", "create database orca_agent_store;")
            self.psql("orca_agent_store", "create schema agent_store; grant usage on schema agent_store to orca_app;")
            self.credentials.write_text("ORCA_APP_PASSWORD=x\n")
            os.chmod(self.credentials, 0o600)
        except Exception:
            self.stop()
            raise
        return self

    def env(self) -> Dict[str, str]:
        return {"ORCA_UTIL_PGHOST": str(self.socket_dir), "ORCA_UTIL_PGPORT": self.port,
                "ORCA_UTIL_CREDENTIALS": str(self.credentials), "ORCA_UTIL_MIGRATE_USER": OWNER,
                "ORCA_UTIL_PSQL": _binary("psql") or "psql"}

    def reset(self) -> None:
        """Drop every ai_setup table (the next test migrates afresh)."""
        self.psql("orca_agent_store", "drop table if exists agent_store.ai_setup_releases, agent_store.ai_setup_draft,"
                  " agent_store.ai_setup_blobs, agent_store.ai_setup_state cascade;")

    def psql(self, database: str, script: str) -> str:
        done = run([_binary("psql"), "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", str(self.socket_dir),
                    "-p", self.port, "-U", OWNER, "-d", database, "-c", script])
        return done.stdout

    def stop(self) -> None:
        subprocess.run([_binary("pg_ctl"), "-D", str(self.data), "-m", "immediate", "stop"], capture_output=True,
                       check=False)
        shutil.rmtree(self.tmp, ignore_errors=True)


def serve() -> int:
    """CLI for other test runners: start a cluster, migrate the ai_setup tables, print one JSON line with the env to
    use, then keep it running until stdin closes."""
    import json
    import sys

    if not available():
        print(json.dumps({"available": False}), flush=True)
        return 3
    cluster = Cluster().start()
    try:
        env = cluster.env()
        os.environ.update(env)
        spec = importlib.util.spec_from_file_location("aisetup_store", Path(__file__).with_name("aisetup_store.py"))
        assert spec and spec.loader
        store = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(store)
        store.migrate()
        print(json.dumps({"available": True, "env": env, "location": store.location()}), flush=True)
        sys.stdin.read()
        return 0
    finally:
        cluster.stop()


def run(argv: list) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    done = subprocess.run(argv, capture_output=True, text=True, env=env, check=False)
    if done.returncode != 0:
        raise RuntimeError(f"{Path(argv[0]).name} failed: {done.stderr.strip()[-500:]}")
    return done


if __name__ == "__main__":
    import sys

    sys.exit(serve() if sys.argv[1:] == ["serve"] else 2)
