const app = document.getElementById("app");
const updated = document.getElementById("updated");
const refreshBtn = document.getElementById("refresh");
const autoCb = document.getElementById("auto");

function badge(level) {
  const map = { ok: "ok", warn: "warn", error: "err" };
  const label = { ok: "OK", warn: "Attention", error: "Problem" };
  return `<span class="badge ${map[level] || "warn"}">${label[level] || level}</span>`;
}

function fmtHours(h) {
  if (h === undefined || h === null || Number.isNaN(h)) return "—";
  if (h < 0) return "expired";
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} d`;
}

function fmtIso(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function render(data) {
  const mfa = data.microsoft.mfaLikelyNeeded || data.microsoft.recentMfaMention;
  app.innerHTML = `
    <section class="card" style="margin-bottom:1rem">
      <h2>Overall ${badge(data.overall === "error" ? "error" : data.overall === "warn" ? "warn" : "ok")}</h2>
      <dl>
        <dt>Workspace</dt><dd>${data.workspace ?? "—"}</dd>
        <dt>Timezone</dt><dd>${data.timezone}</dd>
        <dt>Checked</dt><dd>${fmtIso(data.at)}</dd>
      </dl>
      ${
        mfa
          ? `<div class="hint">Last headless renewal may need <strong>Microsoft sign-in or MFA</strong>. Use interactive login once, then headless should work again until your org asks for MFA again.</div>`
          : ""
      }
    </section>

    <div class="grid">
      <section class="card">
        <h2>ITFin token</h2>
        <dl>
          <dt>Valid</dt><dd>${data.itfin.valid ? "yes" : "no"}</dd>
          <dt>Account</dt><dd>${data.itfin.email ?? "—"}</dd>
          <dt>Expires</dt><dd>${fmtIso(data.itfin.expiresAt)} (${fmtHours(data.itfin.hoursUntilExpiry)})</dd>
          <dt>Next reminder</dt><dd>${fmtIso(data.itfin.nextReminderAt)}</dd>
          ${data.itfin.reason ? `<dt>Reason</dt><dd>${data.itfin.reason}</dd>` : ""}
        </dl>
        <div class="actions">
          <button type="button" class="secondary" id="probe-headless">Probe headless renewal</button>
          <button type="button" class="secondary" id="probe-interactive">Open interactive login</button>
        </div>
        <p class="muted" style="margin:0.5rem 0 0;font-size:0.8rem">Probe runs autologin on this Mac only. Interactive opens Chrome if MFA is required.</p>
      </section>

      <section class="card">
        <h2>Cursor (comments)</h2>
        <dl>
          <dt>Status</dt><dd>${data.cursor.status}</dd>
          <dt>Account</dt><dd>${data.cursor.email ?? "—"}</dd>
          <dt>Key expires</dt><dd>${data.cursor.status === "logged-in" ? `${fmtIso(data.cursor.apiKeyExpiresAtMs)} (${fmtHours(data.cursor.hoursUntilExpiry)})` : "—"}</dd>
        </dl>
      </section>

      <section class="card">
        <h2>Schedulers (launchd)</h2>
        <dl>
          <dt>Daily</dt><dd>${data.schedulers.daily.loaded ? `${data.schedulers.daily.schedule}, state ${data.schedulers.daily.state}, last exit ${data.schedulers.daily.lastExit ?? "—"}` : "not loaded"}</dd>
          <dt>Autologin</dt><dd>${data.schedulers.autologin.loaded ? `${data.schedulers.autologin.schedule}, state ${data.schedulers.autologin.state}, last exit ${data.schedulers.autologin.lastExit ?? "—"}` : "not loaded"}</dd>
          <dt>Chrome profile</dt><dd>${data.microsoft.profileExists ? "present" : "missing"}</dd>
        </dl>
      </section>
    </div>

    <section class="card" style="margin-top:1rem">
      <h2>This week (ITFin)</h2>
      ${
        data.timesheet
          ? `<table><thead><tr><th>Date</th><th>Hours</th><th>Status</th><th>Comment</th></tr></thead><tbody>
        ${data.timesheet
          .map(
            (d) => `<tr>
          <td>${d.date}</td>
          <td>${d.hours || "—"}</td>
          <td>${d.status}${d.weekend ? " (weekend)" : ""}${d.holiday ? " (holiday)" : ""}</td>
          <td>${d.comment ? escapeHtml(d.comment) : "—"}</td>
        </tr>`,
          )
          .join("")}
      </tbody></table>`
          : `<p class="muted">Could not load entries (token missing or ITFin unreachable).</p>`
      }
    </section>

    <div class="grid" style="margin-top:1rem">
      <section class="card">
        <h2>autologin.log</h2>
        <div class="log">${escapeHtml(data.logs.autologin.join("\n") || "(empty)")}</div>
      </section>
      <section class="card">
        <h2>daily.log</h2>
        <div class="log">${escapeHtml(data.logs.daily.join("\n") || "(empty)")}</div>
      </section>
    </div>
  `;

  document.getElementById("probe-headless")?.addEventListener("click", () => probe(false));
  document.getElementById("probe-interactive")?.addEventListener("click", () => probe(true));
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function probe(interactive) {
  if (!interactive && !confirm("Run headless token renewal now? (no browser unless Microsoft asks)")) return;
  await fetch("/api/probe-autologin", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ interactive }),
  });
  alert(interactive ? "Interactive login started — check Chrome." : "Headless renewal started — refresh in ~10s.");
}

async function load() {
  refreshBtn.disabled = true;
  try {
    const res = await fetch("/api/status");
    const data = await res.json();
    render(data);
    updated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    app.innerHTML = `<p class="hint">Could not load status: ${escapeHtml(err.message)}. Is the server running?</p>`;
  } finally {
    refreshBtn.disabled = false;
  }
}

refreshBtn.addEventListener("click", load);
let timer = setInterval(() => autoCb.checked && load(), 60_000);
autoCb.addEventListener("change", () => {
  clearInterval(timer);
  if (autoCb.checked) timer = setInterval(load, 60_000);
});

load();