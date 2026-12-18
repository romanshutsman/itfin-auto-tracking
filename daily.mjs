#!/usr/bin/env node
// Logs workdays in ITFin on the project from config.local.json, with a 1–2 sentence comment written
// from that day's activity (see activity.mjs). Fills open, empty workdays of the last week; today only from
// 17:00, so a run at login doesn't log a day that isn't over. Days with leave or manual entries are skipped.
//
//   node daily.mjs                            fill missing days
//   node daily.mjs --dry-run                  print what would be logged
//   node daily.mjs --date 2026-12-21 --dry-run

import { execFile } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { collectActivity } from "./activity.mjs";
import settings from "./settings.mjs";

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const ITFIN = join(homedir(), ".local", "bin", "itfin");
const LOG_FILE = join(HERE, "daily.log");
const TIMEZONE = JSON.parse(readFileSync(join(homedir(), ".itfin-mcp", "config.json"), "utf8")).timezone;
const { clientAgreementId: CLIENT_AGREEMENT_ID, projectName: ITFIN_PROJECT, minutesPerDay: MINUTES } = settings.itfin;
const WORK_PROJECT = settings.workProjectName;
const TODAY_FROM_HOUR = 17;
const LOOKBACK_DAYS = 7;
const MODEL = "composer-2.5";
const MAX_COMMENT = 400;
/** Prompts or comments that look like personal data or secrets never reach the model or ITFin. */
const SENSITIVE = /@|\d{9,}|passw|creds|credential|пароль|pesel|песел|secret|token|1password|\b[A-Za-z]+20\d\d\b/i;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const onlyDate = args.includes("--date") ? args[args.indexOf("--date") + 1] : undefined;

const localDate = (instant) => new Date(instant).toLocaleDateString("en-CA", { timeZone: TIMEZONE });
const localHour = () => Number(new Date().toLocaleString("en-GB", { timeZone: TIMEZONE, hour: "2-digit", hour12: false }));

function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  if (!dryRun) appendFileSync(LOG_FILE, line + "\n");
}

async function notify(message) {
  const q = (s) => s.replace(/["\\]/g, "");
  await run("osascript", ["-e", `display notification "${q(message)}" with title "ITFin time tracking"`]).catch(() => undefined);
}

async function itfin(...cliArgs) {
  try {
    const { stdout } = await run(ITFIN, cliArgs);
    return JSON.parse(stdout);
  } catch (err) {
    throw new Error(err.stderr?.trim() || err.message);
  }
}

function templateComment(a) {
  const clip = (s, n = 70) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
  const items = a.workItems.map((w) => {
    const changes = w.changes.join(" ");
    const verb = /→ (Resolved|Closed|Done)/.test(changes) ? "completed" : /→ Active/.test(changes) ? "started" : "worked on";
    return `${verb} #${w.id} ${clip(w.title)}`;
  });
  const prs = a.pullRequests.map((p) => `${p.event === "created" ? "opened" : p.event} PR ${p.id} (${p.repo})`);
  const commits = items.length ? [] : [...new Set(a.commits.map((c) => clip(c.subject, 90)))];
  const parts = [...items, ...prs, ...commits].slice(0, 5);
  if (!parts.length) return `${WORK_PROJECT} project: development, investigation and team support.`;
  const text = parts.join("; ");
  return `${WORK_PROJECT}: ${text[0].toUpperCase()}${text.slice(1)}.`;
}

async function aiComment(a) {
  const { Agent, Cursor } = await import("@cursor/sdk");
  if ((await Cursor.auth.status()).status !== "logged-in") throw new Error("Cursor SDK not logged in");
  const activity = { ...a, chatPrompts: a.chatPrompts.filter((p) => !SENSITIVE.test(p)).slice(0, 40).map((p) => p.slice(0, 200)), errors: undefined };
  const prompt = `Write my timesheet comment for ${a.date}: 1–2 sentences, at most 300 characters, in English, about what I worked on in the ${WORK_PROJECT} project.
Base it only on the activity JSON below. Lead with Azure Boards work item numbers (#1234) and what was done; mention pull requests opened or merged.
Use the chat prompts only to understand technical details. Ignore anything personal or unrelated to work, and never include people's names, credentials, URLs or personal data.
Reply with the comment text only, no quotes or preamble.

Examples of the style:
${settings.commentExamples.map((e) => `- ${e}`).join("\n")}

Activity:
${JSON.stringify(activity, null, 1)}`;
  const result = await Agent.prompt(prompt, { model: { id: MODEL }, local: { cwd: mkdtempSync(join(tmpdir(), "itfin-comment-")) } });
  if (result.status !== "finished" || typeof result.result !== "string") throw new Error(`model run ${result.status}`);
  let comment = result.result.trim().replace(/^["'“]+|["'”]+$/g, "").replace(/\s+/g, " ");
  if (comment.length > MAX_COMMENT) comment = comment.slice(0, comment.lastIndexOf(".", MAX_COMMENT) + 1 || MAX_COMMENT);
  if (comment.length < 20 || SENSITIVE.test(comment)) throw new Error("model comment rejected");
  return comment;
}

async function writeComment(activity) {
  try {
    return { comment: await aiComment(activity), source: "ai" };
  } catch (err) {
    log(`${activity.date}: AI comment unavailable (${err.message}), using template`);
    return { comment: templateComment(activity), source: "template" };
  }
}

async function remindCursorLogin() {
  try {
    const { Cursor } = await import("@cursor/sdk");
    const status = await Cursor.auth.status();
    const left = status.status === "logged-in" && status.apiKeyExpiresAtMs ? status.apiKeyExpiresAtMs - Date.now() : undefined;
    if (left !== undefined && left < 7 * 86_400_000) await notify("Cursor sign-in for ITFin comments expires soon. Run: node ~/.itfin-mcp/auto/cursor-login.mjs");
  } catch {
    // Reminder only; comments fall back to the template.
  }
}

async function main() {
  const renew = await run(process.execPath, [join(HERE, "autologin.mjs"), "--if-expiring", "12"]).catch((err) => err);
  if (renew.code) {
    log(`ITFin token renewal failed (exit ${renew.code}); nothing logged`);
    return 1;
  }

  const today = localDate(Date.now());
  const from = onlyDate ?? localDate(Date.now() - LOOKBACK_DAYS * 86_400_000);
  const { days } = await itfin("get-entries", "--from", from, "--to", onlyDate ?? today);
  const targets = onlyDate
    ? days
    : days.filter((d) => d.status === "open" && !d.isWeekend && !d.isHoliday && d.totalMinutes === 0 && (d.date < today || localHour() >= TODAY_FROM_HOUR));
  if (!targets.length) {
    console.log("nothing to log");
    return 0;
  }

  for (const day of targets) {
    const activity = await collectActivity(day.date);
    const { comment, source } = await writeComment(activity);
    if (dryRun) {
      console.log(`${day.date} [${source}] ${comment}`);
      continue;
    }
    const { id } = await itfin("create-entry", "--json", JSON.stringify({ date: day.date, clientAgreementId: CLIENT_AGREEMENT_ID, minutes: MINUTES, comment }));
    log(`${day.date}: logged ${MINUTES / 60}h on ${ITFIN_PROJECT} (entry ${id}, ${source} comment): ${comment}`);
    await notify(`Logged ${MINUTES / 60}h on ${ITFIN_PROJECT} for ${day.date}: ${comment}`);
  }
  await remindCursorLogin();
  return 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  log(`failed: ${err.message}`);
  await notify(`Time tracking failed: ${err.message}`);
  process.exitCode = 1;
}
