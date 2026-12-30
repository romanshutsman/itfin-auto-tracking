# Shared helpers for ITFin Status launchers (source from bash scripts).
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
PORT="${ITFIN_STATUS_PORT:-17340}"
URL="http://127.0.0.1:${PORT}"
LOG="$AUTO/status/local-server.log"

resolve_node() {
  local n
  n="$(command -v node 2>/dev/null)" && [[ -x "$n" ]] && { echo "$n"; return; }
  for n in /opt/homebrew/bin/node /usr/local/bin/node; do
    [[ -x "$n" ]] && { echo "$n"; return; }
  done
  for n in "$HOME/.nvm/versions/node/"*/bin/node; do
    [[ -x "$n" ]] && { echo "$n"; return; }
  done
  return 1
}

NODE="$(resolve_node || true)"

server_up() {
  /usr/bin/curl -sf "${URL}/api/status" >/dev/null 2>&1
}

stop_server() {
  local pid
  while read -r pid; do
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  done < <(lsof -ti "tcp:${PORT}" 2>/dev/null || true)
  sleep 0.2
  while read -r pid; do
    [[ -n "$pid" ]] && kill -9 "$pid" 2>/dev/null || true
  done < <(lsof -ti "tcp:${PORT}" 2>/dev/null || true)
  pkill -f "status/status-server.mjs" 2>/dev/null || true
}

start_server_background() {
  NODE="$(resolve_node)" || {
    osascript -e 'display alert "ITFin status" message "Node.js was not found. Install Node 22+ or fix PATH for GUI apps."' as critical
    return 1
  }
  if [[ ! -f "$AUTO/status/status-server.mjs" ]]; then
    osascript -e 'display alert "ITFin status" message "~/.itfin-mcp/auto not found."' as critical
    return 1
  fi
  NO_OPEN_BROWSER=1 nohup "$NODE" "$AUTO/status/status-server.mjs" >>"$LOG" 2>&1 &
  disown
  for _ in 1 2 3 4 5 6 7 8 9 10 12 15; do
    server_up && return 0
    sleep 0.4
  done
  return 1
}