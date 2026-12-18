#!/usr/bin/env node
// Renews the ITFin token without a person by reusing the Microsoft session ("Stay signed in")
// kept in itfin-mcp's Chrome profile, then stores it where the `itfin` command reads it.
// When Microsoft wants a password or MFA, it shows a notification and exits with code 2.
//
//   node autologin.mjs                    renew now (headless)
//   node autologin.mjs --if-expiring 48   renew only if the token expires within 48 hours
//   node autologin.mjs --interactive      visible window; sign in yourself if Microsoft asks

import { execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const HOME = join(homedir(), ".itfin-mcp");
const WORKSPACE = JSON.parse(readFileSync(join(HOME, "config.json"), "utf8")).url.replace(/\/+$/, "");
const PROFILE = join(homedir(), "Library", "Application Support", "itfin-mcp", "browser-profile");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const STATE_FILE = join(HOME, "auto", "state.json");
const LOG_FILE = join(HOME, "auto", "autologin.log");
const KEYCHAIN_SERVICE = "itfin-mcp";
const TOKEN_COOKIE = "itfin-jwt";
const MS_HOSTS = ["login.microsoftonline.com", "login.microsoft.com", "login.live.com"];
const HOUR = 3600_000;

const args = process.argv.slice(2);
const interactive = args.includes("--interactive");
const ifExpiringAt = args.indexOf("--if-expiring");
const ifExpiringHours = ifExpiringAt >= 0 ? Number(args[ifExpiringAt + 1]) : undefined;
const deadline = Date.now() + (interactive ? 10 : 2) * 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + "\n");
}

async function notify(message) {
  const q = (s) => s.replace(/["\\]/g, "");
  await run("osascript", ["-e", `display notification "${q(message)}" with title "ITFin auto-login"`]).catch(() => undefined);
}

function claimsOf(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

async function loadStored() {
  try {
    const { stdout } = await run("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", WORKSPACE, "-w"]);
    return JSON.parse(stdout.trim());
  } catch {
    return undefined;
  }
}

/** Same Keychain item and format as itfin-mcp's tokenStore, passed on stdin so it never shows in `ps`. */
async function saveToken(token) {
  const q = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const cmd = `add-generic-password -U -s ${q(KEYCHAIN_SERVICE)} -a ${q(WORKSPACE)} -w ${q(JSON.stringify({ token }))}\n`;
  await new Promise((resolve, reject) => {
    const child = spawn("security", ["-i"], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => (code === 0 && !stderr.trim() ? resolve() : reject(new Error(`Keychain write failed: ${stderr.trim() || code}`))));
    child.stdin.end(cmd);
  });
}

function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP connection failed")), { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
  });
  ws.addEventListener("close", () => {
    for (const p of pending.values()) p.reject(new Error("CDP connection closed"));
    pending.clear();
  });
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      }),
    close: () => ws.close(),
  };
}

/** Chrome locks its profile, so a window left open on it (e.g. from `itfin login`) is closed first. */
async function closeChromeOnProfile() {
  const { stdout } = await run("pgrep", ["-f", "--", `--user-data-dir=${PROFILE}`]).catch(() => ({ stdout: "" }));
  const pids = [];
  for (const pid of stdout.split("\n").filter(Boolean)) {
    const { stdout: cmd } = await run("ps", ["-p", pid, "-o", "command="]).catch(() => ({ stdout: "" }));
    if (cmd && !cmd.includes("--type=")) pids.push(Number(pid));
  }
  if (!pids.length) return;
  log(`closing Chrome already running on the itfin profile (pid ${pids.join(", ")})`);
  for (const pid of pids) process.kill(pid, "SIGTERM");
  for (let i = 0; i < 20 && pids.some(alive); i++) await sleep(500);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function launchChrome() {
  const portFile = join(PROFILE, "DevToolsActivePort");
  rmSync(portFile, { force: true });
  const chromeArgs = [`--user-data-dir=${PROFILE}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check"];
  if (!interactive) {
    // Microsoft's sign-in treats a "HeadlessChrome" user agent as an unknown browser.
    const { stdout } = await run(CHROME, ["--version"]);
    const major = stdout.match(/(\d+)\./)?.[1] ?? "140";
    chromeArgs.push("--headless=new", "--window-size=1280,900", `--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`);
  }
  const child = spawn(CHROME, [...chromeArgs, "about:blank"], { stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    if (existsSync(portFile)) {
      const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
      if (port && path) return { child, port: Number(port), browserWs: `ws://127.0.0.1:${port}${path}` };
    }
    await sleep(250);
  }
  child.kill();
  throw new Error("Chrome did not start");
}

