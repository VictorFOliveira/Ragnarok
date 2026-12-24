#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Local Codespaces development only. Never make the port public with this account.
umask 077
dir="$PWD/data/demo"
mkdir -p "$dir"
if [ ! -s "$dir/agent-token" ]; then
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" > "$dir/agent-token"
fi
token="$(cat "$dir/agent-token")"
port=8080
secure=false
if [ "${CODESPACES:-}" = "true" ]; then secure=true; fi

is_running() {
  local file="$1" cmd="$2" pid
  [ -f "$file" ] || return 1
  pid="$(cat "$file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  # Avoid mistaking a reused PID for one of our own Node processes.
  grep -aq "$cmd" "/proc/$pid/cmdline" 2>/dev/null
}
if ! is_running "$dir/portal.pid" 'portal/server.mjs'; then
  if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
    echo "A porta $port já está ocupada. Pare a instância anterior antes de iniciar a demonstração."
    exit 1
  fi
  nohup env NODE_ENV=development HOST=127.0.0.1 PORT="$port" DB_PATH="$dir/portal.sqlite" ADMIN_DEMO_MODE=true ADMIN_USER=admin ADMIN_PASSWORD=admin AGENT_TOKEN="$token" COOKIE_SECURE="$secure" PLAYER_REGISTRATION_ENABLED=true node portal/server.mjs > "$dir/portal.log" 2>&1 < /dev/null &
  echo "$!" > "$dir/portal.pid"
fi
ready=false
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.25
done
if [ "$ready" != true ]; then echo "Portal não iniciou. Consulte data/demo/portal.log."; exit 1; fi
if ! is_running "$dir/worker.pid" 'agent-worker/worker.mjs'; then
  nohup env PORTAL_URL="http://127.0.0.1:$port" AGENT_TOKEN="$token" AGENT_POLL_MS=5000 WORKER_ID=codespaces-qa node agent-worker/worker.mjs > "$dir/worker.log" 2>&1 < /dev/null &
  echo "$!" > "$dir/worker.pid"
fi
echo "Portal de demonstração: http://127.0.0.1:$port"
echo "Usuário: admin | Senha: admin (somente neste ambiente privado)"
echo "No Codespaces, confirme que a visibilidade da porta 8080 é Private."
