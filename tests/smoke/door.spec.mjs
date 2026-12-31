// FL-101: how a player gets in, the group's own page, and starting the next
// round, used on a phone the way a group does. Results are what the server
// saved and what the page says.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, watchErrors, onHole } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const test = base.extend({
  page: async ({ page }, use) => {
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    const errs = watchErrors(page, [/net::ERR_/i]);
    await use(page);
    errs.check();
  },
});
test.beforeAll(checkServer);
test.afterAll(cleanup);

let n = 0;
const FOUR = ['Mike', 'Dave', 'Tom', 'Joe'];
// A group with rounds. rounds: [{ players, games, status, scores: [per player] }], oldest first.
async function group(plan, rounds = [], { holes = 9 } = {}) {
  n += 1; const tag = `door${test.info().workerIndex}x${n}`;
  const org = await seedOrg(tag, { plan }); const made = [];
  const course = await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name: `Pine ${tag} ${RUN}`, holes: HOLES.slice(0, holes), pars: HOLES.slice(0, holes).map((h) => h.par), force_new: true } });
  for (const [i, r] of rounds.entries()) {
    const ev = await must('POST', `/owner/api/orgs/${org.id}/events`, { body: { name: `zz-smoke ${tag} ${i}`, slug: `zz-smoke-${tag}-${i}-${RUN}`, holes, course_id: course.id || course.course?.id, enabled_games: r.games || ['stroke_play'], scoring_mode: 'single', team_size: 1 } });
    trackEvent(ev.id); const teams = [];
    for (const p of r.players) teams.push(await must('POST', `/owner/api/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } }));
    await setStatus(ev.id, 'live');
    if (r.scores) for (let h = 1; h <= (r.upTo || holes); h++) await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: h, scores: teams.map((t, k) => ({ team_id: t.id, strokes: r.scores[k] })) } });
    if (r.status) await setStatus(ev.id, r.status);
    made.push({ ...ev, teams });
  }
  const last = made.at(-1);
  const code = last && (await must('POST', `/api/score/match/${last.scorer_token}/group-code`, { body: {}, headers: { 'CF-Connecting-IP': testIp() } })).group_code;
  return { org, rounds: made, last, code };
}
const context = (token) => must('GET', `/api/score/match/${token}/context`);
const tokenOf = (page) => /\/match\/([^/?#]+)/.exec(page.url())?.[1];
const pick = (page, name) => page.getByRole('group', { name: "Who's here" }).getByRole('button', { name: new RegExp(`^${name}( ✓)?$`) });
const row = (page, name) => page.locator('.ev-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const signIn = async (page, code) => { await page.goto('/login'); await page.getByLabel('Your group code').fill(code); await page.getByRole('button', { name: 'Find my rounds' }).click(); };
const newRound = async (page) => { await expect.poll(() => tokenOf(page), { timeout: 15000 }).toBeTruthy(); const c = await context(tokenOf(page)); trackEvent(c.event.id); return c; };


const shot = async (page, name) => { const b = (await page.screenshot({ type: 'jpeg', quality: 55 })).toString('base64'); for (let i = 0, k = 0; i < b.length; i += 3000, k++) console.log(`SHOT ${name} ${k} ${b.slice(i, i + 3000)}`); };
test('Z pictures of the stuck round', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }, { players: FOUR, games: ['wolf'] }, { players: FOUR, scores: [5, 4, 5, 5], upTo: 3 }]);
  await page.goto(`/group/${g.last.scorer_token}`); const off = page.getByRole('button', { name: 'Started by mistake? Take it off' }); await expect(off).toBeVisible(); await shot(page, 'two'); await off.click(); await sleep(1200); await shot(page, 'ask'); await page.getByRole('button', { name: 'Keep it' }).click();
  await must('PATCH', `/owner/api/events/${g.last.id}`, { body: { date: '2026-12-24' } }); await setStatus(g.rounds[1].id, 'draft'); await page.reload(); await expect(page.getByRole('region', { name: 'Not finished' })).toBeVisible(); await shot(page, 'late');
});
