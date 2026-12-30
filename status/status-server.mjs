#!/usr/bin/env node
// Local status dashboard — no ITFin login on refresh; reads token state, launchd and logs only.
//   node status/status-server.mjs
//   open http://127.0.0.1:17340

import { execFile } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const AUTO = join(HERE, "..");
const PUBLIC = join(HERE, "public");
const PORT = Number(process.env.ITFIN_STATUS_PORT) || 17340;
const HOST = "127.0.0.1";
const ITFIN = join(homedir(), ".local", "bin", "itfin");
const UID = process.getuid?.() ?? 501;

async function launchd(label) {
  try {
    const { stdout } = await run("launchctl", ["print", `gui/${UID}/${label}`]);
    const state = stdout.match(/^\tstate = (.+)$/m)?.[1];
    const lastExit = stdout.match(/last exit code = (\d+)/)?.[1];
    const paths = [...stdout.matchAll(/program = (.+)/g)].map((m) => m[1]);
    return { loaded: true, state, lastExit: lastExit ? Number(lastExit) : undefined, program: paths[0] };
  } catch {
    return { loaded: false };
  }
}

function tailFile(path, lines = 12) {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  return text.trim().split("\n").slice(-lines);
}

function parseAutologinHints(logLines) {
  const joined = logLines.join("\n");
  const lastMfa = [...logLines].reverse().find((l) => /password or MFA|MFA/i.test(l));
  const lastRenew = [...logLines].reverse().find((l) => /renewed token/i.test(l));
  const lastFail = [...logLines].reverse().find((l) => /failed:/i.test(l));
  return {
    mfaLikelyNeeded: Boolean(lastMfa && (!lastRenew || logLines.indexOf(lastMfa) > logLines.lastIndexOf(lastRenew))),
    lastMfaLine: lastMfa,
    lastRenewLine: lastRenew,
    lastFailLine: lastFail,
    recentMfaMention: /password or MFA/i.test(joined),
  };
}

async function itfinAuth() {
  try {
    const { stdout } = await run(ITFIN, ["auth-status"]);
    return JSON.parse(stdout);
  } catch (err) {
    return { valid: false, error: err.stderr?.trim() || err.message };
  }
}

async function cursorAuth() {
  try {
    const { Cursor } = await import("@cursor/sdk");
    return await Cursor.auth.status();
  } catch (err) {
    return { status: "error", message: err.message };
  }
}

async function weekEntries() {
  try {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: tz() });
    const from = new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
    const { stdout } = await run(ITFIN, ["get-entries", "--from", from, "--to", today]);
    const { days } = JSON.parse(stdout);
    return days.map((d) => ({
      date: d.date,
      status: d.status,
      hours: d.totalMinutes / 60,
      weekend: d.isWeekend,
      holiday: d.isHoliday,
      comment: d.entries[0]?.comment?.trim().slice(0, 120),
    }));
  } catch {
    return null;
  }
}

function tz() {
  try {
    return JSON.parse(readFileSync(join(homedir(), ".itfin-mcp", "config.json"), "utf8")).timezone;
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}

function hoursUntil(iso) {
  if (!iso) return undefined;
  return (Date.parse(iso) - Date.now()) / 3_600_000;
}

async function collectStatus() {
  const [itfin, cursor, dailyJob, autoJob] = await Promise.all([
    itfinAuth(),
    cursorAuth(),
    launchd("com.itfin-mcp.daily"),
    launchd("com.itfin-mcp.autologin"),
  ]);
  const autologinLog = tailFile(join(AUTO, "autologin.log"));
  const dailyLog = tailFile(join(AUTO, "daily.log"));
  const loginHints = parseAutologinHints(autologinLog);
  const workspace = existsSync(join(homedir(), ".itfin-mcp", "config.json"))
    ? JSON.parse(readFileSync(join(homedir(), ".itfin-mcp", "config.json"), "utf8")).url
    : undefined;

  let overall = "ok";
  if (!itfin.valid) overall = "error";
  else if (hoursUntil(itfin.expiresAt) < 48 || loginHints.mfaLikelyNeeded) overall = "warn";
  if (cursor.status !== "logged-in") overall = overall === "error" ? "error" : "warn";

  return {
    at: new Date().toISOString(),
    timezone: tz(),
    overall,
    workspace,
    itfin: {
      ...itfin,
      hoursUntilExpiry: hoursUntil(itfin.expiresAt),
    },
    cursor: {
      ...cursor,
      hoursUntilExpiry: cursor.status === "logged-in" ? hoursUntil(cursor.apiKeyExpiresAtMs) : undefined,
    },
    schedulers: {
      daily: { label: "com.itfin-mcp.daily", schedule: "Mon–Fri 17:00", ...dailyJob },
      autologin: { label: "com.itfin-mcp.autologin", schedule: "Every 2h + at login", ...autoJob },
    },
    microsoft: {
      chromeProfile: join(homedir(), "Library/Application Support/itfin-mcp/browser-profile"),
      profileExists: existsSync(join(homedir(), "Library/Application Support/itfin-mcp/browser-profile")),
      ...loginHints,
      note: "Headless renewal reuses Stay signed in. If the log shows password or MFA, run: node autologin.mjs --interactive",
    },
    logs: { autologin: autologinLog, daily: dailyLog },
    timesheet: await weekEntries(),
    checks: {
      configLocal: existsSync(join(AUTO, "config.local.json")),
      itfinCli: existsSync(ITFIN),
    },
  };
}

function mime(path) {
  if (path.endsWith(".css")) return "text/css";
  if (path.endsWith(".js")) return "text/javascript";
  return "text/html";
}

const server = createServer(async (req, res) => {
  try {
    if (req.url === "/api/status") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(await collectStatus()));
      return;
    }
    if (req.method === "POST" && req.url === "/api/probe-autologin") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const interactive = JSON.parse(body || "{}").interactive === true;
      const child = execFile(process.execPath, [join(AUTO, "autologin.mjs"), ...(interactive ? ["--interactive"] : [])]);
      res.writeHead(202, { "content-type": "application/json" });
      res.end(JSON.stringify({ started: true, mode: interactive ? "interactive" : "headless" }));
      child.unref();
      return;
    }
    const file = req.url === "/" ? "/index.html" : req.url.split("?")[0];
    const path = join(PUBLIC, file);
    if (!path.startsWith(PUBLIC) || !existsSync(path) || statSync(path).isDirectory()) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": mime(path) });
    createReadStream(path).pipe(res);
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ITFin status: http://${HOST}:${PORT}`);
});