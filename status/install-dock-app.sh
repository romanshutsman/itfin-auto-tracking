#!/bin/bash
# Builds ~/Applications/ITFin Status.app, pins it to the Dock, installs Finder "Stop" quick service.
set -euo pipefail
AUTO="${ITFIN_AUTO_DIR:-$HOME/.itfin-mcp/auto}"
APP="$HOME/Applications/ITFin Status.app"
SERVICE_DIR="$HOME/Library/Services/Stop ITFin Status.workflow"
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
exec /bin/bash "$AUTO/status/dock-app.sh"
SH
chmod +x "$APP/Contents/MacOS/ITFin Status"

# Finder: right-click ITFin Status.app → Services → Stop ITFin Status Server
mkdir -p "$SERVICE_DIR/Contents"
cat > "$SERVICE_DIR/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.itfin-mcp.stop-status-service</string>
  <key>CFBundleName</key><string>Stop ITFin Status Server</string>
  <key>CFBundlePackageType</key><string>com.apple.automator-services</string>
  <key>NSServices</key>
  <array>
    <dict>
      <key>NSMenuItem</key><dict><key>default</key><string>Stop ITFin Status Server</string></dict>
      <key>NSMessage</key><string>runWorkflowAsService</string>
      <key>NSSendFile</key><string>public.data</string>
    </dict>
  </array>
</dict>
</plist>
PLIST
cat > "$SERVICE_DIR/Contents/document.wflow" <<'WFLOW'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AMApplicationBuild</key><string>530</string>
  <key>AMApplicationVersion</key><string>2.10</string>
  <key>AMDocumentVersion</key><string>2</string>
  <key>actions</key>
  <array>
    <dict>
      <key>action</key>
      <dict>
        <key>AMAccepts</key>
        <dict>
          <key>Container</key><string>List</string>
          <key>Optional</key><true/>
          <key>Types</key>
          <array><string>com.apple.cocoa.path</string></array>
        </dict>
        <key>AMActionVersion</key><string>2.0.3</string>
        <key>AMApplication</key>
        <array><string>Automator</string></array>
        <key>AMParameterProperties</key>
        <dict>
          <key>COMMAND_STRING</key><dict/>
          <key>CheckedForUserDefaultShell</key><dict/>
          <key>inputMethod</key><dict/>
          <key>shell</key><dict/>
          <key>source</key><dict/>
        </dict>
        <key>AMProvides</key>
        <dict>
          <key>Container</key><string>List</string>
          <key>Types</key>
          <array><string>com.apple.cocoa.path</string></array>
        </dict>
        <key>ActionBundlePath</key>
        <string>/System/Library/Automator/Run Shell Script.action</string>
        <key>ActionName</key>
        <string>Run Shell Script</string>
        <key>ActionParameters</key>
        <dict>
          <key>COMMAND_STRING</key>
          <string>/bin/bash "$HOME/.itfin-mcp/auto/status/Open ITFin Status.command" --stop</string>
          <key>CheckedForUserDefaultShell</key><true/>
          <key>inputMethod</key><integer>1</integer>
          <key>shell</key><string>/bin/bash</string>
          <key>source</key><string></string>
        </dict>
        <key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
        <key>CFBundleVersion</key><string>2.0.3</string>
        <key>canShowWhenRun</key><false/>
        <key>isViewVisible</key><integer>0</integer>
        <key>location</key><string>0.000000:0.000000</string>
        <key>nestedActions</key><array/>
        <key>uuid</key><string>7E8F7E8F-7E8F-7E8F-7E8F-7E8F7E8F7E8F</string>
      </dict>
    </dict>
  </array>
  <key>connectors</key><dict/>
  <key>workflowType</key><string>Service</string>
</dict>
</plist>
WFLOW
plutil -lint "$SERVICE_DIR/Contents/document.wflow" >/dev/null

chmod +x "$AUTO/status/dock-app.sh" "$AUTO/status/lib.sh"

if command -v dockutil >/dev/null; then
  dockutil --find "ITFin Status" >/dev/null 2>&1 && dockutil --remove "ITFin Status" --no-restart || true
  dockutil --add "$APP" --no-restart
  killall Dock
  echo "Pinned ITFin Status to the Dock."
else
  echo "Installed $APP — brew install dockutil, then rerun to pin to the Dock."
fi
echo "Installed Finder service: right-click ITFin Status.app → Services → Stop ITFin Status Server"
echo "While the server runs, Dock icon stays active: right-click → Quit also stops the server."