#!/bin/bash
# ITFin Status.app entry: stays running while the server is up so Dock → Quit stops the server.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
# shellcheck source=lib.sh
source "$AUTO/status/lib.sh"

SERVER_PID=""

cleanup() {
  stop_server
  osascript -e 'display notification "Status server stopped." with title "ITFin Status"' 2>/dev/null || true
  exit 0
}
trap cleanup SIGTERM SIGINT SIGHUP

if server_up; then
  choice="$(osascript <<'APPLE' 2>/dev/null || echo "Open dashboard"
button returned of (display dialog "ITFin status server is already running." buttons {"Stop server", "Open dashboard", "Cancel"} default button "Open dashboard" with title "ITFin Status")
APPLE
)"
  case "$choice" in
    "Stop server") cleanup ;;
    "Open dashboard") open "$URL" ;;
    *) exit 0 ;;
  esac
  while server_up; do sleep 2; done
  exit 0
fi

SERVER_PID="$(start_server_foreground)"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  server_up && break
  sleep 0.4
done
server_up || {
  osascript -e 'display alert "ITFin status" message "Could not start. See status/local-server.log"' as critical
  exit 1
}
open "$URL"
wait "$SERVER_PID" 2>/dev/null || while server_up; do sleep 2; done