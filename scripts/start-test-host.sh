#!/usr/bin/env bash
set -euo pipefail

ORCA_NEW_DIR="${ORCA_NEW_DIR:-/Volumes/dev/orca-new}"
ORCAD_DIR="$ORCA_NEW_DIR/out/orcad"
PORT="${ORCA_TEST_PORT:-16768}"
BIND="${ORCA_TEST_BIND:-127.0.0.1}"
DATA_DIR="${ORCA_TEST_DATA_DIR:-$(mktemp -d /tmp/orca-ipad-test-host.XXXXXX)}"

if [ ! -f "$ORCAD_DIR/orcad.js" ]; then
  echo "Error: $ORCAD_DIR/orcad.js not found. Build orcad in $ORCA_NEW_DIR first." >&2
  exit 1
fi

echo "[start-test-host] Starting orcad from $ORCAD_DIR" >&2
echo "[start-test-host] Bind: $BIND:$PORT" >&2
echo "[start-test-host] ORCA_USER_DATA: $DATA_DIR" >&2

exec env ORCA_USER_DATA="$DATA_DIR" node "$ORCAD_DIR/orcad.js" \
  --bind "$BIND" \
  --port "$PORT" \
  --json
