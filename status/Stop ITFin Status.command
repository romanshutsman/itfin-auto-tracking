#!/bin/bash
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
# shellcheck source=lib.sh
source "$AUTO/status/lib.sh"
stop_server
osascript -e 'display notification "Server stopped." with title "ITFin Status"' 2>/dev/null || true