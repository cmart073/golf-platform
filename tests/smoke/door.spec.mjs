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

test('H19 a round started by mistake can be taken off the page; one with a score, or a score waiting on this phone, can not', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], status: 'completed' }]); const off = page.getByRole('button', { name: 'Started by mistake? Take it off' }); const yes = page.getByRole('button', { name: 'Take it off', exact: true });
  await page.goto(`/group/${g.last.scorer_token}/start`); await page.getByRole('button', { name: 'Wolf', exact: true }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); await newRound(page); const wrong = tokenOf(page);
  await page.goto(`/group/${wrong}`); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await off.click(); await expect(page.getByRole('dialog')).toContainText('Nobody has a score on it'); await page.getByRole('button', { name: 'Keep it' }).click(); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible();
  // The answer gets lost on the way: the page goes by what the server has.
  await page.route('**/round', async (r) => { await r.fetch(); await r.abort('connectionreset'); }); await off.click(); await yes.click(); await expect(page.getByText('Round taken off')).toBeVisible({ timeout: 15000 }); await expect(page.getByRole('region', { name: 'On now' })).toHaveCount(0); await page.unroute('**/round');
  expect((await context(wrong)).event.status).toBe('completed'); await expect(page.getByText('Mike won').first()).toBeVisible(); await expect(page.getByRole('link', { name: 'Start the next round' })).toBeVisible();
  await page.goto('/login'); await expect(page.getByRole('link', { name: 'Keep scoring' })).not.toHaveAttribute('href', `/match/${wrong}`);
  await signIn(page, g.code); await expect(page).toHaveURL(new RegExp(`/group/${g.last.scorer_token}`));
  // With a score on it there is nothing to take off, also when the score came in while the question was up.
  await page.getByRole('link', { name: 'Start the next round' }).click(); await page.getByRole('button', { name: 'Start our round' }).click(); const c = await newRound(page); const t = tokenOf(page); await page.goto(`/group/${t}`); await off.click();
  await must('POST', `/api/score/match/${t}/hole`, { body: { hole_number: 1, scores: [{ team_id: c.teams[0].id, strokes: 4 }] } }); await yes.click(); await expect(page.getByText('This round has a score on it')).toBeVisible(); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('region', { name: 'On now' })).toBeVisible(); await expect(off).toHaveCount(0); expect((await context(t)).event.status).toBe('live');
});

test('H20 somebody on the card never showed up: the round can still be finished', async ({ page }) => {
  const g = await group('crew', [{ players: FOUR }]); const c = await context(g.last.scorer_token); let asked = ''; page.on('dialog', (d) => { asked = d.message(); d.accept(); });
  for (let h = 1; h <= 9; h++) await must('POST', `/api/score/match/${g.last.scorer_token}/hole`, { body: { hole_number: h, scores: c.teams.filter((t) => t.team_name !== 'Joe').map((t) => ({ team_id: t.id, strokes: 4 })) } });
  await page.goto(`/match/${g.last.scorer_token}`); await page.getByRole('button', { name: 'Finish', exact: true }).click(); await expect.poll(async () => (await context(g.last.scorer_token)).event.status, { timeout: 15000 }).toBe('completed'); expect(asked).toContain("0 of 9 holes have everyone's score");
  await page.goto(`/group/${g.last.scorer_token}`); await expect(page.getByRole('region', { name: 'On now' })).toHaveCount(0); await expect(page.getByText('tied').first()).toBeVisible();
});

test("H21 last week's round never finished says so with its day, and an old one waiting doesn't stop the next", async ({ page }) => {
  const g = await group('crew', [{ players: FOUR, scores: [4, 5, 5, 5], upTo: 3 }]); const old = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10); await must('PATCH', `/owner/api/events/${g.last.id}`, { body: { date: old } });
  await page.goto(`/group/${g.last.scorer_token}`); const box = page.getByRole('region', { name: 'Not finished' }); await expect(box).toBeVisible(); await expect(box).toContainText(String(Number(old.slice(8)))); await expect(box.getByRole('button')).toHaveCount(0); await expect(page.getByRole('link', { name: 'Keep scoring' })).toBeVisible();
  await setStatus(g.last.id, 'draft'); await page.reload(); await expect(page.getByRole('region', { name: 'Up next' })).toBeVisible(); await row(page, 'Start another round').click(); await page.getByRole('button', { name: 'Start our round' }).click(); expect(await newRound(page)).toBeTruthy(); expect(tokenOf(page)).not.toBe(g.last.scorer_token);
});
