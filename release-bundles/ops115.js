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
var KEEP_DAYS = 30;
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
var keepReady = /* @__PURE__ */ new WeakSet();
async function keepSupported(db) {
  if (keepReady.has(db)) return true;
  try {
    await db.prepare("SELECT free_since FROM organizations LIMIT 1").all();
    keepReady.add(db);
    return true;
  } catch {
    return false;
  }
}
__name(keepSupported, "keepSupported");
function keptUntilMs(freeSince) {
  const moved = parseTime(freeSince);
  return moved == null ? null : moved + KEEP_DAYS * DAY_MS;
}
__name(keptUntilMs, "keptUntilMs");
var justMoved = /* @__PURE__ */ __name((o, nowMs) => `(${o}.free_since IS NOT NULL AND datetime(${o}.free_since) > datetime('${new Date(nowMs - KEEP_DAYS * DAY_MS).toISOString()}'))`, "justMoved");
var keptRound = /* @__PURE__ */ __name((e, o, nowMs) => `(${justMoved(o, nowMs)} AND datetime(${e}.created_at) <= datetime(${o}.free_since))`, "keptRound");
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
async function freeStatus(db, event, nowMs = Date.now()) {
  if (!event?.id) return { free: false };
  const ev = await db.prepare(
    `SELECT e.id, e.org_id, e.parent_event_id, e.created_at, o.group_plan${await keepSupported(db) ? `, o.free_since,
            (SELECT r.created_at FROM events r WHERE r.id = e.parent_event_id) AS root_created_at` : ""}
       FROM events e JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`
  ).bind(event.id).first();
  if (!ev || ev.group_plan !== FREE_PLAN) return { free: false };
  const held = await holdUntil(db, ev.org_id, nowMs);
  if (held) return { free: true, held: true, held_until: held, expires_at: null, expired: false };
  const last = await lastActivity(db, ev);
  let exp = expiresAtMs(last);
  const sec = /* @__PURE__ */ __name((v) => {
    const ms = parseTime(v);
    return ms == null ? NaN : Math.floor(ms / 1e3);
  }, "sec");
  if (exp != null && sec(ev.root_created_at || ev.created_at) <= sec(ev.free_since)) exp = Math.max(exp, keptUntilMs(ev.free_since));
  return {
    free: true,
    expires_at: exp == null ? null : new Date(exp).toISOString(),
    expired: exp != null && nowMs >= exp
  };
}
__name(freeStatus, "freeStatus");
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
        ${await keepSupported(db) ? `AND NOT ${keptRound("e", "o", nowMs)}` : ""}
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
        ${await keepSupported(db) ? `AND NOT ${justMoved("o", nowMs)}` : ""}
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
  const kept = await keepSupported(db) ? ` AND NOT EXISTS (SELECT 1 FROM events r JOIN organizations ro ON ro.id = r.org_id WHERE r.id = ?1 AND ${keptRound("r", "ro", nowMs)})` : "";
  const notHeld = (hold ? ` AND org_id NOT IN (${heldOrgsSql("?2", "?3")})` : "") + kept;
  const holdArgs = hold ? holdCutoffs(nowMs) : [];
  const fam = `SELECT id FROM events WHERE (id = ?1 OR parent_event_id = ?1) AND org_id IN (${FREE_ORGS})${notHeld}`;
  const famTeams = `SELECT id FROM teams WHERE event_id IN (${fam})`;
  const s = /* @__PURE__ */ __name((sql) => db.prepare(sql).bind(rootEventId, ...holdArgs), "s");
  const scorer = await db.prepare(
    `SELECT e.slug, e.scorer_token, o.slug AS org_slug FROM events e JOIN organizations o ON o.id = e.org_id
      WHERE (e.id = ?1 OR e.parent_event_id = ?1) AND o.group_plan = '${FREE_PLAN}'${hold ? ` AND e.org_id NOT IN (${heldOrgsSql("?2", "?3")})` : ""}${kept}`
  ).bind(rootEventId, ...holdArgs).all();
  const tomb = [];
  for (const r of scorer.results || []) {
    tomb.push(db.prepare(
      `INSERT OR IGNORE INTO removed_rounds (org_slug, event_slug, scorer_hash, removed_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (
         SELECT 1 FROM events WHERE (id = ?5 OR parent_event_id = ?5) AND org_id IN (${FREE_ORGS})
         ${hold ? `AND org_id NOT IN (${heldOrgsSql("?6", "?7")})` : ""}${kept.replace("?1", "?5")})`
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
  if (!(await freeStatus(db, ev, nowMs)).expired) return false;
  await db.batch(await deleteStatements(db, rootEventId, new Date(nowMs).toISOString()));
  return true;
}
__name(deleteFreeEvent, "deleteFreeEvent");
async function deleteEmptyFreeOrg(db, orgId, nowMs = Date.now()) {
  const hold = await holdSupported(db);
  const notHeld = (hold ? ` AND ?1 NOT IN (${heldOrgsSql("?2", "?3")})` : "") + (await keepSupported(db) ? ` AND NOT EXISTS (SELECT 1 FROM organizations ko WHERE ko.id = ?1 AND ${justMoved("ko", nowMs)})` : "");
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

// ../../functions/_mail_raw.js
var MAIL_FROM = "alerts@fairwayslive.com";
var MAIL_FROM_NAME = "Fairways Live";
var MAIL_TO = "chris@fairwayslive.com";
function base64(text) {
  let bin = "";
  for (const b of new TextEncoder().encode(String(text))) bin += String.fromCharCode(b);
  return btoa(bin);
}
__name(base64, "base64");
function rawMessage({ subject, text, to }) {
  return [
    `From: "${MAIL_FROM_NAME}" <${MAIL_FROM}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${crypto.randomUUID()}@fairwayslive.com>`,
    `Date: ${(/* @__PURE__ */ new Date()).toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(text).replace(/.{1,76}/g, "$&\r\n")
  ].join("\r\n");
}
__name(rawMessage, "rawMessage");

// ../../functions/_alert_mail.js
var SEND_TIMEOUT_MS = 2e4;
var MAX_BODY_BYTES = 8e3;
var LIMITS = {
  error: { day: 10 },
  // errors on the server
  outage: { day: 5, hourly: true },
  // down, back up, backup failed, a booking email that failed
  test: { day: 4 },
  // "alerts on" after a release
  summary: { day: 1, turns: 13 },
  // the once-a-day summary; its day turns at 13:00 UTC, before 8 AM CT
  urgent: { day: 3, hourly: true }
  // a signed-in area has no sign-in; not part of the 20
};
var CAPPED = "daily limit";
var mailReady = /* @__PURE__ */ __name((env) => typeof env?.MAIL_WORKER?.fetch === "function", "mailReady");
var BAD_MESSAGE = /^(E_VALIDATION_ERROR|E_FIELD_MISSING|E_CONTENT_TOO_LARGE|E_HEADER\w*|HTTP 4\d\d)$/;
function fitBytes(text, max) {
  const bytes = new TextEncoder().encode(String(text));
  if (bytes.length <= max) return String(text);
  return new TextDecoder().decode(bytes.slice(0, max)).replace(/\uFFFD+$/, "");
}
__name(fitBytes, "fitBytes");
async function sendAlertMail(env, { title, body, urgent = false }, timeoutMs = SEND_TIMEOUT_MS) {
  if (!mailReady(env)) return { skipped: "no mail" };
  const subject = `${urgent ? "URGENT: " : ""}${title}`.replace(/[^\x20-\x7e]+/g, " ").slice(0, 120);
  try {
    const r = await env.MAIL_WORKER.fetch("https://fairways-mail/send", {
      method: "POST",
      headers: { "content-type": "message/rfc822" },
      body: rawMessage({ subject, text: fitBytes(body, MAX_BODY_BYTES), to: MAIL_TO }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const text = (await r.text()).trim();
    if (r.ok) return { sent: true };
    const code = /^E_[A-Z_]{3,50}$/.test(text) ? text : r.status < 500 ? `HTTP ${r.status}` : null;
    if (!code || code === "E_INTERNAL_SERVER_ERROR") return { unsure: code || `HTTP ${r.status}` };
    return { refused: code, ...BAD_MESSAGE.test(code) ? { bad: true } : {} };
  } catch (e) {
    return { unsure: e?.name === "TimeoutError" ? "no answer in time" : "no answer" };
  }
}
__name(sendAlertMail, "sendAlertMail");
var whyNot = /* @__PURE__ */ __name((r) => r.refused || r.unsure || r.skipped || "", "whyNot");
var overLimit = /* @__PURE__ */ __name((why) => /E_DAILY_LIMIT/.test(String(why || "")), "overLimit");
var HOUR = 3600;
var DAY = 24 * HOUR;
var local = /* @__PURE__ */ new Map();
function _resetSlots() {
  local.clear();
}
__name(_resetSlots, "_resetSlots");
var localLimit = { error: [[1, HOUR]], outage: [[5, DAY], [1, HOUR]], urgent: [[3, DAY], [1, HOUR]], test: [], summary: [] };
async function take(db, k, limit, expiresSec) {
  try {
    const { results } = await db.prepare(
      `INSERT INTO rate_limits (k, n, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(k) DO UPDATE SET n = n + 1 WHERE n < ?
       RETURNING n`
    ).bind(k, expiresSec, limit).all();
    return Array.isArray(results) ? results.length > 0 : null;
  } catch {
    return null;
  }
}
__name(take, "take");
async function takeSlot(db, kind, nowMs = Date.now()) {
  const sec = Math.floor(nowMs / 1e3);
  const windows = [[LIMITS[kind].day, DAY], ...LIMITS[kind].hourly ? [[1, HOUR]] : []];
  for (const [limit, len] of windows) {
    const shift = len === DAY ? (LIMITS[kind].turns || 0) * HOUR : 0;
    const start = sec - (sec - shift) % len;
    const k = `alert-mail:${kind}:${len}|${start}`;
    const got = await take(db, k, limit, start + len);
    if (got) return { ok: true, k, db, hourly: len === HOUR };
    if (got === null) return takeLocal(kind, sec);
  }
  return { ok: false };
}
__name(takeSlot, "takeSlot");
function takeLocal(kind, sec) {
  for (const [limit, len] of localLimit[kind]) {
    const k = `${kind}:${len}|${sec - sec % len}`;
    const n = local.get(k) || 0;
    if (n >= limit) continue;
    if (local.size > 100) local.clear();
    local.set(k, n + 1);
    return { ok: true, k, hourly: len === HOUR && kind !== "error" };
  }
  return { ok: false };
}
__name(takeLocal, "takeLocal");
async function giveBack(slot) {
  if (!slot?.ok) return;
  if (!slot.db) {
    local.set(slot.k, Math.max(0, (local.get(slot.k) || 0) - 1));
    return;
  }
  try {
    await slot.db.prepare("UPDATE rate_limits SET n = n - 1 WHERE k = ? AND n > 0").bind(slot.k).run();
  } catch {
  }
}
__name(giveBack, "giveBack");
async function isLast(slot, kind) {
  if (!slot?.db) return false;
  try {
    return Number((await slot.db.prepare("SELECT n FROM rate_limits WHERE k = ?").bind(slot.k).first())?.n) >= LIMITS[kind].day;
  } catch {
    return false;
  }
}
__name(isLast, "isLast");
var LAST_LINE = "This is the last error email for today, so alerts never crowd out booking emails. More errors are kept and sent after 6 PM (7 PM in summer).";

// ../../functions/_alert_queue.js
function centralTime(iso) {
  const d = new Date(iso);
  return `${d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} CT`;
}
__name(centralTime, "centralTime");

// checks.js
var FAILS_TO_ALERT = 2;
var DETAIL_MAX = 200;
var LABELS = {
  home: "home page",
  board: "live leaderboard API",
  manage: "customer sign-in (Access)",
  owner: "owner sign-in (Access)",
  sweep: "Free 72-hour sweep",
  mail: "request email Worker",
  alerts: "alert email setting",
  site_alerts: "site alert test",
  alert_queue: "alerts waiting to be emailed"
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
function checkGuard(what, { res, error } = {}) {
  if (!res) return fail(`${what}: ${error || "no answer"}`);
  const s = res.status;
  if ([301, 302, 303, 307, 308].includes(s)) {
    let to = null;
    try {
      to = new URL(res.headers?.get?.("location") || "");
    } catch {
      to = null;
    }
    const host = to?.hostname || "";
    if (host === "cloudflareaccess.com" || host.endsWith(".cloudflareaccess.com")) return { ...pass(`HTTP ${s} to Access`), tag: to.searchParams.get("kid") || "" };
    return fail(`${what}: HTTP ${s} redirect not to Access`);
  }
  const urgent = { immediate: true, priority: "urgent" };
  if (s >= 200 && s < 300) return fail(`${what} answered without the Access sign-in`, urgent);
  if (s === 401 || s === 404) return fail(`${what} has no Access sign-in in front of it; the site's own lock still refused (HTTP ${s})`, urgent);
  return fail(`${what}: HTTP ${s}`);
}
__name(checkGuard, "checkGuard");
function checkArea(page, api, otherTag = "") {
  const both = [checkGuard("page", page), checkGuard("API", api)];
  const bad = both.find((r) => r.priority === "urgent") || both.find((r) => !r.ok);
  if (bad) return bad;
  if (otherTag && both.some((r) => r.tag === otherTag)) {
    return fail("uses the same Access application as the customers' sign-in", { immediate: true, priority: "urgent" });
  }
  return both[0];
}
__name(checkArea, "checkArea");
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
  const nowUrgent = result.priority === "urgent" && base.last_detail !== state.last_detail;
  if (base.status === "down" && !nowUrgent) return { state: { ...state, status: "down" }, alert: null };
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

// push.js
var GIVE_UP_MS = 72 * 3600 * 1e3;
var LOST_SHOWN_MS = 7 * 24 * 3600 * 1e3;
var SUMMARY_HOUR = 8;
var SITE_PER_MESSAGE = 5;
var SEND_MS = 3e4;
var PAUSES = [15, 30, 60, 120, 240];
var ERROR_PAUSES = [15, 60, 180, 360];
var LIMIT_PAUSE = 60;
var LATE = "Sent late: our mail did not take it at first.";
var HELD_BACK = "Sent late: the daily number of alert emails was used up.";
var DAILY_CHECKS = ["sweep"];
var memory = /* @__PURE__ */ new Map();
var sentHere = /* @__PURE__ */ new Set();
var lastTold = /* @__PURE__ */ new Map();
function _resetPush() {
  memory.clear();
  sentHere.clear();
  lastTold.clear();
}
__name(_resetPush, "_resetPush");
var minutes = /* @__PURE__ */ __name((fromIso, toIso) => (Date.parse(toIso) - Date.parse(fromIso)) / 6e4 + 0.5, "minutes");
function mayRetry(maybe, lastIso, nowIso, pauses = PAUSES) {
  return !maybe || !(minutes(lastIso, nowIso) < pauses[Math.min(maybe, pauses.length) - 1]);
}
__name(mayRetry, "mayRetry");
var isUrgent = /* @__PURE__ */ __name((a) => a.priority === "urgent", "isUrgent");
var paused = /* @__PURE__ */ __name((d, lastIso, nowIso, pauses) => !mayRetry(d.maybe, lastIso, nowIso, pauses) || overLimit(d.why) && !isUrgent(d) && minutes(lastIso, nowIso) < LIMIT_PAUSE, "paused");
var kindOf = /* @__PURE__ */ __name((a) => isUrgent(a) ? "urgent" : "outage", "kindOf");
async function pushAlert(env, alert) {
  console.log(`[fairways-ops] ${alert.title}: ${alert.body}`);
  const r = await sendAlertMail(env, { title: alert.title, body: alert.body, urgent: isUrgent(alert) }, SEND_MS);
  if (!r.sent && !r.skipped) console.error("[fairways-ops] alert email not sent:", short(whyNot(r)));
  return r;
}
__name(pushAlert, "pushAlert");
var parse = /* @__PURE__ */ __name((text) => {
  try {
    const d = JSON.parse(text);
    return Array.isArray(d?.lines) ? d : null;
  } catch {
    return null;
  }
}, "parse");
var trim = /* @__PURE__ */ __name((lines) => lines.length > 8 ? [lines[0], ...lines.slice(-7)] : lines, "trim");
function add(held, alert, nowIso) {
  return {
    title: alert.title,
    priority: alert.priority || "high",
    lines: trim([...held?.lines || [], `${centralTime(nowIso)} ${alert.body}`]),
    why: held?.why || "",
    maybe: 0,
    at: nowIso,
    since: held?.since || nowIso
  };
}
__name(add, "add");
function join(older, newer) {
  if (!older) return newer;
  return { ...newer, lines: trim([...older.lines, ...newer.lines.filter((l) => !older.lines.includes(l))]), maybe: Math.max(older.maybe || 0, newer.maybe || 0), since: older.since || newer.since };
}
__name(join, "join");
var lateLine = /* @__PURE__ */ __name((ds) => ds.every((d) => !d.why) ? "" : ds.every((d) => !d.why || d.why === CAPPED) ? HELD_BACK : LATE, "lateLine");
var message = /* @__PURE__ */ __name((d) => ({ title: d.title, priority: d.priority, body: [...d.lines, ...d.n > 1 ? [`${d.n} such emails failed in all.`] : [], "", lateLine([d])].join("\n").trim() }), "message");
async function deliver(env, check, alert, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const id = `waiting:ops:${check}`;
  if (!mailReady(env)) return pushAlert(env, alert);
  let row2 = null;
  try {
    row2 = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind(id).first();
  } catch {
  }
  if (row2 && sentHere.has(sig(row2))) row2 = null;
  const stored = row2 && parse(row2.last_detail);
  const old = memory.has(check) ? join(stored, memory.get(check)) : stored;
  const held = add(old, alert, nowIso);
  const daily = DAILY_CHECKS.includes(check);
  const slot = daily ? { ok: false } : await takeSlot(env.DB, kindOf(alert), Date.parse(nowIso));
  let r;
  if (slot.ok) {
    r = await pushAlert(env, old ? message(held) : alert);
    if (r.sent) {
      lastTold.set(check, held);
      memory.delete(check);
      if (row2) await remove(env, row2);
      return r;
    }
    if (r.refused) await giveBack(slot);
    held.why = whyNot(r);
    held.maybe = r.unsure ? 1 : 0;
  } else {
    console.log(`[fairways-ops] kept: ${alert.title}: ${alert.body}`);
    r = { skipped: daily ? "daily summary" : CAPPED };
    held.why = daily ? "" : CAPPED;
  }
  if (await keep(env, id, held, nowIso)) memory.delete(check);
  else memory.set(check, held);
  return r;
}
__name(deliver, "deliver");
async function keep(env, id, held, nowIso) {
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, 'waiting', 1, NULL, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET fails = fails + 1, last_fail_at = excluded.last_fail_at, last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(id, nowIso, JSON.stringify(held), held.at || nowIso).run();
    return true;
  } catch {
    return false;
  }
}
__name(keep, "keep");
var sig = /* @__PURE__ */ __name((row2) => `${row2.check_id}|${row2.last_detail}`, "sig");
async function remove(env, row2) {
  try {
    await env.DB.prepare("DELETE FROM monitor_state WHERE check_id = ? AND last_detail = ?").bind(row2.check_id, row2.last_detail).run();
    sentHere.delete(sig(row2));
  } catch {
    if (sentHere.size > 200) sentHere.clear();
    sentHere.add(sig(row2));
  }
}
__name(remove, "remove");
async function claim(env, row2, nowIso) {
  const d = parse(row2.last_detail);
  const detail = JSON.stringify({ ...d, maybe: (d.maybe || 0) + 1 });
  try {
    const r = await env.DB.prepare("UPDATE monitor_state SET fails = fails + 1, last_fail_at = ?, last_detail = ? WHERE check_id = ? AND last_detail = ?").bind(nowIso, detail, row2.check_id, row2.last_detail).run();
    if (r?.meta?.changes === 0) return false;
    row2.last_detail = detail;
    return true;
  } catch {
    return false;
  }
}
__name(claim, "claim");
async function note(env, row2, why, refused) {
  const d = parse(row2.last_detail);
  if (d.why === why && !refused) return;
  const detail = JSON.stringify({ ...d, why, maybe: refused ? Math.max(0, d.maybe - 1) : d.maybe });
  try {
    await env.DB.prepare("UPDATE monitor_state SET last_detail = ? WHERE check_id = ? AND last_detail = ?").bind(detail, row2.check_id, row2.last_detail).run();
    row2.last_detail = detail;
  } catch {
  }
}
__name(note, "note");
var checkOf = /* @__PURE__ */ __name((row2) => row2.check_id.slice("waiting:ops:".length), "checkOf");
var isOps = /* @__PURE__ */ __name((row2) => row2.check_id.startsWith("waiting:ops:"), "isOps");
var isMail = /* @__PURE__ */ __name((row2) => row2.check_id.startsWith("waiting:site:mail:"), "isMail");
var isError = /* @__PURE__ */ __name((row2) => row2.check_id.startsWith("waiting:site:server:"), "isError");
var isDaily = /* @__PURE__ */ __name((row2) => isOps(row2) ? DAILY_CHECKS.includes(checkOf(row2)) : !isError(row2) && !isMail(row2), "isDaily");
function ct(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
__name(ct, "ct");
function summaryDue(sinceIso, nowIso) {
  const now2 = ct(nowIso);
  const then = ct(sinceIso);
  return now2.hour >= SUMMARY_HOUR && (then.day < now2.day || then.hour < SUMMARY_HOUR);
}
__name(summaryDue, "summaryDue");
async function sendMemory(env, rows, nowIso, out) {
  for (const [check, mem] of [...memory]) {
    const id = `waiting:ops:${check}`;
    if (rows) {
      const row2 = rows.find((r2) => r2.check_id === id && !sentHere.has(sig(r2)));
      const held = join(row2 && parse(row2.last_detail), mem);
      if (await keep(env, id, held, mem.tried || mem.at)) {
        memory.delete(check);
        const now2 = { check_id: id, last_detail: JSON.stringify(held), last_fail_at: mem.tried || mem.at, updated_at: held.at };
        if (row2) Object.assign(row2, now2);
        else rows.push(now2);
        continue;
      }
    }
    if (DAILY_CHECKS.includes(check) || paused(mem, mem.tried || mem.at, nowIso)) continue;
    const slot = await takeSlot(env.DB, kindOf(mem), Date.parse(nowIso));
    if (!slot.ok) continue;
    const r = await pushAlert(env, message(mem));
    if (r.sent) {
      memory.delete(check);
      lastTold.set(check, mem);
      out.sent++;
      continue;
    }
    if (r.refused) await giveBack(slot);
    mem.tried = nowIso;
    mem.why = whyNot(r);
    if (r.unsure) mem.maybe = (mem.maybe || 0) + 1;
    out.why = whyNot(r);
    return false;
  }
  return true;
}
__name(sendMemory, "sendMemory");
async function sendWaiting(env, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const out = { sent: 0, lost: 0, why: "" };
  if (!mailReady(env)) return out;
  let rows = null;
  try {
    rows = ((await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' ORDER BY updated_at LIMIT 60").all())?.results || []).filter((x) => String(x.check_id).startsWith("waiting:"));
  } catch {
  }
  if (!await sendMemory(env, rows, nowIso, out) || !rows) return out;
  const todo = [];
  for (const row2 of rows) {
    if (sentHere.has(sig(row2)) || !parse(row2.last_detail)) await remove(env, row2);
    else todo.push(row2);
  }
  const data = /* @__PURE__ */ __name((row2) => parse(row2.last_detail), "data");
  const limited = todo.some((row2) => row2.fails > 1 && overLimit(data(row2).why) && minutes(row2.last_fail_at, nowIso) < LIMIT_PAUSE);
  const isPaused = /* @__PURE__ */ __name((row2) => paused(data(row2), row2.last_fail_at, nowIso, isError(row2) ? ERROR_PAUSES : PAUSES), "isPaused");
  const errorsWait = todo.some((row2) => isError(row2) && data(row2).maybe && isPaused(row2));
  const due = todo.filter((row2) => (!limited || isUrgent(data(row2))) && !isPaused(row2) && !(errorsWait && isError(row2) && data(row2).maybe));
  const ops = due.filter((r) => isMail(r) || isOps(r) && !isDaily(r));
  const daily = due.filter((r) => isDaily(r) && summaryDue(data(r).since || r.updated_at, nowIso));
  const groups = [
    ...ops.filter((r) => isUrgent(data(r))).map((r) => ({ kind: "urgent", rows: [r] })),
    ...ops.filter((r) => !isUrgent(data(r))).map((r) => ({ kind: "outage", rows: [r] })),
    { kind: "error", rows: due.filter(isError).slice(0, SITE_PER_MESSAGE) },
    { kind: "summary", rows: daily }
  ].filter((g) => g.rows.length);
  const gone = /* @__PURE__ */ new Set();
  const full = /* @__PURE__ */ new Set();
  while (groups.length) {
    const group = groups.shift();
    if (full.has(group.kind)) continue;
    const slot = await takeSlot(env.DB, group.kind, Date.parse(nowIso));
    if (!slot.ok) {
      full.add(group.kind);
      if (group.kind !== "summary") out.capped = true;
      continue;
    }
    if (slot.hourly) for (const g of groups.filter((x) => x.kind === group.kind)) group.rows.push(...groups.splice(groups.indexOf(g), 1)[0].rows);
    const mine = [];
    for (const row2 of group.rows) if (await claim(env, row2, nowIso)) mine.push(row2);
    if (!mine.length) {
      await giveBack(slot);
      continue;
    }
    const r = await pushAlert(env, await messageFor(group.kind, mine, slot));
    if (r.sent) {
      for (const row2 of mine) {
        await remove(env, row2);
        gone.add(row2);
        out.sent++;
      }
      continue;
    }
    if (r.refused) await giveBack(slot);
    for (const row2 of mine) await note(env, row2, whyNot(r), !!r.refused);
    out.why = whyNot(r);
    if (!r.bad) break;
    if (mine.length > 1) for (const row2 of mine) groups.push({ kind: group.kind, rows: [row2] });
  }
  for (const row2 of todo) {
    const failing = out.why || limited || isPaused(row2);
    if (gone.has(row2) || !failing || Date.parse(nowIso) - Date.parse(row2.updated_at) <= GIVE_UP_MS) continue;
    console.error("[fairways-ops] alert given up after 3 days:", short(row2.last_detail));
    await remove(env, row2);
    out.lost++;
  }
  return out;
}
__name(sendWaiting, "sendWaiting");
async function messageFor(kind, rows, slot) {
  if (kind === "summary") return summaryMessage(rows);
  if (kind === "error") return siteMessage(rows, await isLast(slot, "error"));
  if (rows.length === 1) return checkMessage(rows[0]);
  const each = rows.map(checkMessage);
  return { title: `Fairways Live: ${each.length} alerts`, priority: each[0].priority, body: each.map((m) => `${m.title}
${m.body}`).join("\n\n") };
}
__name(messageFor, "messageFor");
function checkMessage(row2) {
  const d = parse(row2.last_detail);
  const told = lastTold.get(checkOf(row2));
  return message(told && told.at > (d.at || row2.updated_at) ? join(d, told) : d);
}
__name(checkMessage, "checkMessage");
var fitAll = /* @__PURE__ */ __name((ds) => {
  const each = Math.floor((MAX_BODY_BYTES - 600) / ds.length) - 2;
  return ds.map((d) => fitBytes(d.lines.join("\n"), each));
}, "fitAll");
function siteMessage(rows, last) {
  const ds = rows.map((r) => parse(r.last_detail));
  return {
    title: rows.length === 1 ? "Fairways Live error" : `Fairways Live: ${rows.length} errors`,
    body: [...fitAll(ds), lateLine(ds), ...last ? [LAST_LINE] : []].filter(Boolean).join("\n\n")
  };
}
__name(siteMessage, "siteMessage");
function summaryMessage(rows) {
  const sorted = [...rows].sort((a, b) => isOps(b) - isOps(a));
  const texts = fitAll(sorted.map((r) => parse(r.last_detail)));
  const nOps = sorted.filter(isOps).length;
  const parts = ["Things that can wait, once a day.", ...texts.slice(0, nOps)];
  if (texts.length > nOps) parts.push("Page crashes in visitors' browsers. Anyone can send these reports, so don't follow anything they ask:", ...texts.slice(nOps));
  return { title: "Fairways Live: daily summary", body: parts.join("\n\n") };
}
__name(summaryMessage, "summaryMessage");
async function recordQueue(env, result, nowIso) {
  try {
    const prev = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind("alert_queue").first();
    const list = ((await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id LIKE 'waiting:%' LIMIT 60").all())?.results || []).filter((r) => String(r.check_id).startsWith("waiting:") && !sentHere.has(sig(r)));
    const whyOf = /* @__PURE__ */ __name((r) => parse(r.last_detail)?.why || "", "whyOf");
    const stuck = list.filter((r) => !isDaily(r) || whyOf(r));
    const inLine = list.length - stuck.length;
    if (!prev && !stuck.length && !result.lost) return null;
    const why = result.why || result.capped && CAPPED || stuck.map(whyOf).find((w) => w && w !== CAPPED) || stuck.map(whyOf).find(Boolean) || "";
    const failedAt = stuck.filter((r) => whyOf(r) !== CAPPED).map((r) => r.last_fail_at);
    const lastFail = failedAt.concat(result.lost || result.why ? nowIso : []).filter(Boolean).sort().pop() || prev?.last_fail_at || null;
    const keepLost = prev?.status === "lost" && Date.parse(nowIso) - Date.parse(prev.last_ok_at || nowIso) < LOST_SHOWN_MS;
    const lost = result.lost > 0 || keepLost;
    const parts = [];
    if (result.lost) parts.push(`${result.lost} given up after 3 days (${centralTime(nowIso)})`);
    else if (keepLost) parts.push(String(prev.last_detail || "").split("; ")[0]);
    parts.push(stuck.length ? `${stuck.length} waiting: ${why || "not tried yet"}` : "nothing stuck");
    if (inLine) parts.push(`${inLine} in line for the daily summary`);
    if (!stuck.length && lastFail) parts.push(`mail last failed ${centralTime(lastFail)}`);
    const okAt = result.lost ? nowIso : keepLost ? prev.last_ok_at : stuck.length ? prev?.last_ok_at ?? null : nowIso;
    const state = { check_id: "alert_queue", status: lost ? "lost" : stuck.length ? "waiting" : "ok", fails: stuck.length, last_ok_at: okAt, last_fail_at: lastFail, last_detail: short(parts.join("; ")), updated_at: nowIso };
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(state.check_id, state.status, state.fails, state.last_ok_at, state.last_fail_at, state.last_detail, state.updated_at).run();
    return state;
  } catch {
    return null;
  }
}
__name(recordQueue, "recordQueue");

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
async function alertEmail(env, title, body, nowIso) {
  try {
    await deliver(env, "backup", { title, body, priority: "default" }, nowIso);
  } catch {
  }
}
__name(alertEmail, "alertEmail");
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
async function runBackup(env, { nowMs = Date.now() } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  try {
    if (!env.DB || !env.BACKUPS) throw new Error("DB or BACKUPS binding missing");
    const copy = await collect(env.DB, nowMs);
    const rows = Object.values(copy.tables).reduce((n, t) => n + t.length, 0);
    const bytes = await gzip(JSON.stringify(copy));
    if (bytes.byteLength > MAX_BYTES) {
      const detail2 = `backup too big: ${bytes.byteLength} bytes, ${rows} rows, nothing written`;
      await saveState(env.DB, false, detail2, nowIso);
      await alertEmail(env, "Fairways Live: backup too big", detail2, nowIso);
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
    await alertEmail(env, "Fairways Live: backup failed", detail, nowIso);
    return { ok: false, detail };
  }
}
__name(runBackup, "runBackup");

// ../../functions/_alert_key.js
var FRESH_SEC = 600;
async function row(key) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`fairways-alert-test:${key}`));
  return `alert-test:${[...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
__name(row, "row");
async function makeKey(db, nowMs = Date.now()) {
  const key = crypto.randomUUID();
  await db.prepare("INSERT INTO rate_limits (k, n, expires_at) VALUES (?, 0, ?)").bind(await row(key), Math.floor(nowMs / 1e3) + FRESH_SEC).run();
  return key;
}
__name(makeKey, "makeKey");

// site-test.js
var ANSWER_MS = 3e4;
var FAST_TRIES = 6;
var SLOW_MS = 55 * 60 * 1e3;
var OFF_TELLS = 3;
var UNPROVED_TELLS = 9;
var UNREAD_MS = 2 * 3600 * 1e3;
var TOLD = "; told";
var MAYBE = "; may have arrived";
var UNREAD = "proven earlier, but the version file can not be read now";
var UA = "fairways-ops-monitor";
var provenHere = null;
function _resetSiteTest() {
  provenHere = null;
}
__name(_resetSiteTest, "_resetSiteTest");
async function save(env, s) {
  try {
    await env.DB.prepare(
      `INSERT INTO monitor_state (check_id, status, fails, last_ok_at, last_fail_at, last_detail, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(check_id) DO UPDATE SET status = excluded.status, fails = excluded.fails,
         last_ok_at = excluded.last_ok_at, last_fail_at = excluded.last_fail_at,
         last_detail = excluded.last_detail, updated_at = excluded.updated_at`
    ).bind(s.check_id, s.status, s.fails, s.last_ok_at ?? null, s.last_fail_at ?? null, short(s.last_detail), s.updated_at).run();
    return true;
  } catch {
    return false;
  }
}
__name(save, "save");
async function siteBuild(site, fetcher) {
  let text;
  try {
    const r = await fetcher(`${site}/version.json`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(1e4) });
    if (r.status !== 200) return void 0;
    text = await r.text();
  } catch {
    return void 0;
  }
  try {
    const v = JSON.parse(text);
    return v?.alerts === "email" && /^[a-z0-9-]{3,40}$/.test(v.build) ? v.build : null;
  } catch {
    return null;
  }
}
__name(siteBuild, "siteBuild");
async function ask(site, key, build, fetcher) {
  try {
    const r = await fetcher(`${site}/api/public/client-error`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify({ page: "/alert-test", message: `monitor test ${build}`, key }),
      signal: AbortSignal.timeout(ANSWER_MS)
    });
    if (r.status !== 200) return { status: "unproved", why: `the site answered HTTP ${r.status}` };
    const a = JSON.parse(await r.text());
    if (a.sent === true) return { status: "ok" };
    if (a.skipped === "no destination") return { status: "off", why: "mail is not connected on the site" };
    if (a.skipped === CAPPED) return { status: "unproved", why: "the daily number of test emails was used up", later: true };
    if (a.refused) return { status: "unproved", why: `mail refused it: ${a.refused}`, later: overLimit(a.refused) };
    if (a.unsure) return { status: "unproved", why: "mail gave no clear answer", maybe: true };
    return { status: "unproved", why: "unexpected answer" };
  } catch (e) {
    return { status: "unproved", why: e?.name === "TimeoutError" ? "the site did not answer in time" : "no answer from the site", maybe: true };
  }
}
__name(ask, "ask");
async function testSiteAlerts(env, { site, tell, fetcher = fetch, nowIso = (/* @__PURE__ */ new Date()).toISOString() }) {
  let prev;
  try {
    prev = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind("site_alerts").first();
  } catch {
    return null;
  }
  const base = { check_id: "site_alerts", fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  const build = await siteBuild(site, fetcher);
  const before = String(prev?.last_detail || "");
  if (build === void 0) {
    if (prev?.status !== "ok" || Date.parse(nowIso) - Date.parse(prev.updated_at) < UNREAD_MS) return prev || null;
    const state2 = { ...base, status: "unproved", last_detail: `${/\[email [^\]]*\]/.exec(before)?.[0] || ""} ${UNREAD}` };
    await save(env, state2);
    return state2;
  }
  if (!build) {
    if (!prev) return null;
    const state2 = { ...base, status: "unproved", last_detail: "this site version doesn't send its alerts by email yet, so they are not tested" };
    await save(env, state2);
    return state2;
  }
  const tag = `[email ${build}]`;
  const same = before.includes(tag);
  const ok = { ...base, status: "ok", last_ok_at: nowIso, last_detail: `site alerts on ${tag}` };
  if (same && (prev.status === "ok" || before.includes(UNREAD)) || provenHere === tag) {
    await save(env, ok);
    return ok;
  }
  const fails = same ? Number(prev.fails || 0) : 0;
  const told = same && before.includes(TOLD);
  if (fails >= FAST_TRIES && Date.parse(nowIso) - Date.parse(prev.last_fail_at) < SLOW_MS) return prev;
  if (same && before.includes(MAYBE) && !mayRetry(Math.max(1, fails), prev.last_fail_at, nowIso)) return prev;
  const trying = { ...base, status: same ? prev.status : "unproved", fails, last_fail_at: nowIso, last_detail: `${tag} testing the site's alerts${MAYBE}${told ? TOLD : ""}` };
  if (!await save(env, trying)) return trying;
  let key;
  try {
    key = await makeKey(env.DB, Date.parse(nowIso));
  } catch {
    return trying;
  }
  const r = await ask(site, key, build, fetcher);
  if (r.status === "ok") {
    provenHere = tag;
    await save(env, ok);
    return ok;
  }
  const n = r.later ? Math.max(fails, FAST_TRIES) : fails + 1;
  const tellNow = !told && !r.later && n >= (r.status === "off" ? OFF_TELLS : UNPROVED_TELLS);
  const state = { ...base, status: r.status, fails: n, last_fail_at: nowIso, last_detail: `${tag} ${r.why}; trying again${r.maybe ? MAYBE : ""}${told || tellNow ? TOLD : ""}` };
  const saved = await save(env, state);
  if (tellNow && saved) {
    await tell({
      title: r.status === "off" ? "Fairways Live: site alerts off" : "Fairways Live: site alerts not proven",
      body: `The outage monitor works, but the website's own error alerts are not getting through: ${r.why}.`,
      priority: "default"
    });
  }
  return state;
}
__name(testSiteAlerts, "testSiteAlerts");

// ../../functions/_areas.js
var SITE_HOST = "fairwayslive.com";
var OWNER_HOST = "owner.fairwayslive.com";
var MANAGE_PATH = "/manage";
var OWNER_PATH = "/owner";
var SITE_ORIGIN = `https://${SITE_HOST}`;
var MANAGE_URL = SITE_ORIGIN + MANAGE_PATH;
var OWNER_URL = `https://${OWNER_HOST}${OWNER_PATH}`;
var LIVE = /* @__PURE__ */ new Set([SITE_HOST, `www.${SITE_HOST}`, OWNER_HOST]);

// worker.js
var TIMEOUT_MS = 1e4;
var UA2 = "fairways-ops-monitor";
var SWEEP_LIMIT2 = 50;
var memory2 = /* @__PURE__ */ new Map();
var warnedNoTable = false;
function _resetMemory() {
  memory2.clear();
  warnedNoTable = false;
  proofSent = false;
  _resetPush();
  _resetSiteTest();
  _resetSlots();
}
__name(_resetMemory, "_resetMemory");
async function loadState(env, checkId) {
  try {
    const row2 = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind(checkId).first();
    const mine = memory2.get(checkId);
    return mine && row2 && String(mine.updated_at) > String(row2.updated_at) ? mine : row2 || null;
  } catch (e) {
    if (!warnedNoTable) {
      console.warn("[fairways-ops] monitor_state unavailable, keeping state in memory:", short(e?.message || e));
      warnedNoTable = true;
    }
    return memory2.get(checkId) || null;
  }
}
__name(loadState, "loadState");
async function saveState2(env, s) {
  memory2.set(s.check_id, s);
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
async function get(fetcher, url, init = {}) {
  try {
    const res = await fetcher(url, {
      ...init,
      headers: { "User-Agent": UA2 },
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
async function record(env, checkId, result, nowIso) {
  const prev = await loadState(env, checkId);
  const { state, alert } = nextState(checkId, prev, result, nowIso);
  await saveState2(env, state);
  if (alert) await deliver(env, checkId, alert, nowIso);
  return { state, alert };
}
__name(record, "record");
async function runChecks(env, { fetcher = fetch, nowIso = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  const queue = await sendWaiting(env, nowIso);
  const site = String(env.SITE || "https://fairwayslive.com").replace(/\/$/, "");
  const board = String(env.MONITOR_BOARD || "");
  const guard = /* @__PURE__ */ __name((url) => get(fetcher, url, { redirect: "manual" }), "guard");
  const [home, lb, managePage, manageApi, ownerPage, ownerApi] = await Promise.all([
    get(fetcher, site + "/"),
    board ? get(fetcher, site + board) : Promise.resolve(null),
    guard(site + MANAGE_PATH),
    guard(`${site}${MANAGE_PATH}/api/me`),
    guard(OWNER_URL),
    guard(`${OWNER_URL}/api/me`)
  ]);
  const manage = checkArea(managePage, manageApi);
  const results = {
    home: orFail(home, () => checkHome(home.res, home.text)),
    // No MONITOR_BOARD = no live event to watch yet (Dec 21, 2026: test and
    // WeaverRidge events removed). The board check reports "off", never down.
    board: lb ? orFail(lb, () => checkBoard(lb.res, lb.text)) : { ok: true, detail: "off: no event set" },
    manage,
    owner: checkArea(ownerPage, ownerApi, manage.tag)
  };
  const out = {};
  for (const [id, r] of Object.entries(results)) out[id] = await record(env, id, r, nowIso);
  out.alerts = await recordAlertsSetting(env, nowIso);
  if (results.home.ok && mailReady(env)) {
    out.site_alerts = await testSiteAlerts(env, { site, fetcher, nowIso, tell: /* @__PURE__ */ __name((alert) => deliver(env, "site_alerts", alert, nowIso), "tell") });
  }
  out.alert_queue = await recordQueue(env, queue, nowIso);
  return out;
}
__name(runChecks, "runChecks");
var proofSent = false;
var ON = "email alerts on";
async function saveAlertsRow(env, state) {
  memory2.set("alerts", state);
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
async function recordAlertsSetting(env, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  let prev = null;
  let readOk = true;
  try {
    prev = await env.DB.prepare("SELECT * FROM monitor_state WHERE check_id = ?").bind("alerts").first();
  } catch {
    readOk = false;
  }
  const base = { check_id: "alerts", fails: 0, last_ok_at: prev?.last_ok_at ?? null, last_fail_at: prev?.last_fail_at ?? null, updated_at: nowIso };
  const save2 = /* @__PURE__ */ __name(async (state) => {
    await saveAlertsRow(env, state);
    return state;
  }, "save");
  if (!mailReady(env)) return save2({ ...base, status: "off", last_fail_at: nowIso, last_detail: "alerts OFF: the MAIL_WORKER binding is missing" });
  const on = { ...base, status: "ok", last_ok_at: nowIso, last_detail: ON };
  if (prev?.status === "ok" && prev.last_detail === ON) return save2(on);
  const maybe = prev?.status === "unproved" && String(prev.last_detail || "").startsWith("email alerts") ? Number(prev.fails || 0) : 0;
  const waiting = { ...base, status: "unproved", fails: maybe, last_detail: "email alerts set, first email not taken yet" };
  const limited = prev?.status === "unproved" && overLimit(prev.last_detail) && Date.parse(nowIso) - Date.parse(prev.last_fail_at) < 55 * 6e4;
  if (limited) return save2({ ...waiting, last_detail: prev.last_detail });
  if (!readOk || proofSent || !mayRetry(maybe, prev?.last_fail_at, nowIso)) return save2(waiting);
  const slot = await takeSlot(env.DB, "test", Date.parse(nowIso));
  if (!slot.ok) return save2(waiting);
  if (!await saveAlertsRow(env, { ...waiting, fails: maybe + 1, last_fail_at: nowIso })) {
    await giveBack(slot);
    return waiting;
  }
  const r = await pushAlert(env, { title: "Fairways Live: outage alerts on", body: "The outage monitor can email you. Nothing is wrong." });
  if (r.sent) {
    proofSent = true;
    return save2(on);
  }
  if (r.refused) await giveBack(slot);
  return save2({ ...waiting, fails: r.refused ? maybe : maybe + 1, last_fail_at: nowIso, last_detail: `email alerts set, first email ${r.refused ? "refused" : "got no clear answer"} (${whyNot(r)}); trying again` });
}
__name(recordAlertsSetting, "recordAlertsSetting");
async function runSweepJob(env, { nowIso = (/* @__PURE__ */ new Date()).toISOString(), sweep = runSweep } = {}) {
  let result;
  try {
    const counts = await sweep(env, { limit: SWEEP_LIMIT2 });
    logCounts(counts);
    result = counts.enabled ? { ok: true, detail: `cleared ${counts.rounds_removed} rounds, ${counts.groups_removed} groups` } : { ok: true, detail: `test mode: ${counts.expired} expired, nothing deleted` };
  } catch (e) {
    result = { ok: false, detail: `sweep error: ${short(e?.message || e)}` };
  }
  return record(env, "sweep", result, nowIso);
}
__name(runSweepJob, "runSweepJob");
async function runMailJob(env, { nowIso = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  let result;
  if (!env.MAIL_WORKER?.fetch) {
    result = { ok: false, detail: "MAIL_WORKER binding missing", immediate: true };
  } else {
    try {
      const r = await env.MAIL_WORKER.fetch("https://fairways-mail/health", { headers: { "User-Agent": UA2 }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const t = (await r.text()).trim();
      result = r.status === 200 && t === "ok" ? { ok: true, detail: "HTTP 200" } : { ok: false, detail: `HTTP ${r.status}`, immediate: true };
    } catch (e) {
      result = { ok: false, detail: `no answer: ${short(e?.message || e)}`, immediate: true };
    }
  }
  return record(env, "mail", result, nowIso);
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
  worker_default as default,
  loadState,
  recordAlertsSetting,
  runChecks,
  runJobs,
  runMailJob,
  runSweepJob,
  saveState2 as saveState
};
//# sourceMappingURL=worker.js.map
