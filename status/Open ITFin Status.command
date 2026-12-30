#!/bin/bash
# Double-click or Dock app: start/stop the local status server and open the dashboard.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
NODE="$(command -v node)"
PORT="${ITFIN_STATUS_PORT:-17340}"
URL="http://127.0.0.1:${PORT}"
LOG="$AUTO/status/local-server.log"

server_up() {
  curl -sf "${URL}/api/status" >/dev/null 2>&1
}

stop_server() {
  local pids
  pids="$(lsof -ti "tcp:${PORT}" 2>/dev/null || true)"
  if [[ -z "$pids" ]]; then
    pids="$(pgrep -f "status/status-server.mjs" 2>/dev/null || true)"
  fi
  if [[ -z "$pids" ]]; then
    osascript -e 'display notification "Status server was not running." with title "ITFin Status"'
    return 0
  fi
  kill $pids 2>/dev/null || true
  sleep 0.3
  osascript -e 'display notification "Status server stopped." with title "ITFin Status"'
}

start_server() {
  if [[ ! -x "$NODE" || ! -f "$AUTO/status/status-server.mjs" ]]; then
    osascript -e 'display alert "ITFin status" message "Node or ~/.itfin-mcp/auto not found. Run the install steps in the README first." as critical'
    exit 1
  fi
  NO_OPEN_BROWSER=1 nohup "$NODE" "$AUTO/status/status-server.mjs" >>"$LOG" 2>&1 &
  disown
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    server_up && return 0
    sleep 0.4
  done
  osascript -e 'display alert "ITFin status" message "Could not start the local server. See status/local-server.log"' as critical
  exit 1
}

if [[ "${1:-}" == "--stop" ]]; then
  stop_server
  exit 0
fi

if server_up; then
  choice="$(osascript <<'APPLE' 2>/dev/null || echo "Open"
button returned of (display dialog "ITFin status server is already running." buttons {"Stop server", "Open dashboard", "Cancel"} default button "Open dashboard" with title "ITFin Status")
APPLE
)"
  case "$choice" in
    "Stop server") stop_server ;;
    "Open dashboard") open "$URL" ;;
    *) exit 0 ;;
  esac
else
  start_server
  open "$URL"
fi