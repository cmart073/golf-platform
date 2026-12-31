// FL-39 smoke helpers: seed made-up data through the admin API (as the local
// owner, ADMIN_AUTH_DISABLED=1 in .dev.vars), clean it up, and watch pages
// for errors. Everything is prefixed zz-smoke-<run>.
import { expect } from '@playwright/test';
import { SMOKE_BASE } from './base.mjs';

export const BASE = SMOKE_BASE;
export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
export const HOLES = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: 4 }));

// A different test network per call site, so the site's per-network limits
// (5 bookings / 10 min and so on) don't trip on a second run.
export function testIp() {
  return `198.18.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
}

export async function call(method, path, { as, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (as) h['x-dev-email'] = as;
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data };
}

export async function must(method, path, opts = {}, want = [200, 201]) {
  const r = await call(method, path, opts);
  if (!want.includes(r.status)) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  return r.data;
}

// Fails early, with a plain reason, when the local server isn't the
// owner-bypass dev server the smoke test needs.
export async function checkServer() {
  const r = await call('GET', '/owner/api/orgs');
  if (r.status !== 200) {
    throw new Error(`smoke: GET /owner/api/orgs -> ${r.status}. Run against \`wrangler pages dev\` with ADMIN_AUTH_DISABLED=1 in .dev.vars (see docs/local-dev.md).`);
  }
}

const createdEvents = new Set();
export function trackEvent(id) { if (id) createdEvents.add(id); }

// Numbered, because one worker can run a file's beforeAll twice (it depends on
// how the tests are shared out), and an address can be used once.
let orgCount = 0;
export async function seedOrg(tag, { plan } = {}) {
  const slug = `zz-smoke-${tag}-${RUN}-${++orgCount}`;
  const org = await must('POST', '/owner/api/orgs', { body: { name: `zz-smoke ${tag} ${RUN}`, slug } });
  org.slug = org.slug || slug;
  if (plan) {
    await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { group_plan: plan } });
    // Group plans keep a season table; turn it on like a real group has it.
    // A Trip pass has none.
    if (plan !== 'trip') await must('PATCH', `/owner/api/orgs/${org.id}/season`, { body: { season_tracking: true } });
  }
  return org;
}

export async function seedEvent(org, tag, { holes = 18, games = ['stroke_play'], teams = [] } = {}) {
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, {
    body: { name: `zz-smoke course ${tag} ${RUN}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true },
  });
  const slug = `zz-smoke-${tag}-ev-${RUN}`;
  const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, {
    body: { name: `zz-smoke ${tag} event`, slug, holes, course_id: course.id || course.course?.id, enabled_games: games },
  });
  ev.slug = ev.slug || slug;
  trackEvent(ev.id);
  const made = [];
  for (const t of teams) made.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: t }));
  return { ev, teams: made };
}

export async function setStatus(evId, status) {
  return must('POST', `/owner/api/events/${evId}/status`, { body: { status } });
}

export async function cleanup() {
  for (const id of createdEvents) {
    await call('POST', `/owner/api/events/${id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `/owner/api/events/${id}`);
  }
  createdEvents.clear();
}

// Uncaught page errors always fail. Console errors fail too, except failed
// resource loads (a 404/410 the test asked for) and anything a test allows.
// Adds a header to this site's own requests only. page.setExtraHTTPHeaders
// would also put it on cross-site requests (Google Fonts), which then fail
// their CORS check and log console errors a real visitor never sees.
// It falls back, not on, so an answer a test made up earlier still counts.
export async function siteHeader(page, name, value) {
  const origin = new URL(BASE).origin;
  await page.route((url) => url.origin === origin, (route) =>
    route.fallback({ headers: { ...route.request().headers(), [name.toLowerCase()]: value } }));
}

export function watchErrors(page, allow = []) {
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Failed to load resource/i.test(text)) return;
    if (allow.some((re) => re.test(text))) return;
    problems.push(`console: ${text}`);
  });
  return { check: () => expect(problems, problems.join('\n')).toEqual([]) };
}

// FL-93: the group's card is open on this hole, ready for a score.
export const onHole = (page, h) => page.locator(`.sc-entry .sc-hole[data-hole="${h}"]`);

// Taps a score for each name on a hole of the group's card, and waits until
// the server has them. scores: { name: strokes }.
export async function tapScores(page, hole, scores) {
  await expect(onHole(page, hole)).toBeVisible({ timeout: 15000 });
  for (const [name, v] of Object.entries(scores)) {
    await page.locator('.sc-entry').getByRole('button', { name: `${name}, ${v}`, exact: true }).click();
    await expect(page.locator('.sc-note')).toContainText(`${name}, hole ${hole}: ${v}`);
  }
  await expect(page.locator('.sc-note')).toHaveAttribute('data-state', 'saved', { timeout: 15000 });
}
