#!/usr/bin/env node
// Collects what you worked on during one local day, as JSON: Azure Boards items you changed,
// pull requests you created, your local git commits and the prompts you sent to Cursor/Grok Build agents.
//
//   node activity.mjs 2026-12-18

import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import settings from "./settings.mjs";

const run = promisify(execFile);
const ORG = settings.azureDevOps.organization.replace(/\/+$/, "");
const PROJECT = settings.azureDevOps.project;
const AZDO_RESOURCE = "499b84ac-1321-427f-aa17-267ca6975798";
const REPOS_ROOT = settings.reposRoot;
const GIT_AUTHOR = settings.gitAuthor;
const TRANSCRIPT_ROOTS = [join(homedir(), ".grok", "agent-host-daemon", "projects"), join(homedir(), ".cursor", "projects")];
const TIMEZONE = JSON.parse(readFileSync(join(homedir(), ".itfin-mcp", "config.json"), "utf8")).timezone;
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

/** YYYY-MM-DD of an instant in the workspace timezone. */
const localDate = (instant) => new Date(instant).toLocaleDateString("en-CA", { timeZone: TIMEZONE });
const nextDate = (date) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function azdo() {
  const { stdout } = await run("az", ["account", "get-access-token", "--resource", AZDO_RESOURCE, "--query", "accessToken", "-o", "tsv"]);
  const headers = { authorization: `Bearer ${stdout.trim()}`, "content-type": "application/json" };
  const call = async (url, body) => {
    const res = await fetch(url, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error(`Azure DevOps ${res.status} for ${url}`);
    return res.json();
  };
  const me = (await call(`${ORG}/_apis/connectionData`)).authenticatedUser;
  return { call, me };
}

async function workItems({ call, me }, date) {
  // Items changed since the day started where I'm involved; my own revisions decide whether the day counts.
  const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${PROJECT}' AND [System.ChangedDate] >= '${date}' AND ([System.AssignedTo] = @Me OR [System.CreatedBy] = @Me OR [System.ChangedBy] EVER @Me)`;
  const { workItems: found } = await call(`${ORG}/${PROJECT}/_apis/wit/wiql?api-version=7.1&$top=200`, { query });
  const touched = [];
  for (const { id } of found) {
    const { value: updates } = await call(`${ORG}/_apis/wit/workItems/${id}/updates?api-version=7.1`);
    const mine = updates.filter((u) => u.revisedBy?.id === me.id && localDate(u.fields?.["System.ChangedDate"]?.newValue ?? u.revisedDate) === date);
    if (!mine.length) continue;
    const changes = new Set();
    for (const u of mine) {
      const state = u.fields?.["System.State"];
      if (state?.newValue && state.oldValue !== state.newValue) changes.add(`state ${state.oldValue ?? "new"} → ${state.newValue}`);
      if (u.fields?.["System.History"]) changes.add("commented");
      if (u.relations?.added?.some((r) => r.rel === "ArtifactLink")) changes.add("linked PR/commit");
      if (!u.fields?.["System.State"] && !u.fields?.["System.History"]) changes.add("updated");
    }
    touched.push({ id, changes: [...changes] });
  }
  if (!touched.length) return [];
  const { value: details } = await call(`${ORG}/_apis/wit/workitems?ids=${touched.map((t) => t.id).join(",")}&fields=System.Title,System.WorkItemType,System.State&api-version=7.1`);
  return touched.map((t) => {
    const f = details.find((d) => d.id === t.id)?.fields ?? {};
    return { id: t.id, type: f["System.WorkItemType"], title: f["System.Title"], state: f["System.State"], changes: t.changes };
  });
}

async function pullRequests({ call, me }, date) {
  const { value } = await call(`${ORG}/${PROJECT}/_apis/git/pullrequests?searchCriteria.creatorId=${me.id}&searchCriteria.status=all&$top=100&api-version=7.1`);
  return value
    .filter((pr) => localDate(pr.creationDate) === date || (pr.closedDate && localDate(pr.closedDate) === date))
    .map((pr) => ({
      id: pr.pullRequestId,
      repo: pr.repository.name,
      title: pr.title,
      event: localDate(pr.creationDate) === date ? "created" : pr.status === "completed" ? "merged" : pr.status,
    }));
}

function gitRepos(dir, depth = 0, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  if (entries.some((e) => e.name === ".git")) found.push(dir);
  if (depth >= 4) return found;
  for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") gitRepos(join(dir, e.name), depth + 1, found);
  return found;
}

async function commits(date) {
  const out = [];
  for (const repo of gitRepos(REPOS_ROOT)) {
    const { stdout } = await run("git", ["-C", repo, "log", "--all", "--no-merges", `--author=${GIT_AUTHOR}`, `--since=${date} 00:00`, `--until=${nextDate(date)} 00:00`, "--format=%s"]).catch(() => ({ stdout: "" }));
    for (const subject of new Set(stdout.split("\n").filter(Boolean))) out.push({ repo: repo.split("/").pop(), subject });
  }
  return out;
}

function transcriptFiles(dir, files = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory() && e.name !== "subagents") transcriptFiles(path, files);
    else if (e.isFile() && e.name.endsWith(".jsonl")) files.push(path);
  }
  return files;
}

/** The prompts you typed into agent chats that day, without system tags; this chat's own ITFin setup is left out. */
function chatPrompts(date) {
  const prompts = [];
  const notBefore = Date.parse(`${date}T00:00:00Z`) - 86_400_000;
  for (const file of TRANSCRIPT_ROOTS.flatMap((root) => transcriptFiles(root))) {
    if (statSync(file).mtimeMs < notBefore) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.includes('"role":"user"')) continue;
      let text;
      try {
        text = JSON.parse(line).message.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
      } catch {
        continue;
      }
      const ts = text.match(/<timestamp>\w+, (\w{3}) (\d{1,2}), (\d{4})/);
      if (!ts || `${ts[3]}-${String(MONTHS[ts[1]]).padStart(2, "0")}-${ts[2].padStart(2, "0")}` !== date) continue;
      const query = (text.match(/<user_query>([\s\S]*?)<\/user_query>/)?.[1] ?? "").trim().replace(/\s+/g, " ");
      if (query.length < 4 || /itfin|time tracking|timesheet/i.test(query)) continue;
      prompts.push(query.slice(0, 300));
    }
  }
  return prompts;
}

export async function collectActivity(date) {
  const activity = { date, workItems: [], pullRequests: [], commits: [], chatPrompts: [], errors: [] };
  try {
    const client = await azdo();
    activity.workItems = await workItems(client, date);
    activity.pullRequests = await pullRequests(client, date);
  } catch (err) {
    activity.errors.push(`Azure DevOps: ${err.message}`);
  }
  activity.commits = await commits(date);
  activity.chatPrompts = chatPrompts(date);
  return activity;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const date = process.argv[2] ?? localDate(Date.now());
  console.log(JSON.stringify(await collectActivity(date), null, 2));
}
