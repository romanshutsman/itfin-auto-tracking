#!/bin/bash
# Double-click in Finder: start the local status server (if needed) and open the dashboard.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
NODE="$(command -v node)"
PORT="${ITFIN_STATUS_PORT:-17340}"
URL="http://127.0.0.1:${PORT}"

if [[ ! -x "$NODE" || ! -f "$AUTO/status/status-server.mjs" ]]; then
  osascript -e 'display alert "ITFin status" message "Node or ~/.itfin-mcp/auto not found. Run the install steps in the README first." as critical'
  exit 1
fi

if ! curl -sf "${URL}/api/status" >/dev/null 2>&1; then
  NO_OPEN_BROWSER=1 nohup "$NODE" "$AUTO/status/status-server.mjs" >>"$AUTO/status/local-server.log" 2>&1 &
  disown
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    curl -sf "${URL}/api/status" >/dev/null 2>&1 && break
    sleep 0.4
  done
  if ! curl -sf "${URL}/api/status" >/dev/null 2>&1; then
    osascript -e 'display alert "ITFin status" message "Could not start the local server. See status/local-server.log"' as critical
    exit 1
  fi
fi

open "$URL"