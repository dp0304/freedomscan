#!/usr/bin/env bash
# Serialize dependency installs between agents/processes working in this repo
# at the same time (one shared pnpm-lock.yaml + hoisted node_modules).
#
# Usage (from anywhere in the repo):
#   scripts/locked.sh pnpm --filter @freedomscan/core add some-lib
#   ../../scripts/locked.sh npx expo install expo-camera     # runs in the caller's cwd
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCK="$ROOT/.install.lock"
waited=0
until mkdir "$LOCK" 2>/dev/null; do
  if [ -d "$LOCK" ]; then
    mtime=$(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || echo 0)
    if [ $(( $(date +%s) - mtime )) -gt 900 ]; then
      echo "[locked.sh] removing stale lock (>15 min)" >&2
      rmdir "$LOCK" 2>/dev/null || true
      continue
    fi
  fi
  sleep 2
  waited=$((waited + 2))
  if [ $((waited % 30)) -eq 0 ]; then echo "[locked.sh] waiting for install lock (${waited}s)..." >&2; fi
done
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT INT TERM
"$@"
