#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for item in 'worker:agent-worker/worker.mjs' 'portal:portal/server.mjs'; do
  name="${item%%:*}"
  cmd="${item#*:}"
  file="data/demo/$name.pid"
  if [ -f "$file" ]; then
    pid="$(cat "$file")"
    if [[ "$pid" =~ ^[0-9]+$ ]] && grep -aq "$cmd" "/proc/$pid/cmdline" 2>/dev/null; then kill "$pid" 2>/dev/null || true; fi
    rm -f "$file"
  fi
done
echo "Demonstração encerrada. Os dados permanecem em data/demo."
