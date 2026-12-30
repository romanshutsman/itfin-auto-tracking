#!/bin/bash
# Builds ~/Applications/ITFin Status.app and pins it to the Dock.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
APP="$HOME/Applications/ITFin Status.app"
NODE_BIN="$(command -v node)"
NODE_DIR="$(dirname "$NODE_BIN")"
# GUI apps (Dock) do not load .zshrc; put Node on PATH for the app process.
GUI_PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:${NODE_DIR}"

mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>ITFin Status</string>
  <key>CFBundleIdentifier</key><string>com.itfin-mcp.status-launcher</string>
  <key>CFBundleName</key><string>ITFin Status</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.1</string>
  <key>CFBundleVersion</key><string>2</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSEnvironment</key>
  <dict>
    <key>PATH</key><string>${GUI_PATH}</string>
    <key>HOME</key><string>${HOME}</string>
  </dict>
</dict>
</plist>
PLIST
cat > "$APP/Contents/MacOS/ITFin Status" <<SH
#!/bin/bash
export PATH="${GUI_PATH}"
export HOME="${HOME}"
exec /bin/bash "${AUTO}/status/toggle.sh"
SH
chmod +x "$APP/Contents/MacOS/ITFin Status"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

chmod +x "$AUTO/status/toggle.sh" "$AUTO/status/lib.sh"

if command -v dockutil >/dev/null; then
  dockutil --find "ITFin Status" >/dev/null 2>&1 && dockutil --remove "ITFin Status" --no-restart || true
  dockutil --add "$APP" --no-restart
  killall Dock
  echo "Pinned ITFin Status to the Dock (Node: ${NODE_BIN})."
else
  echo "Installed $APP — brew install dockutil, then rerun to pin."
fi
echo "Click once to start, click again to stop."