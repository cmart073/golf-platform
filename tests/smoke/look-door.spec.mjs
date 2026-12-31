// FL-101: how a player gets in, the group's own page, and starting the next
// round, used on a phone the way a group does. Results are what the server
// saved and what the page says.
import { test as base, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, must, setStatus, siteHeader, trackEvent, cleanup, watchErrors, onHole } from './helpers.mjs';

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


const shot = async (page, name) => { await sleep(400); const b = (await page.screenshot({ type: 'jpeg', quality: 40, scale: 'css', fullPage: true })).toString('base64'); for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`); };
test('P1 door pictures', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed', games: ['stroke_play', 'skins'] }, { players: FOUR, scores: [5, 4, 5, 5], upTo: 3 }]);
  await page.goto('/login'); await shot(page, 'door'); await page.getByLabel('Your group code').fill('maple-birdie-river-00'); await page.getByRole('button', { name: 'Find my rounds' }).click(); await expect(page.locator('.ev-err')).toBeVisible(); await shot(page, 'door-wrong');
  await signIn(page, g.code); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await shot(page, 'group-on'); await page.goto('/login'); await shot(page, 'door-known');
  await setStatus(g.last.id, 'completed'); await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByText('Dave won').first()).toBeVisible(); await shot(page, 'group-done');
  await page.goto(`/group/${g.last.scorer_token}/start`); await expect(page.getByRole('heading', { name: "Who's here?" })).toBeVisible(); await shot(page, 'start'); await row(page, 'Course, holes and strokes').click(); await shot(page, 'start-open');
});
