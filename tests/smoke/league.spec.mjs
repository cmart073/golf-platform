// FL-39: League and Course Season (Full access) pages load and show the
// round. FL-50 / FL-51 will add flights and more than one league table.
import { test, expect } from '@playwright/test';
import { testIp, checkServer, seedOrg, seedEvent, must, cleanup, setStatus, watchErrors } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });
test.beforeAll(checkServer);
test.afterAll(cleanup);

test('league: one saved round shows in the season table', async ({ page }) => {
  const errs = watchErrors(page);
  const org = await seedOrg('league', { plan: 'league' });
  const names = Array.from({ length: 5 }, (_, i) => `zz-smoke league P${i + 1}`);
  const { ev } = await seedEvent(org, 'league', { holes: 9, games: ['match_play'], teams: names.map((n) => ({ team_name: n, players: [n] })) });
  const tok = ev.scorer_token;
  const ip = { 'CF-Connecting-IP': testIp() };
  await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'start' } });
  const ctx = await must('GET', `/api/score/match/${tok}/context`);
  for (let h = 1; h <= 9; h++) {
    await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: ctx.teams.map((t, i) => ({ team_id: t.id, strokes: 3 + (i % 3) })) } });
  }
  await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'finish' } });
  await page.goto(`/match/${tok}`);
  await expect(page.getByText(names[0]).first()).toBeVisible({ timeout: 15000 });
  await page.goto(`/o/${org.slug}/season`);
  await expect(page.getByText(names[0]).first()).toBeVisible({ timeout: 15000 });
  errs.check();
});

test('course season: two events in admin, leaderboards load', async ({ page }) => {
  const errs = watchErrors(page);
  const org = await seedOrg('course');
  const a = await seedEvent(org, 'course-a', { teams: [{ team_name: 'zz-smoke course A1', players: ['A'] }] });
  const b = await seedEvent(org, 'course-b', { teams: [{ team_name: 'zz-smoke course B1', players: ['B'] }] });
  await page.goto(`/admin/org/${org.id}`);
  await expect(page.getByText('zz-smoke course-a event').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('zz-smoke course-b event').first()).toBeVisible();
  for (const { ev } of [a, b]) {
    await must('POST', `/api/admin/events/${ev.id}/leaderboard-visibility`, { body: { visible: true } });
    await setStatus(ev.id, 'live');
    await page.goto(`/o/${org.slug}/e/${ev.slug}`);
    const team = ev === a.ev ? 'zz-smoke course A1' : 'zz-smoke course B1';
    await expect(page.getByText(team).first()).toBeVisible({ timeout: 15000 });
  }
  errs.check();
});
