// FAIR-88, 89, 104, 109, 113, 114 release check, by a Test Guy who did not build it. The line
// loses a press on the way there or the answer on the way back. Local data only.
import { test as base, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { RUN, checkServer, call, seedOrg, seedEvent, must, setStatus, siteHeader, trackEvent, cleanup, testIp, bookPlan, onHole, tapScores } from './helpers.mjs';

const LOOKING = true;
const HAS106 = readFileSync('functions/api/public/lead.js', 'utf8').includes('cleanKey');
const HAS115 = existsSync('migrations/0040_free_since.sql');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => console.log(`    RESULT ${test.info().title.split(':')[0]}: ${s}`);
const flat = (s) => String(s).replace(/\s+/g, ' ').trim();
function end(info) {
  const id = info.title.split(':')[0]; const failed = info.errors.length > 0;
  if (failed && LOOKING) { for (const e of info.errors) console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 900)}`); info.expectedStatus = info.status === 'timedOut' ? 'timedOut' : 'failed'; }
  console.log(`    CASE ${id} ${info.status === 'skipped' ? 'SKIP' : failed ? 'FAIL' : 'PASS'}`);
}
const test = base.extend({ page: async ({ page }, use, info) => {
  page.setDefaultTimeout(15000); page.ip = testIp(); await siteHeader(page, 'CF-Connecting-IP', page.ip);
  const broke = []; page.on('pageerror', (e) => broke.push(e.message)); await use(page); if (broke.length) { note(`page errors: ${broke.join(' | ')}`); info.errors.push({ message: `page errors ${broke.join(' | ')}` }); }
  if (info.errors.length && !page.isClosed()) await shot(page, `${info.title.split(':')[0]}-fail`).catch(() => {}); end(info);
} });
async function shot(page, name) { const b = (await page.screenshot({ type: 'jpeg', quality: 45 })).toString('base64'); for (let i = 0; i * 7000 < b.length; i++) console.log(`SHOT ${name} ${i} ${b.slice(i * 7000, (i + 1) * 7000)}`); }
test.beforeAll(checkServer); test.afterAll(cleanup);

// how: 'back' the server did it and the answer is lost; 'there' it never got there (kept, to be sent late); a number: the answer takes that long.
async function line(page, path, how, method = 'POST') {
  let got; const out = new Promise((r) => { got = r; });
  await page.route((u) => u.pathname === path, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const headers = { ...route.request().headers(), 'cf-connecting-ip': page.ip, ...(page.who ? { 'x-dev-email': page.who } : {}) };
    if (how === 'there') { got({ body: route.request().postDataJSON() }); return route.abort('connectionreset'); }
    const r = await route.fetch({ headers }); const data = await r.json(); got({ status: r.status(), data, body: route.request().postDataJSON() });
    if (how === 'back') return route.abort('connectionreset');
    await sleep(how); return route.fulfill({ response: r }).catch(() => {});
  }, { times: 1 });
  return out;
}
const START = '/api/public/start-round'; const LEAD = '/api/public/lead';
const you = (p) => p.getByLabel('You', { exact: true }); const buddy = (p) => p.getByLabel('Your buddy', { exact: true });
const go = (p) => p.getByRole('button', { name: 'Start our round' }); const ready = (p) => p.getByRole('heading', { name: /on the tee/ }); const said = (p) => p.getByRole('alert');
const fill = async (p, a = 'zz Mike', b = 'zz Dave') => { await you(p).fill(a); await buddy(p).fill(b); };
const cardHref = (p) => p.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
const ctx = async (href) => { const c = await must('GET', `/api/score/match/${href.split('/').pop()}/context`); trackEvent(c.event.id); return c; };
const leadsOf = async (tag) => (await must('GET', '/owner/api/leads')).filter((l) => `${l.email} ${l.organization} ${l.event_name}`.includes(`${tag}-${RUN}`) || `${l.organization} ${l.event_name} ${l.name}`.includes(`${tag} ${RUN}`));
const show = (l) => JSON.stringify(l.map((x) => [x.name, x.email, x.organization, x.package, x.notes, x.status, x.held_plan]));
const PKG = { foursome: 'Group: Foursome', crew: 'Group: Crew', trip: 'Trip pass' }; let q = 0;
// A real booking, its link kept in the tab as the page keeps it.
async function held(page, plan) { q += 1; const tag = `c102q${q}`; const lead = await must('POST', LEAD, { headers: { 'CF-Connecting-IP': testIp() }, body: { name: 'zz', email: `zz-smoke-${tag}-${RUN}@example.com`, organization: `zz-smoke ${tag} ${RUN}`, package: PKG[plan] } }); await page.goto('/terms'); await page.evaluate(([token, p]) => sessionStorage.setItem('fl-held-start', JSON.stringify({ token, plan: p, until: Date.now() + 3600000 })), [lead.start_token, plan]); await page.goto('/start'); return { ...lead, tag }; }


const addDays = (ymd, d) => new Date(Date.parse(`${ymd}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10); const today = () => new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10); const words = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const tokenOf = (p) => /\/match\/([^/?#]+)/.exec(p.url())?.[1]; const body = async (p) => flat(await p.locator('body').innerText());
// A real group started on the page, then put on a plan: nothing of the 20 booked starts a day is used.
async function start(page, plan, list = ['zz Mike', 'zz Dave']) { await page.goto('/start?again=0'); await you(page).fill(list[0]); await buddy(page).fill(list[1]); for (const [i, x] of list.slice(2).entries()) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.getByLabel(`Player ${i + 3} (optional)`, { exact: true }).fill(x); } await page.getByText('Course, holes, strokes and group name').click(); await page.getByLabel('9', { exact: true }).check(); await go(page).click(); await expect(ready(page)).toBeVisible(); const href = await cardHref(page); const c = await ctx(href); const slug = c.links.season_url.split('/')[2]; const org = (await must('GET', '/owner/api/orgs')).find((o) => o.slug === slug); if (plan) { await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { group_plan: plan } }); await page.evaluate((p) => { const k = 'fl-free-round'; const v = JSON.parse(localStorage.getItem(k)); v.plan = p; v.held_until = new Date(Date.now() + 9e8).toISOString(); localStorage.setItem(k, JSON.stringify(v)); }, plan); } return { org, href, token: href.split('/').pop(), ev: c.event, c, code: await page.locator('.s-code').innerText() }; }
const finish = async (p) => { p.once('dialog', (d) => d.accept()); await p.getByRole('button', { name: 'Finish round' }).click(); await expect(p.getByText('Round complete')).toBeVisible(); };
const BOTH = { 'zz Mike': 4, 'zz Dave': 5 }; const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round') || 'null'));
const play9 = async (g, tok, n = 9, at = Date.now()) => { const c = await must('GET', `/api/score/match/${tok}/context`); for (let h = 1; h <= n; h++) await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: c.teams.map((t, i) => ({ team_id: t.id, strokes: 4 + i, typed_at: at })) } }); };
const evNow = async (id) => (await must('GET', `/owner/api/events/${id}`)).event; const rematch = (p) => p.getByRole('button', { name: 'Rematch', exact: true });
const door = async (p) => { await p.goto('/login'); return p.getByRole('link', { name: 'Keep scoring' }).getAttribute('href'); };

