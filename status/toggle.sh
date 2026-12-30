#!/bin/bash
# One click: start server + open dashboard. Next click: stop server.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
# shellcheck source=lib.sh
source "$AUTO/status/lib.sh"

notify() {
  osascript -e "display notification \"$1\" with title \"ITFin Status\"" 2>/dev/null || true
}

if server_up; then
  stop_server
  notify "Server stopped."
else
  start_server_background || {
    osascript -e 'display alert "ITFin status" message "Could not start. See status/local-server.log"' as critical
    exit 1
  }
  /usr/bin/open "$URL"
  notify "Server started. Dashboard opened."
fi