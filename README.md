# itfin-auto-tracking

Fills your [ITFin](https://itfin.io) timesheet automatically on macOS.

- **Login without you:** renews the ITFin token in a hidden Chrome window, reusing your Microsoft "Stay signed in" session. No password is stored.
- **Daily entry:** every weekday at 17:00 it logs your hours on one ITFin project, with a 1–2 sentence comment written by a Cursor model from what you did that day: Azure Boards items you changed, pull requests you created, your git commits and your prompts in Cursor agent chats.

Days that already have hours, leave or holidays are skipped. If the Mac was off, the next run fills the empty workdays of the past week.

> **macOS only.** Windows is not supported: the ITFin client it relies on ([`itfin-mcp`](https://github.com/steven-tailor/itfin-mcp)) runs only on macOS and Linux, and the scripts use the macOS Keychain, `launchd` and macOS notifications. Linux is not supported yet either.

It works with ITFin workspaces that sign in with **Microsoft**.

## Requirements

- macOS with Google Chrome
- Node.js 22.13 or newer
- Azure CLI with the `azure-devops` extension, if your work items and pull requests are in Azure DevOps
- A Cursor account, for AI-written comments (optional: without it, comments list the work items and pull requests)

## Install

### 1. Install the ITFin client

[`itfin-mcp`](https://github.com/steven-tailor/itfin-mcp) talks to the ITFin API. Its own installer needs Claude Code or Codex, so install it by hand. Replace `acme` with your workspace name (`https://acme.itfin.io`):

```bash
mkdir -p ~/.itfin-mcp
npm install --prefix ~/.itfin-mcp --omit=dev itfin-mcp@latest
node ~/.itfin-mcp/node_modules/itfin-mcp/scripts/install-helpers.mjs write-config \
  ~/.itfin-mcp/config.json "https://acme.itfin.io" chrome 10:00 \
  "$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')" yes
```

Add the `itfin` command:

```bash
mkdir -p ~/.local/bin
cat > ~/.local/bin/itfin <<EOF
#!/bin/sh
# itfin-mcp CLI wrapper, written by npx itfin-mcp install.
ITFIN_CONFIG="\${ITFIN_CONFIG:-$HOME/.itfin-mcp/config.json}" exec "$(command -v node)" "$HOME/.itfin-mcp/node_modules/itfin-mcp/dist/index.js" cli "\$@"
EOF
chmod +x ~/.local/bin/itfin
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

### 2. Get this repo

It must live in `~/.itfin-mcp/auto`:

```bash
git clone https://github.com/romanshutsman/itfin-auto-tracking.git ~/.itfin-mcp/auto
cd ~/.itfin-mcp/auto
npm install
cp config.example.json config.local.json
```

### 3. Sign in to ITFin once

```bash
node ~/.itfin-mcp/auto/autologin.mjs --interactive
```

A Chrome window opens and clicks "Continue with Microsoft". Sign in with the Microsoft account you use for ITFin, and answer **Yes** to "Stay signed in?". The window closes by itself when the token is saved. From now on renewals run without a window.

Check it with `itfin auth-status`.

### 4. Fill in `config.local.json`

This file is git-ignored; keep your personal and client details here.

| Key | What to put |
|---|---|
| `azureDevOps.organization`, `azureDevOps.project` | Where your work items and pull requests live, e.g. `https://dev.azure.com/acme` and `my-project` |
| `gitAuthor` | Part of your git author name; commits are matched on it |
| `reposRoot` | Folder with your local repos (searched 4 levels deep) |
| `workProjectName` | Short project name used in comments, e.g. `Checkout` |
| `itfin.clientAgreementId`, `itfin.projectName` | The ITFin project to log to. Run `itfin list-projects --date $(date +%F)` and copy `clientAgreementId` and `projectName` |
| `itfin.minutesPerDay` | Minutes per workday, e.g. `480` for 8 hours |
| `commentExamples` | Two or three of your past comments; the model copies their style |

### 5. Sign in to Azure DevOps and Cursor

```bash
brew install azure-cli
az extension add --name azure-devops
az login
node ~/.itfin-mcp/auto/cursor-login.mjs
```

`cursor-login.mjs` opens the browser to approve a Cursor API key for 90 days. You get a reminder a week before it expires; run it again then.

### 6. Try it

```bash
cd ~/.itfin-mcp/auto
node activity.mjs $(date +%F)            # what was collected today
node daily.mjs --date $(date +%F) --dry-run   # the comment it would log
```

### 7. Schedule it

```bash
NODE="$(command -v node)"; AUTO="$HOME/.itfin-mcp/auto"
TOOLS_PATH="$(dirname "$(command -v az)"):$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"

cat > ~/Library/LaunchAgents/com.itfin-mcp.autologin.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.itfin-mcp.autologin</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$AUTO/autologin.mjs</string><string>--if-expiring</string><string>48</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>7200</integer>
  <key>StandardOutPath</key><string>$AUTO/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$AUTO/launchd.err.log</string>
</dict>
</plist>
EOF

cat > ~/Library/LaunchAgents/com.itfin-mcp.daily.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.itfin-mcp.daily</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$AUTO/daily.mjs</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$TOOLS_PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StartCalendarInterval</key>
  <array>
$(for d in 1 2 3 4 5; do echo "    <dict><key>Weekday</key><integer>$d</integer><key>Hour</key><integer>17</integer><key>Minute</key><integer>0</integer></dict>"; done)
  </array>
  <key>StandardOutPath</key><string>$AUTO/launchd.daily.out.log</string>
  <key>StandardErrorPath</key><string>$AUTO/launchd.daily.err.log</string>
</dict>
</plist>
EOF

launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.itfin-mcp.autologin.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.itfin-mcp.daily.plist
```

The token check runs every 2 hours and renews it when less than 48 hours are left. The daily job runs Monday–Friday at 17:00 and at login; it logs today only from 17:00 local time onward. Edit `Hour` in the plist to change the time. The schedules use the current Node path, so redo this step if you switch Node versions.

## Local status page

**Easiest:** click **ITFin Status** in the **Dock** (or double-click **`Open ITFin Status.command`** on the Desktop). It starts the local server if needed and opens [http://127.0.0.1:17340](http://127.0.0.1:17340). A plain `.html` file cannot start Node — use the Dock app or `.command` instead.

**Stop the server**

- **Dock:** while **ITFin Status** is running (dot under the icon), **right-click → Quit** stops the server.
- **Dock / Finder click** when already running: dialog **Stop server** / **Open dashboard**.
- **Finder:** right-click **`ITFin Status.app`** in Applications → **Services** → **Stop ITFin Status Server** (enable in *System Settings → Keyboard → Shortcuts → Services* if it is hidden).
- Desktop: **`Stop ITFin Status.command`**.

Reinstall Dock icon + Finder service after an update: `bash ~/.itfin-mcp/auto/status/install-dock-app.sh`

Or from Terminal (foreground server, Ctrl+C to stop):

```bash
cd ~/.itfin-mcp/auto
npm run status
```

**Refresh** only reads the Keychain token and log files — no ITFin website login. Use **Probe** buttons only when you want to test Microsoft sign-in / MFA.

## Day to day

Nothing, unless a notification asks:

- **"Microsoft wants you to sign in again"**: your company's policy asked for MFA. Run `node ~/.itfin-mcp/auto/autologin.mjs --interactive`.
- **"Cursor sign-in … expires soon"**: run `node ~/.itfin-mcp/auto/cursor-login.mjs`.

Each logged day also shows a notification with the comment. Edit entries in ITFin while the day is still open.

Logs are in `~/.itfin-mcp/auto/`: `daily.log`, `autologin.log` and `launchd.*.log`.

## Where things are stored

| What | Where |
|---|---|
| ITFin token | macOS Keychain, item `itfin-mcp` |
| Microsoft session for ITFin | Private Chrome profile in `~/Library/Application Support/itfin-mcp/browser-profile` |
| Cursor API key | `~/.cursor/sdk/auth.json` |
| Your settings | `config.local.json` (git-ignored) |

Chat prompts that look like personal data or secrets (emails, long numbers, passwords, tokens) are dropped before they reach the model, and a comment containing them is not logged.

## Pause or uninstall

```bash
launchctl bootout gui/$(id -u)/com.itfin-mcp.daily
launchctl bootout gui/$(id -u)/com.itfin-mcp.autologin
```

To uninstall, also delete the two plists in `~/Library/LaunchAgents`, `~/.itfin-mcp`, `~/.local/bin/itfin` and the Chrome profile folder above, and remove the `itfin-mcp` item from Keychain Access.

## Disclaimer

Unofficial; not made or endorsed by ITFin. It uses the same API your account already uses in the ITFin web app. Check that automated time entry is allowed in your company, and review what gets logged.