// An organizer at /manage.
async function organizer(page, plan, tag) { const who = `zz-smoke-${tag}-${RUN}@example.com`; const org = await seedOrg(tag, { plan }); await must('POST', '/owner/api/members', { body: { org_id: org.id, email: who } }); page.who = who; await siteHeader(page, 'x-dev-email', who); await page.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } })); const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Willow ${tag} ${RUN}`, holes: 18, pars: Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, 4])), force_new: true } }); return { org, who, cid: course.id || course.course.id, course: `Willow ${tag} ${RUN}` }; }

import { DatabaseSync } from 'node:sqlite'; import { readdirSync } from 'node:fs'; import { join } from 'node:path';
// This test server's own database file, to make things old.
function inDb(fn) { const dir = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'; for (const f of readdirSync(dir).filter((x) => x.endsWith('.sqlite') && x !== 'metadata.sqlite')) { const db = new DatabaseSync(join(dir, f)); db.exec('PRAGMA busy_timeout = 8000'); try { return fn(db); } finally { db.close(); } } }
const agoIso = (d) => new Date(Date.now() - d * 86400000).toISOString();
const orgsNow = async () => (await must('GET', '/owner/api/orgs')).map((o) => o.id);
async function startApi() { const r = await must('POST', START, { headers: { 'CF-Connecting-IP': testIp() }, body: { players: ['zz Mike', 'zz Dave'], holes: 9 } }); const c = await ctx(r.scorer_url); const slug = c.links.season_url.split('/')[2]; const org = (await must('GET', '/owner/api/orgs')).find((o) => o.slug === slug); await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { group_plan: 'crew' } }); return { org, href: r.scorer_url, token: r.scorer_url.split('/').pop(), ev: c.event, c }; }
// A group that paid, its course used by a club, then set to Free; everything of the group made old.
async function stuck(page, club, name, tag, since) {
  const g = await startApi(); const c = inDb((db) => db.prepare('SELECT course_id AS id FROM events WHERE id = ?').get(g.ev.id)); inDb((db) => db.prepare('UPDATE courses SET name = ? WHERE id = ?').run(name, c.id)); const m = await call('POST', `/manage/api/orgs/${club.org.id}/events`, { as: club.who, body: { name: `zz Day ${tag}`, slug: `zz-${tag}-${RUN}`, holes: 9, course_id: c.id, team_size: 1, scoring_mode: 'single', enabled_games: ['stroke_play'], date: today() } }); expect(m.status, JSON.stringify(m.data)).toBe(201); trackEvent(m.data.id);
  for (const n of ['Ann', 'Ben']) expect((await call('POST', `/manage/api/events/${m.data.id}/teams`, { as: club.who, body: { team_name: `zz ${n}`, players: [`zz ${n}`] } })).status).toBe(201); await setStatus(m.data.id, 'live'); const tok = (await evNow(m.data.id)).scorer_token; await play9(g, tok, 6); await play9(g, g.token, 9);
  inDb((db) => { db.prepare("UPDATE organizations SET group_plan = 'group_free', free_since = ?, created_at = ? WHERE id = ?").run(since === null ? null : agoIso(since), agoIso(60), g.org.id); db.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(agoIso(50), g.ev.id); db.prepare('UPDATE hole_scores SET updated_at = ? WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(agoIso(45), g.ev.id); });
  return { ...g, course: c.id, club: m.data.id, clubTok: tok, name };
}
test('S1: a real pass on the running server: the stuck group goes, a group with a request, one in its 30 days and one that upgraded stay; the club reads and plays on', async ({ page, browser }) => {
  test.setTimeout(330000); const club = await organizer(page, 'full', 'c109a'); const other = await seedOrg('c109b', { plan: 'course_season' }); const gone = await stuck(page, club, 'zz Secret Meadow', 'gone', 31); const asked = await stuck(page, club, 'zz Asked Meadow', 'asked', 40); inDb((db) => db.prepare("INSERT INTO leads (id, name, email, package, status, source, created_at, org_id) VALUES (?, 'zz', ?, 'Group: Crew', 'new', 'season_upgrade', ?, ?)").run(`lead_c109${RUN}`, `zz-smoke-c109-${RUN}@example.com`, agoIso(1), asked.org.id)); const kept = await stuck(page, club, 'zz Kept Meadow', 'kept', 29); const up = await stuck(page, club, 'zz Up Meadow', 'up', 31); await must('PATCH', `/owner/api/orgs/${up.org.id}/season`, { body: { group_plan: 'crew' } });
  const board = async () => JSON.stringify(await must('GET', `/api/public/org/${(await evNow(gone.club)).org_slug || club.org.slug}/event/zz-gone-${RUN}/leaderboard`)).replace(/crs_\w+/g, 'C').replace(/"(generated_at|updated_at|now|server_time|as_of)":"[^"]*"/g, '');
  const look = async () => { const out = {}; await page.goto(`/manage/event/${gone.club}`); await expect(page.locator('.evp h1')).toBeVisible(); await sleep(900); out.event = await body(page); await page.goto(`/manage/event/${gone.club}?tab=settings`); await sleep(900); out.settings = await body(page); await page.goto(`/match/${gone.clubTok}`); await expect(onHole(page, 7)).toBeVisible(); out.card = await body(page); return out; };
  const was = await look(); const before = inDb((db) => db.prepare('SELECT * FROM events WHERE id IN (?, ?, ?, ?)').all(gone.club, asked.club, kept.club, up.club)); await shot(page, 'S1a');
  const t0 = Date.now(); let left; for (;;) { inDb((db) => db.exec("DELETE FROM rate_limits")); await call('GET', `/api/public/org/${club.org.slug}/event/zz-gone-${RUN}/leaderboard?x=${Date.now()}`); await sleep(6000); left = await orgsNow(); if (!left.includes(gone.org.id) || Date.now() - t0 > 170000) break; } note(`the group was gone after ${Math.round((Date.now() - t0) / 1000)} s`); expect(left).not.toContain(gone.org.id); for (const g of [asked, kept, up]) expect(left, g.name).toContain(g.org.id);
  const after = inDb((db) => db.prepare('SELECT * FROM events WHERE id IN (?, ?, ?, ?)').all(gone.club, asked.club, kept.club, up.club)); for (const [i, e] of after.entries()) { if (e.id === gone.club) { expect(e.course_id).not.toBe(before[i].course_id); expect({ ...e, course_id: 0 }).toEqual({ ...before[i], course_id: 0 }); } else expect(e).toEqual(before[i]); } const c = inDb((db) => db.prepare('SELECT * FROM courses WHERE id = ?').get(after.find((e) => e.id === gone.club).course_id)); note(JSON.stringify(c)); expect([c.org_id, c.name, c.source]).toEqual([club.org.id, 'zz Secret Meadow', 'free']); for (const g of [asked, kept, up]) { const r = await call('GET', `/api/score/match/${g.token}/context`); note(`${g.name}: its own round answers ${r.status}`); } expect((await call('GET', `/api/score/match/${kept.token}/context`)).status).toBe(200); expect((await call('GET', `/api/score/match/${up.token}/context`)).status).toBe(200);
  const now = await look(); expect(now.event).toBe(was.event); expect(now.settings).toBe(was.settings); expect(now.card).toBe(was.card); await tapScores(page, 7, { 'zz Ann': 4, 'zz Ben': 5 }); await expect(onHole(page, 8)).toBeVisible(); await shot(page, 'S1b');
  const typed = async (q, page) => { await page.goto(`/manage/wizard?org=${page.at}`); await page.getByText('More formats').click(); await page.locator('.ev-row').filter({ has: page.locator('b', { hasText: /^Everyone for themselves$/ }) }).click(); await page.getByRole('button', { name: /^Next/ }).click(); const box = page.locator('#ne-course'); await box.fill(q); await sleep(900); return body(page); };
  page.at = club.org.id; const own = await typed('Secret', page); expect(own).toContain('zz Secret Meadow'); await shot(page, 'S1c'); const who = `zz-smoke-c109o-${RUN}@example.com`; await must('POST', '/owner/api/members', { body: { org_id: other.id, email: who } }); const cx = await browser.newContext(); const p2 = await cx.newPage(); p2.setDefaultTimeout(15000); await siteHeader(p2, 'x-dev-email', who); await p2.route(/\/manage\/api\/courses\/(scorecard|catalog|search)\?/, (r) => r.fulfill({ json: { found: false, configured: true, candidates: [], results: [] } })); p2.at = other.id; const asked2 = []; p2.on('response', async (r) => { if (/\/orgs\/[^/]+\/courses/.test(r.url())) asked2.push(`${r.url().includes(other.id) ? 'their own list' : 'ANOTHER LIST'} ${r.status()} ${(await r.text().catch(() => '')).includes('Secret Meadow') ? 'HAS IT' : 'not in it'}`); }); const theirs = await typed('Secret', p2); note(`lists asked: ${asked2.join(', ')}`); await shot(p2, 'S1d'); note(`the other club types Secret: ${theirs.slice(-260)}`); expect(theirs).not.toContain('Secret Meadow'); expect(JSON.stringify((await call('GET', '/api/public/courses?q=Secret')).data)).not.toContain('Secret Meadow'); const num = await call('GET', `/manage/api/courses/${c.id}`, { as: who }); expect(num.status).toBe(404);
});
