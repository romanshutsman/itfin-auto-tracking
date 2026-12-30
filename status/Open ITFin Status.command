#!/bin/bash
set -euo pipefail
# shellcheck source=lib.sh
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

if [[ "${1:-}" == "--stop" ]]; then
  stop_server
  osascript -e 'display notification "Status server stopped." with title "ITFin Status"' 2>/dev/null || true
  exit 0
fi

if server_up; then
  choice="$(osascript <<'APPLE' 2>/dev/null || echo "Open dashboard"
button returned of (display dialog "ITFin status server is already running." buttons {"Stop server", "Open dashboard", "Cancel"} default button "Open dashboard" with title "ITFin Status")
APPLE
)"
  case "$choice" in
    "Stop server") stop_server; osascript -e 'display notification "Status server stopped." with title "ITFin Status"' ;;
    "Open dashboard") open "$URL" ;;
  esac
  exit 0
fi

start_server_background || {
  osascript -e 'display alert "ITFin status" message "Could not start. See status/local-server.log"' as critical
  exit 1
}
open "$URL"