async function pages(port) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  return targets.filter((t) => t.type === "page" && /^https?:/.test(t.url));
}

/** Runs in each page: what the sign-in step needs to know about it. */
function probeExpression(email) {
  return `(() => {
    const visible = (el) => !!el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== "hidden";
    const find = (sel) => [...document.querySelectorAll(sel)].find(visible);
    const text = (document.body?.innerText || "").slice(0, 2000);
    const want = ${JSON.stringify((email || "").toLowerCase())};
    const tile = want && [...document.querySelectorAll("[data-test-id], [role=button], [role=listitem], [role=option], button, .table")]
      .filter(visible)
      .find((e) => (e.getAttribute("data-test-id") || "").toLowerCase() === want || ((e.innerText || "").toLowerCase().includes(want) && (e.innerText || "").length < 300));
    return {
      host: location.host,
      msButton: !!find(".itf-button__microsoft"),
      kmsi: !!find("#KmsiCheckboxField, input[name=DontShowAgain]") || /stay signed in\\?/i.test(text),
      accountTile: !!tile,
      needsPerson: !!find("input[type=password], input[name=otc], input[autocomplete=one-time-code], input[name=loginfmt], input[type=email]")
        || /approve sign.?in request|enter code|verify your identity|more information required/i.test(text),
      error: (find("#service_exception_message, #idTD_Error, #usernameError, #passwordError")?.innerText || "").trim(),
    };
  })()`;
}

function clickExpression(kind, email) {
  return `(() => {
    const visible = (el) => !!el && el.getBoundingClientRect().width > 0;
    const want = ${JSON.stringify((email || "").toLowerCase())};
    let el;
    if (${JSON.stringify(kind)} === "ms-button") el = document.querySelector(".itf-button__microsoft");
    if (${JSON.stringify(kind)} === "kmsi") el = [...document.querySelectorAll("#idSIButton9, input[type=submit], button")].filter(visible).find((e) => /^yes$/i.test((e.value || e.innerText || "").trim()));
    if (${JSON.stringify(kind)} === "account") el = [...document.querySelectorAll("[data-test-id], [role=button], [role=listitem], [role=option], button, .table")].filter(visible)
      .find((e) => (e.getAttribute("data-test-id") || "").toLowerCase() === want || ((e.innerText || "").toLowerCase().includes(want) && (e.innerText || "").length < 300));
    if (!el) return false;
    el.click();
    return true;
  })()`;
}

async function itfinCookie(browser) {
  const { cookies } = await browser.send("Storage.getCookies");
  const host = new URL(WORKSPACE).host;
  const cookie = cookies.find((c) => c.name === TOKEN_COOKIE && host.endsWith(c.domain.replace(/^\./, "")));
  if (!cookie?.value) return undefined;
  const token = decodeURIComponent(cookie.value).replace(/^Bearer\s+/i, "");
  try {
    return claimsOf(token).exp * 1000 > Date.now() + HOUR ? token : undefined;
  } catch {
    return undefined;
  }
}

