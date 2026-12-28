var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../../functions/_shared.js
function now() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(now, "now");

// ../../functions/_typed.js
function isMissingTable(e) {
  return /no such table: ?(main\.)?score_stamps/i.test(String(e?.message || e));
}
__name(isMissingTable, "isMissingTable");
async function stampsReady(db) {
  try {
    await db.prepare("SELECT cell FROM score_stamps LIMIT 1").all();
    return true;
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
}
__name(stampsReady, "stampsReady");

// ../../functions/_scorer.js
function missing(e) {
  return /no such (table|column)/i.test(String(e?.message || e));
}
__name(missing, "missing");
async function playGroupsReady(db) {
  try {
    await db.prepare("SELECT id FROM play_groups LIMIT 1").all();
    await db.prepare("SELECT play_group_id FROM teams LIMIT 1").all();
    return true;
  } catch (e) {
    if (missing(e)) return false;
    throw e;
  }
}
__name(playGroupsReady, "playGroupsReady");

// ../../functions/_free_retention.js
var FREE_TTL_HOURS = 72;
var FREE_TTL_MS = FREE_TTL_HOURS * 3600 * 1e3;
var SWEEP_LIMIT = 10;
var TOMBSTONE_DAYS = 90;
var FREE_PLAN = "group_free";
var HOLD_DAYS = 14;
var HOLD_WINDOW_DAYS = 30;
var DAY_MS = 86400 * 1e3;
var FREE_ORGS = `SELECT id FROM organizations WHERE group_plan = '${FREE_PLAN}'`;
var PAID_ORGS_SQL = `SELECT id FROM organizations WHERE group_plan IS NULL OR group_plan != '${FREE_PLAN}'`;
function heldOrgsSql(a, b) {
  return `SELECT org_id FROM leads
           WHERE source = 'season_upgrade' AND status IN ('new', 'contacted')
             AND org_id IS NOT NULL AND created_at > ${a}
           GROUP BY org_id HAVING MIN(created_at) > ${b}`;
}
__name(heldOrgsSql, "heldOrgsSql");
function holdCutoffs(nowMs = Date.now()) {
  return [
    new Date(nowMs - HOLD_WINDOW_DAYS * DAY_MS).toISOString(),
    new Date(nowMs - HOLD_DAYS * DAY_MS).toISOString()
  ];
}
__name(holdCutoffs, "holdCutoffs");
var holdReady = /* @__PURE__ */ new WeakSet();
async function holdSupported(db) {
  if (db && typeof db === "object" && holdReady.has(db)) return true;
  try {
    await db.prepare("SELECT org_id FROM leads LIMIT 1").all();
    if (db && typeof db === "object") holdReady.add(db);
    return true;
  } catch {
    return false;
  }
}
__name(holdSupported, "holdSupported");
async function holdUntil(db, orgId, nowMs = Date.now()) {
  if (!orgId) return null;
  try {
    const [a] = holdCutoffs(nowMs);
    const r = await db.prepare(
      `SELECT MIN(created_at) AS t FROM leads
        WHERE org_id = ? AND source = 'season_upgrade' AND status IN ('new', 'contacted') AND created_at > ?`
    ).bind(orgId, a).first();
    const first = parseTime(r?.t);
    if (first == null) return null;
    const until = first + HOLD_DAYS * DAY_MS;
    return until > nowMs ? new Date(until).toISOString() : null;
  } catch {
    return null;
  }
}
__name(holdUntil, "holdUntil");
function retentionEnabled(env = {}) {
  return String(env.FREE_RETENTION_ENABLED || "") === "1";
}
__name(retentionEnabled, "retentionEnabled");
function parseTime(v) {
  if (v == null || v === "") return null;
  let s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) s = s.replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(s)) s += "Z";
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}
__name(parseTime, "parseTime");
function rootId(event) {
  return event?.parent_event_id || event?.id;
}
__name(rootId, "rootId");
async function lastActivity(db, event) {
  const root = rootId(event);
  const fam = "SELECT id FROM events WHERE id = ?1 OR parent_event_id = ?1";
  const [made, team, player] = await Promise.all([
    db.prepare(`SELECT created_at AS t FROM events WHERE id = ?1 OR parent_event_id = ?1`).bind(root).all(),
    db.prepare(`SELECT MAX(hs.updated_at) AS t FROM hole_scores hs JOIN teams tm ON tm.id = hs.team_id WHERE tm.event_id IN (${fam})`).bind(root).all(),
    db.prepare(`SELECT MAX(p.updated_at) AS t FROM player_hole_scores p JOIN teams tm ON tm.id = p.team_id WHERE tm.event_id IN (${fam})`).bind(root).all()
  ]);
  let last = parseTime(event?.created_at);
  for (const r of [...made.results || [], ...team.results || [], ...player.results || []]) {
    const ms = parseTime(r?.t);
    if (ms != null && (last == null || ms > last)) last = ms;
  }
  return last;
}
__name(lastActivity, "lastActivity");
function expiresAtMs(lastMs) {
  return lastMs == null ? null : lastMs + FREE_TTL_MS;
}
__name(expiresAtMs, "expiresAtMs");
function isExpiredAt(lastMs, nowMs = Date.now()) {
  const exp = expiresAtMs(lastMs);
  return exp != null && nowMs >= exp;
}
__name(isExpiredAt, "isExpiredAt");
async function sha(text) {
  const bytes = new TextEncoder().encode(String(text));
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha, "sha");
async function findExpired(db, nowMs = Date.now(), limit = 50) {
  const cutoff = new Date(nowMs - FREE_TTL_MS).toISOString();
  const hold = await holdSupported(db);
  const { results } = await db.prepare(
    `SELECT e.id, e.slug, e.org_id, e.created_at, e.parent_event_id, e.status, o.slug AS org_slug, o.group_plan AS org_group_plan
       FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE o.group_plan = '${FREE_PLAN}' AND e.parent_event_id IS NULL AND e.created_at < ?1
        ${hold ? `AND e.org_id NOT IN (${heldOrgsSql("?2", "?3")})` : ""}
      ORDER BY e.created_at LIMIT 400`
  ).bind(cutoff, ...hold ? holdCutoffs(nowMs) : []).all();
  const out = [];
  for (const e of results || []) {
    const last = await lastActivity(db, e);
    if (!isExpiredAt(last, nowMs)) continue;
    const teams = await db.prepare(
      "SELECT COUNT(*) AS n FROM teams WHERE event_id IN (SELECT id FROM events WHERE id = ?1 OR parent_event_id = ?1)"
    ).bind(e.id).first();
    out.push({
      id: e.id,
      slug: e.slug,
      org_id: e.org_id,
      org_slug: e.org_slug,
      status: e.status,
      last_activity: new Date(last).toISOString(),
      expired_at: new Date(expiresAtMs(last)).toISOString(),
      teams: Number(teams?.n || 0)
    });
    if (out.length >= limit) break;
  }
  return out;
}
__name(findExpired, "findExpired");
async function findEmptyFreeOrgs(db, nowMs = Date.now(), limit = 50) {
  const cutoff = new Date(nowMs - FREE_TTL_MS).toISOString();
  const hold = await holdSupported(db);
  const { results } = await db.prepare(
    `SELECT o.id, o.slug, o.created_at FROM organizations o
      WHERE o.group_plan = '${FREE_PLAN}' AND o.created_at < ?1
        AND NOT EXISTS (SELECT 1 FROM events e WHERE e.org_id = o.id)
        ${hold ? `AND o.id NOT IN (${heldOrgsSql("?2", "?3")})` : ""}
      ORDER BY o.created_at LIMIT 400`
  ).bind(cutoff, ...hold ? holdCutoffs(nowMs) : []).all();
  return (results || []).filter((o) => {
    const t = parseTime(o.created_at);
    return t != null && nowMs - t >= FREE_TTL_MS;
  }).slice(0, limit).map((o) => ({ id: o.id, slug: o.slug, created_at: o.created_at }));
}
__name(findEmptyFreeOrgs, "findEmptyFreeOrgs");
async function deleteStatements(db, rootEventId, nowIso = now()) {
  const hold = await holdSupported(db);
  const groups = await playGroupsReady(db);
  const stamps = await stampsReady(db);
  const nowMs = parseTime(nowIso) ?? Date.now();
  const notHeld = hold ? ` AND org_id NOT IN (${heldOrgsSql("?2", "?3")})` : "";
  const holdArgs = hold ? holdCutoffs(nowMs) : [];
  const fam = `SELECT id FROM events WHERE (id = ?1 OR parent_event_id = ?1) AND org_id IN (${FREE_ORGS})${notHeld}`;
  const famTeams = `SELECT id FROM teams WHERE event_id IN (${fam})`;
  const s = /* @__PURE__ */ __name((sql) => db.prepare(sql).bind(rootEventId, ...holdArgs), "s");
  const scorer = await db.prepare(
    `SELECT e.slug, e.scorer_token, o.slug AS org_slug FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE (e.id = ?1 OR e.parent_event_id = ?1) AND o.group_plan = '${FREE_PLAN}'${hold ? ` AND e.org_id NOT IN (${heldOrgsSql("?2", "?3")})` : ""}`
  ).bind(rootEventId, ...holdArgs).all();
  const tomb = [];
  for (const r of scorer.results || []) {
    tomb.push(db.prepare(
      `INSERT OR IGNORE INTO removed_rounds (org_slug, event_slug, scorer_hash, removed_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (
         SELECT 1 FROM events WHERE (id = ?5 OR parent_event_id = ?5) AND org_id IN (${FREE_ORGS})
         ${hold ? `AND org_id NOT IN (${heldOrgsSql("?6", "?7")})` : ""})`
    ).bind(r.org_slug, r.slug, r.scorer_token ? await sha(r.scorer_token) : null, nowIso, rootEventId, ...holdArgs));
  }
  return [
    ...tomb,
    s(`DELETE FROM hole_scores WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM player_hole_scores WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM hole_your_holes WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM team_mulligans WHERE team_id IN (${famTeams})`),
    s(`DELETE FROM game_points WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_bets WHERE event_id IN (${fam})`),
    s(`DELETE FROM wolf_picks WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_holes WHERE event_id IN (${fam})`),
    s(`DELETE FROM sponsors WHERE event_id IN (${fam})`),
    s(`DELETE FROM audit_log WHERE event_id IN (${fam})`),
    s(`DELETE FROM event_view_counts WHERE event_id IN (${fam})`),
    ...stamps ? [s(`DELETE FROM score_stamps WHERE event_id IN (${fam})`)] : [],
    ...groups ? [s(`DELETE FROM play_groups WHERE event_id IN (${fam})`)] : [],
    s(`DELETE FROM teams WHERE event_id IN (${fam})`),
    // Children first, then the root (no foreign key on parent_event_id).
    s(`DELETE FROM events WHERE parent_event_id = ?1 AND org_id IN (${FREE_ORGS})${notHeld}`),
    s(`DELETE FROM events WHERE id = ?1 AND org_id IN (${FREE_ORGS})${notHeld}`)
  ];
}
__name(deleteStatements, "deleteStatements");
async function deleteFreeEvent(db, rootEventId, nowMs = Date.now()) {
  const ev = await db.prepare(
    `SELECT e.*, o.group_plan AS org_group_plan FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(rootEventId).first();
  if (!ev || ev.org_group_plan !== FREE_PLAN || ev.parent_event_id) return false;
  if (await holdUntil(db, ev.org_id, nowMs)) return false;
  if (!isExpiredAt(await lastActivity(db, ev), nowMs)) return false;
  await db.batch(await deleteStatements(db, rootEventId, new Date(nowMs).toISOString()));
  return true;
}
__name(deleteFreeEvent, "deleteFreeEvent");
async function deleteEmptyFreeOrg(db, orgId, nowMs = Date.now()) {
  const hold = await holdSupported(db);
  const notHeld = hold ? ` AND ?1 NOT IN (${heldOrgsSql("?2", "?3")})` : "";
  const holdArgs = hold ? holdCutoffs(nowMs) : [];
  const guard = `?1 IN (SELECT id FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}')
                 AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)${notHeld}`;
  const s = /* @__PURE__ */ __name((sql) => db.prepare(sql).bind(orgId, ...holdArgs), "s");
  const res = await db.batch([
    s(`DELETE FROM course_holes WHERE course_id IN (SELECT id FROM courses WHERE org_id = ?1) AND ${guard}`),
    s(`DELETE FROM courses WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM seasons WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM org_members WHERE org_id = ?1 AND ${guard}`),
    s(`DELETE FROM organizations WHERE id = ?1 AND group_plan = '${FREE_PLAN}' AND NOT EXISTS (SELECT 1 FROM events WHERE org_id = ?1)${notHeld}`)
  ]);
  return Number(res?.[res.length - 1]?.meta?.changes || 0) > 0;
}
__name(deleteEmptyFreeOrg, "deleteEmptyFreeOrg");
async function runSweep(env, { nowMs = Date.now(), limit = SWEEP_LIMIT } = {}) {
  const db = env.DB;
  const expired = await findExpired(db, nowMs, limit);
  const out = { enabled: retentionEnabled(env), expired: expired.length, rounds_removed: 0, groups_removed: 0 };
  if (!out.enabled) return out;
  for (const e of expired) {
    try {
      if (await deleteFreeEvent(db, e.id, nowMs)) out.rounds_removed++;
    } catch (x) {
      console.error("[free-retention] round", x?.message || x);
    }
  }
  const empty = await findEmptyFreeOrgs(db, nowMs, limit);
  for (const o of empty) {
    try {
      if (await deleteEmptyFreeOrg(db, o.id, nowMs)) out.groups_removed++;
    } catch (x) {
      console.error("[free-retention] group", x?.message || x);
    }
  }
  try {
    const old = new Date(nowMs - TOMBSTONE_DAYS * 86400 * 1e3).toISOString();
    await db.prepare("DELETE FROM removed_rounds WHERE removed_at < ?").bind(old).run();
  } catch {
  }
  return out;
}
__name(runSweep, "runSweep");
function logCounts(counts) {
  if (counts.rounds_removed || counts.groups_removed) {
    console.log(`[free-retention] cleared ${counts.rounds_removed} Free round(s) and ${counts.groups_removed} empty Free group(s)`);
  }
}
__name(logCounts, "logCounts");

// ../../functions/_secrets.js
var TOPIC_RE = /^[A-Za-z0-9_-]{24,64}$/;
var warned = false;
function alertTopic(env) {
  const raw = env && typeof env.ALERT_TOPIC_SECRET === "string" ? env.ALERT_TOPIC_SECRET.trim() : "";
  if (TOPIC_RE.test(raw)) return raw;
  if (!warned) {
    warned = true;
    console.warn(raw ? "[fairways-live] ALERT_TOPIC_SECRET is not a valid long ntfy topic; phone alerts are off" : "[fairways-live] ALERT_TOPIC_SECRET is not set; phone alerts are off");
  }
  return null;
}
__name(alertTopic, "alertTopic");

// backup.js
var BACKUP_TTL_SEC = 60 * 24 * 3600;
var MAX_BYTES = 20 * 1024 * 1024;
var PAGE = 500;
var NEVER_COPY = ["app_settings", "rate_limits", "course_data_cache", "removed_rounds"];
var PAID_EVENTS = `SELECT id FROM events WHERE org_id IN (${PAID_ORGS_SQL})`;
var PAID_TEAMS = `SELECT id FROM teams WHERE event_id IN (${PAID_EVENTS})`;
function backupTables(nowMs = Date.now()) {
  const auditSince = new Date(nowMs - 90 * 24 * 3600 * 1e3).toISOString().replace("T", " ").slice(0, 19);
  return [
    ["schema_migrations", null],
    ["admin_users", null],
    ["courses", null],
    ["course_holes", null],
    ["leads", null],
    ["organizations", `id IN (${PAID_ORGS_SQL})`],
    ["org_members", `org_id IN (${PAID_ORGS_SQL})`],
    ["seasons", `org_id IN (${PAID_ORGS_SQL})`],
    ["events", `org_id IN (${PAID_ORGS_SQL})`],
    ["event_holes", `event_id IN (${PAID_EVENTS})`],
    ["teams", `event_id IN (${PAID_EVENTS})`],
    ["hole_scores", `team_id IN (${PAID_TEAMS})`],
    ["player_hole_scores", `team_id IN (${PAID_TEAMS})`],
    ["hole_your_holes", `team_id IN (${PAID_TEAMS})`],
    ["team_mulligans", `team_id IN (${PAID_TEAMS})`],
    ["sponsors", `event_id IN (${PAID_EVENTS})`],
    ["event_bets", `event_id IN (${PAID_EVENTS})`],
    ["game_points", `event_id IN (${PAID_EVENTS})`],
    ["wolf_picks", `event_id IN (${PAID_EVENTS})`],
    ["event_view_counts", `event_id IN (${PAID_EVENTS})`],
    ["audit_log", `created_at >= '${auditSince}'`]
  ];
}
__name(backupTables, "backupTables");
var missingTable = /* @__PURE__ */ __name((e) => /no such table/i.test(String(e?.message || e)), "missingTable");
async function readTable(db, name, where) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const sql = `SELECT * FROM ${name}${where ? ` WHERE ${where}` : ""} ORDER BY rowid LIMIT ${PAGE} OFFSET ${offset}`;
    const { results } = await db.prepare(sql).all();
    rows.push(...results || []);
    if (!results || results.length < PAGE) return rows;
  }
}
__name(readTable, "readTable");
async function collect(db, nowMs = Date.now()) {
  const tables = {};
  const skipped = [];
  for (const [name, where] of backupTables(nowMs)) {
    if (NEVER_COPY.includes(name)) throw new Error(`refusing to copy ${name}`);
    try {
      tables[name] = await readTable(db, name, where);
    } catch (e) {
      if (missingTable(e)) skipped.push(name);
      else throw e;
    }
  }
  let schemaMax = null;
  const mig = tables.schema_migrations || [];
  for (const r of mig) if (r.name && (!schemaMax || r.name > schemaMax)) schemaMax = r.name;
  return { version: 1, made_at: new Date(nowMs).toISOString(), schema_max: schemaMax, skipped, tables };
}
__name(collect, "collect");
async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
__name(gzip, "gzip");
function backupKey(nowMs = Date.now()) {
  return `backup/${new Date(nowMs).toISOString().slice(0, 10)}.json.gz`;
}
__name(backupKey, "backupKey");
async function ntfy(env, title, body, fetchFn) {
  const topic = alertTopic(env);
  if (!topic) return;
  try {
    await fetchFn(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: "POST", headers: { Title: title, Tags: "floppy_disk" }, body });
  } catch {
  }
}
__name(ntfy, "ntfy");
async function saveState(db, ok, detail, nowIso) {
  try {
    await db.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES ('backup', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status,
         fails = CASE WHEN excluded.status = 'ok' THEN 0 ELSE monitor_state.fails + 1 END,
         last_ok_at = COALESCE(excluded.last_ok_at, monitor_state.last_ok_at),
         last_fail_at = COALESCE(excluded.last_fail_at, monitor_state.last_fail_at),
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(ok ? "ok" : "down", ok ? 0 : 1, ok ? nowIso : null, ok ? null : nowIso, String(detail).slice(0, 200), nowIso).run();
  } catch (e) {
    console.warn("backup: monitor_state not written", String(e?.message || e));
  }
}
__name(saveState, "saveState");
async function runBackup(env, { nowMs = Date.now(), fetchFn = fetch } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  try {
    if (!env.DB || !env.BACKUPS) throw new Error("DB or BACKUPS binding missing");
    const copy = await collect(env.DB, nowMs);
    const rows = Object.values(copy.tables).reduce((n, t) => n + t.length, 0);
    const bytes = await gzip(JSON.stringify(copy));
    if (bytes.byteLength > MAX_BYTES) {
      const detail2 = `backup too big: ${bytes.byteLength} bytes, ${rows} rows, nothing written`;
      await saveState(env.DB, false, detail2, nowIso);
      await ntfy(env, "Fairways Live: backup too big", detail2, fetchFn);
      return { ok: false, detail: detail2 };
    }
    const key = backupKey(nowMs);
    const metadata = { tables: Object.keys(copy.tables).length, rows, bytes: bytes.byteLength, schema_max: copy.schema_max };
    await env.BACKUPS.put(key, bytes, { expirationTtl: BACKUP_TTL_SEC, metadata });
    const back = await env.BACKUPS.get(key, { type: "arrayBuffer" });
    if (!back || back.byteLength !== bytes.byteLength) throw new Error("read-back size did not match");
    const detail = `ok: ${rows} rows, ${bytes.byteLength} bytes, ${key}`;
    await saveState(env.DB, true, detail, nowIso);
    return { ok: true, key, ...metadata };
  } catch (e) {
    const detail = `backup failed: ${String(e?.message || e).slice(0, 150)}`;
    if (env.DB) await saveState(env.DB, false, detail, nowIso);
    await ntfy(env, "Fairways Live: backup failed", detail, fetchFn);
    return { ok: false, detail };
  }
}
__name(runBackup, "runBackup");

// checks.js
var FAILS_TO_ALERT = 2;
var DETAIL_MAX = 200;
var LABELS = {
  home: "home page",
  board: "live leaderboard API",
  admin: "admin lock (Access)",
  sweep: "Free 72-hour sweep",
  mail: "request email Worker",
  alerts: "phone alerts setting"
};
function short(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX);
}
__name(short, "short");
var pass = /* @__PURE__ */ __name((detail = "ok") => ({ ok: true, detail: short(detail) }), "pass");
var fail = /* @__PURE__ */ __name((detail, extra = {}) => ({ ok: false, detail: short(detail), ...extra }), "fail");
function checkHome(res, text) {
  if (!res) return fail("no answer");
  if (res.status !== 200) return fail(`HTTP ${res.status}`);
  const body = String(text || "");
  if (!body.includes('<div id="root">')) return fail("page shell missing");
  if (!/src="\/assets\/[^"]+\.js"/.test(body)) return fail("main script missing");
  return pass(`HTTP 200`);
}
__name(checkHome, "checkHome");
function checkBoard(res, text) {
  if (!res) return fail("no answer");
  if (res.status !== 200) return fail(`HTTP ${res.status}`);
  let data;
  try {
    data = JSON.parse(String(text || ""));
  } catch {
    return fail("not JSON");
  }
  if (!data || typeof data !== "object" || !("event" in data)) return fail("no event in reply");
  return pass("HTTP 200");
}
__name(checkBoard, "checkBoard");
function checkAdmin(res) {
  if (!res) return fail("no answer");
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    const loc = res.headers?.get?.("location") || "";
    let host = "";
    try {
      host = new URL(loc).hostname;
    } catch {
      host = "";
    }
    if (host === "cloudflareaccess.com" || host.endsWith(".cloudflareaccess.com")) return pass(`HTTP ${res.status} to Access`);
    return fail(`HTTP ${res.status} redirect not to Access`);
  }
  if (res.status === 200) return fail("admin answered without the Access sign-in", { immediate: true, priority: "urgent" });
  return fail(`HTTP ${res.status}`);
}
__name(checkAdmin, "checkAdmin");
function minutesBetween(fromIso, toIso) {
  const a = Date.parse(fromIso || "");
  const b = Date.parse(toIso || "");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(1, Math.round((b - a) / 6e4));
}
__name(minutesBetween, "minutesBetween");
function nextState(checkId, prev, result, nowIso) {
  const base = prev || { check_id: checkId, status: "ok", fails: 0, last_ok_at: null, last_fail_at: null, last_detail: null };
  const label = LABELS[checkId] || checkId;
  if (result.ok) {
    const state2 = { ...base, check_id: checkId, status: "ok", fails: 0, last_ok_at: nowIso, last_detail: short(result.detail), updated_at: nowIso };
    if (base.status === "down") {
      const mins = minutesBetween(base.last_ok_at, nowIso);
      return { state: state2, alert: { title: `Fairways Live: ${label} back up`, body: mins ? `${label} is back up after about ${mins} min.` : `${label} is back up.`, priority: "default" } };
    }
    return { state: state2, alert: null };
  }
  const fails = Number(base.fails || 0) + 1;
  const state = { ...base, check_id: checkId, fails, last_fail_at: nowIso, last_detail: short(result.detail), updated_at: nowIso };
  if (base.status === "down") return { state: { ...state, status: "down" }, alert: null };
  if (result.immediate || fails >= FAILS_TO_ALERT) {
    const why = result.immediate ? short(result.detail) : `failed twice in a row: ${short(result.detail)}`;
    return {
      state: { ...state, status: "down" },
      alert: { title: `Fairways Live: ${label} down`, body: `${label} ${why}`, priority: result.priority || "high" }
    };
  }
  return { state: { ...state, status: "ok" }, alert: null };
}
__name(nextState, "nextState");
var CRONS = {
  CHECKS: "*/5 * * * *",
  SWEEP: "7 * * * *",
  MAIL: "17 11 * * *",
  BACKUP: "29 9 * * 1"
};
function jobsFor(cron) {
  if (cron === CRONS.CHECKS) return ["checks"];
  if (cron === CRONS.SWEEP) return ["sweep"];
  if (cron === CRONS.MAIL) return ["mail"];
  if (cron === CRONS.BACKUP) return ["backup"];
  return [];
}
__name(jobsFor, "jobsFor");

// worker.js
var TIMEOUT_MS = 1e4;
var UA = "fairways-ops-monitor";
var SWEEP_LIMIT2 = 50;
var memory = /* @__PURE__ */ new Map();
var warnedNoTable = false;
function _resetMemory() {
  memory.clear();
  warnedNoTable = false;
  proofSentFor = null;
}
__name(_resetMemory, "_resetMemory");
async function loadState(env, checkId) {
  try {
    const row = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind(checkId).first();
    return row || null;
  } catch (e) {
    if (!warnedNoTable) {
      console.warn("[fairways-ops] monitor_state unavailable, keeping state in memory:", short(e?.message || e));
      warnedNoTable = true;
    }
    return memory.get(checkId) || null;
  }
}
__name(loadState, "loadState");
async function saveState2(env, s) {
  memory.set(s.check_id, s);
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(s.check_id, s.status, s.fails, s.last_ok_at ?? null, s.last_fail_at ?? null, s.last_detail ?? null, s.updated_at).run();
  } catch {
  }
}
__name(saveState2, "saveState");
async function pushAlert(env, alert, fetcher = fetch) {
  const topic = alertTopic(env);
  console.log(`[fairways-ops] ${alert.title}: ${alert.body}`);
  if (!topic) return { skipped: "no topic" };
  try {
    const r = await fetcher(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers: {
        Title: alert.title,
        Priority: alert.priority || "high",
        Tags: alert.title.endsWith("back up") || alert.title.endsWith("alerts on") ? "white_check_mark,golf" : "warning,golf"
      },
      body: alert.body
    });
    return { ntfy: r.status };
  } catch (e) {
    console.error("[fairways-ops] ntfy failed:", short(e?.message || e));
    return { ntfy_error: short(e?.message || e) };
  }
}
__name(pushAlert, "pushAlert");
async function get(fetcher, url, init = {}) {
  try {
    const res = await fetcher(url, {
      ...init,
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    return { res, text: init.redirect === "manual" ? "" : await res.text() };
  } catch (e) {
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    return { res: null, error: timeout ? "timeout" : `network error: ${short(e?.message || e)}` };
  }
}
__name(get, "get");
var orFail = /* @__PURE__ */ __name((r, check) => r.res ? check() : { ok: false, detail: r.error || "no answer" }, "orFail");
async function record(env, checkId, result, nowIso, fetcher) {
  const prev = await loadState(env, checkId);
  const { state, alert } = nextState(checkId, prev, result, nowIso);
  await saveState2(env, state);
  if (alert) await pushAlert(env, alert, fetcher);
  return { state, alert };
}
__name(record, "record");
async function runChecks(env, { fetcher = fetch, nowIso = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  const site = String(env.SITE || "https://fairwayslive.com").replace(/\/$/, "");
  const board = String(env.MONITOR_BOARD || "");
  const [home, lb, admin] = await Promise.all([
    get(fetcher, site + "/"),
    board ? get(fetcher, site + board) : Promise.resolve(null),
    get(fetcher, site + "/admin", { redirect: "manual" })
  ]);
  const results = {
    home: orFail(home, () => checkHome(home.res, home.text)),
    // No MONITOR_BOARD = no live event to watch yet (Dec 21, 2026: test and
    // WeaverRidge events removed). The board check reports "off", never down.
    board: lb ? orFail(lb, () => checkBoard(lb.res, lb.text)) : { ok: true, detail: "off: no event set" },
    admin: orFail(admin, () => checkAdmin(admin.res))
  };
  const out = {};
  for (const [id, r] of Object.entries(results)) out[id] = await record(env, id, r, nowIso, fetcher);
  out.alerts = await recordAlertsSetting(env, nowIso, fetcher);
  return out;
}
__name(runChecks, "runChecks");
var proofSentFor = null;
function _resetProof() {
  proofSentFor = null;
}
__name(_resetProof, "_resetProof");
async function fingerprint(topic) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`fairways-alerts:${topic}`));
  return [...new Uint8Array(d)].slice(0, 4).map((x) => x.toString(16).padStart(2, "0")).join("");
}
__name(fingerprint, "fingerprint");
async function saveAlertsRow(env, state) {
  memory.set("alerts", state);
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(state.check_id, state.status, state.fails, state.last_ok_at ?? null, state.last_fail_at ?? null, state.last_detail ?? null, state.updated_at).run();
    return true;
  } catch {
    return false;
  }
}
__name(saveAlertsRow, "saveAlertsRow");
async function recordAlertsSetting(env, nowIso = (/* @__PURE__ */ new Date()).toISOString(), fetcher = fetch) {
  let prev = null;
  let readOk = true;
  try {
    prev = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind("alerts").first();
  } catch {
    readOk = false;
  }
  const topic = alertTopic(env);
  const base = { check_id: "alerts", fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  if (!topic) {
    const state = { ...base, status: "off", last_fail_at: nowIso, last_detail: "phone alerts OFF: ALERT_TOPIC_SECRET missing or not a valid long topic" };
    await saveAlertsRow(env, state);
    return state;
  }
  const mark = await fingerprint(topic);
  const onDetail = `phone alerts on [${mark}]`;
  if (prev?.status === "ok" && String(prev.last_detail || "").includes(`[${mark}]`)) {
    const state = { ...base, status: "ok", last_ok_at: nowIso, last_detail: onDetail };
    await saveAlertsRow(env, state);
    return state;
  }
  const waiting = { ...base, status: "unproved", last_detail: `phone alerts set [${mark}], proof push not accepted yet` };
  if (!readOk || proofSentFor === mark) {
    await saveAlertsRow(env, waiting);
    return waiting;
  }
  if (!await saveAlertsRow(env, waiting)) return waiting;
  const r = await pushAlert(env, { title: "Fairways Live: outage alerts on", body: "The site monitor can reach this phone. Nothing is wrong.", priority: "low" }, fetcher);
  if (typeof r.ntfy === "number" && r.ntfy < 300) {
    proofSentFor = mark;
    const state = { ...base, status: "ok", last_ok_at: nowIso, last_detail: onDetail };
    await saveAlertsRow(env, state);
    return state;
  }
  const refused = { ...waiting, last_fail_at: nowIso, last_detail: `phone alerts set [${mark}], proof push refused (${r.ntfy ? `HTTP ${r.ntfy}` : "no answer"}); trying again next run` };
  await saveAlertsRow(env, refused);
  return refused;
}
__name(recordAlertsSetting, "recordAlertsSetting");
async function runSweepJob(env, { fetcher = fetch, nowIso = (/* @__PURE__ */ new Date()).toISOString(), sweep = runSweep } = {}) {
  let result;
  try {
    const counts = await sweep(env, { limit: SWEEP_LIMIT2 });
    logCounts(counts);
    result = counts.enabled ? { ok: true, detail: `cleared ${counts.rounds_removed} rounds, ${counts.groups_removed} groups` } : { ok: true, detail: `test mode: ${counts.expired} expired, nothing deleted` };
  } catch (e) {
    result = { ok: false, detail: `sweep error: ${short(e?.message || e)}` };
  }
  return record(env, "sweep", result, nowIso, fetcher);
}
__name(runSweepJob, "runSweepJob");
async function runMailJob(env, { fetcher = fetch, nowIso = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  let result;
  if (!env.MAIL_WORKER?.fetch) {
    result = { ok: false, detail: "MAIL_WORKER binding missing", immediate: true };
  } else {
    try {
      const r = await env.MAIL_WORKER.fetch("https://fairways-mail/health", { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const t = (await r.text()).trim();
      result = r.status === 200 && t === "ok" ? { ok: true, detail: "HTTP 200" } : { ok: false, detail: `HTTP ${r.status}`, immediate: true };
    } catch (e) {
      result = { ok: false, detail: `no answer: ${short(e?.message || e)}`, immediate: true };
    }
  }
  return record(env, "mail", result, nowIso, fetcher);
}
__name(runMailJob, "runMailJob");
async function runJobs(cron, env, deps = {}) {
  const out = {};
  for (const job of jobsFor(cron)) {
    try {
      if (job === "checks") out.checks = await runChecks(env, deps);
      if (job === "sweep") out.sweep = await runSweepJob(env, deps);
      if (job === "mail") out.mail = await runMailJob(env, deps);
      if (job === "backup") out.backup = await runBackup(env);
    } catch (e) {
      console.error(`[fairways-ops] ${job} failed:`, short(e?.message || e));
    }
  }
  return out;
}
__name(runJobs, "runJobs");
var worker_default = {
  async fetch() {
    return new Response("not found", { status: 404 });
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runJobs(event.cron, env));
  }
};
export {
  LABELS,
  _resetMemory,
  _resetProof,
  worker_default as default,
  loadState,
  pushAlert,
  recordAlertsSetting,
  runChecks,
  runJobs,
  runMailJob,
  runSweepJob,
  saveState2 as saveState
};
//# sourceMappingURL=worker.js.map
