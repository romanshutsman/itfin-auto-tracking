#!/bin/bash
# Builds ~/Applications/ITFin Status.app and pins it to the Dock (requires dockutil: brew install dockutil).
set -euo pipefail
APP="$HOME/Applications/ITFin Status.app"
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>ITFin Status</string>
  <key>CFBundleIdentifier</key><string>com.itfin-mcp.status-launcher</string>
  <key>CFBundleName</key><string>ITFin Status</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
</dict>
</plist>
PLIST
cat > "$APP/Contents/MacOS/ITFin Status" <<SH
#!/bin/bash
exec /bin/bash "$AUTO/status/Open ITFin Status.command"
SH
chmod +x "$APP/Contents/MacOS/ITFin Status"
if command -v dockutil >/dev/null; then
  dockutil --find "ITFin Status" >/dev/null 2>&1 && dockutil --remove "ITFin Status" --no-restart || true
  dockutil --add "$APP" --no-restart
  killall Dock
  echo "Pinned ITFin Status to the Dock."
else
  echo "Installed $APP — install dockutil (brew install dockutil) and run this script again to pin to the Dock."
  open -R "$APP"
fi