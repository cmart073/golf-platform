// FL-39: Foursome and Crew rounds from the group's scorer link in a real
// browser, the season page, and Rematch for a paid group.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, seedOrg, seedEvent, must, call, cleanup, trackEvent, watchErrors } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });
test.beforeAll(checkServer);
test.afterAll(cleanup);

for (const [plan, count] of [['foursome', 4], ['crew', 6]]) {
  test(`${plan}: score, finish, season page, rematch`, async ({ page }) => {
    const errs = watchErrors(page);
    const org = await seedOrg(plan, { plan });
    const names = Array.from({ length: count }, (_, i) => `zz-smoke ${plan} P${i + 1}`);
    const { ev } = await seedEvent(org, plan, {
      holes: 9, games: ['match_play', 'skins'],
      teams: names.map((n) => ({ team_name: n, players: [n] })),
    });
    const tok = ev.scorer_token;
    expect(tok, 'event create returns its scorer link key').toBeTruthy();
    const ip = { 'CF-Connecting-IP': testIp() };

    await page.goto(`/match/${tok}`);
    await expect(page.getByText(names[0]).first()).toBeVisible({ timeout: 15000 });

    await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'start' } });
    const ctx = await must('GET', `/api/score/match/${tok}/context`);
    for (let h = 1; h <= 9; h++) {
      await must('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: h, scores: ctx.teams.map((t, i) => ({ team_id: t.id, strokes: 4 + (i % 2) })) } });
    }
    await page.reload();
    await expect(page.getByText(names[0]).first()).toBeVisible({ timeout: 15000 });
    await must('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'finish' } });

    await page.goto(`/o/${org.slug}/season`);
    await expect(page.getByText(names[0]).first()).toBeVisible({ timeout: 15000 });

    const re = await call('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action: 'rematch' } });
    expect([200, 201], JSON.stringify(re.data).slice(0, 200)).toContain(re.status);
    const newTok = String(re.data.scorer_url || '').split('/').pop();
    expect(newTok).toMatch(/^[A-Za-z0-9]{32}$/);
    const nctx = await must('GET', `/api/score/match/${newTok}/context`);
    trackEvent(nctx.event?.id);
    expect(nctx.teams.map((t) => t.team_name).sort()).toEqual([...names].sort());
    await page.goto(`/match/${newTok}`);
    await expect(page.getByText(names[count - 1]).first()).toBeVisible({ timeout: 15000 });
    errs.check();
  });
}