async function signIn(email) {
  await closeChromeOnProfile();
  const chrome = await launchChrome();
  const browser = await connect(chrome.browserWs);
  try {
    const [first] = (await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).filter((t) => t.type === "page");
    const page = await connect(first.webSocketDebuggerUrl);
    await page.send("Network.enable");
    // Drop the old token so ITFin shows the sign-in button and issues a fresh one.
    await page.send("Network.deleteCookies", { name: TOKEN_COOKIE, url: WORKSPACE });
    await page.send("Page.navigate", { url: `${WORKSPACE}/auth/login` });
    page.close();

    const lastTry = new Map();
    let needsPersonSince;
    while (Date.now() < deadline) {
      const token = await itfinCookie(browser);
      if (token) return token;

      const open = await pages(chrome.port).catch(() => []);
      const msOpen = open.some((t) => MS_HOSTS.includes(new URL(t.url).host));
      let needsPerson = false;
      for (const target of open) {
        let tab;
        try {
          tab = await connect(target.webSocketDebuggerUrl);
          const { result } = await tab.send("Runtime.evaluate", { expression: probeExpression(email), returnByValue: true });
          const p = result.value;
          if (p.error) throw new Error(`Microsoft says: ${p.error}`);
          let step;
          if (p.host === new URL(WORKSPACE).host && p.msButton && !msOpen) step = "ms-button";
          else if (MS_HOSTS.includes(p.host) && p.kmsi) step = "kmsi";
          else if (MS_HOSTS.includes(p.host) && p.accountTile) step = "account";
          else if (MS_HOSTS.includes(p.host) && p.needsPerson) needsPerson = true;
          const key = `${target.id}:${step}`;
          if (step && Date.now() - (lastTry.get(key) ?? 0) > 10_000) {
            lastTry.set(key, Date.now());
            await tab.send("Runtime.evaluate", { expression: clickExpression(step, email), userGesture: true });
            log(`clicked ${step}`);
          }
        } catch (err) {
          if (err.message.startsWith("Microsoft says")) throw err;
        } finally {
          tab?.close();
        }
      }
      if (needsPerson && !interactive) {
        needsPersonSince ??= Date.now();
        if (Date.now() - needsPersonSince > 5_000) throw Object.assign(new Error("Microsoft asks for a password or MFA"), { code: 2 });
      } else needsPersonSince = undefined;
      await sleep(1000);
    }
    throw new Error("timed out waiting for the ITFin token");
  } finally {
    await browser.send("Browser.close").catch(() => chrome.child.kill());
    browser.close();
  }
}

async function main() {
  const stored = await loadStored();
  if (ifExpiringHours !== undefined && stored && !stored.rejected) {
    const left = claimsOf(stored.token).exp * 1000 - Date.now();
    if (left > ifExpiringHours * HOUR) {
      console.log(`token valid for ${(left / HOUR).toFixed(1)} more hours; nothing to do`);
      return 0;
    }
  }
  const email = readState().email ?? (stored ? claimsOf(stored.token).Email : undefined);
  log(`renewing ITFin token${interactive ? " (interactive)" : ""}`);
  try {
    const token = await signIn(email);
    const res = await fetch(`${WORKSPACE}/api/v1/auth`, { headers: { authorization: token, accept: "application/json" } });
    if (!res.ok) throw new Error(`ITFin rejected the new token (${res.status})`);
    await saveToken(token);
    const claims = claimsOf(token);
    writeFileSync(STATE_FILE, JSON.stringify({ email: claims.Email }, null, 2) + "\n");
    log(`renewed token for ${claims.Email}, valid until ${new Date(claims.exp * 1000).toISOString()}`);
    return 0;
  } catch (err) {
    log(`failed: ${err.message}`);
    if (err.code === 2) {
      await notify("Microsoft wants you to sign in again. Run: node ~/.itfin-mcp/auto/autologin.mjs --interactive");
      return 2;
    }
    await notify(`Could not renew the ITFin token: ${err.message}`);
    return 1;
  }
}

process.exitCode = await main();
