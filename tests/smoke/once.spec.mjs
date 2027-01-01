// FL-102 in a real browser. The request reaches the server, the answer never
// reaches the phone, and the golfer presses again.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, cleanup, must, onHole, siteHeader, trackEvent, bookPlan } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

const you = (page) => page.getByLabel('You', { exact: true });
const buddy = (page) => page.getByLabel('Your buddy', { exact: true });
const go = (page) => page.getByRole('button', { name: 'Start our round' });
const ready = (page) => page.getByRole('heading', { name: /on the tee/ });
const said = (page) => page.getByRole('alert');
const visitor = (page) => siteHeader(page, 'CF-Connecting-IP', testIp());

// The next request to this address gets there, and its answer is lost. Answers
// what the server said.
async function loseAnswer(page, path, method = 'POST') {
  let got; const answer = new Promise((r) => { got = r; });
  await page.route((u) => u.pathname === path, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const r = await route.fetch(); got(await r.json());
    return route.abort('connectionreset');
  }, { times: 1 });
  return answer;
}
const leads = async (tag) => (await must('GET', '/owner/api/leads')).filter((l) => String(l.email).startsWith(`zz-smoke-${tag}-${RUN}`) || String(l.organization).includes(`${tag} ${RUN}`));

test('O1 a booked Crew loses the answer as it starts, presses again, and gets its card and code', async ({ page }) => {
  await visitor(page);
  await bookPlan(page, 'crew', 'lost');
  await expect(page.getByRole('heading', { name: 'You’re in. Play today if you want.' })).toBeVisible();
  expect(await leads('lost')).toHaveLength(1);

  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  const started = loseAnswer(page, '/api/public/start-round');
  await go(page).click();
  await expect(said(page)).toContainText('You get that same round');
  const round = await started; expect(round.scorer_url).toBeTruthy();
  // The phone drops the page in between, and another name is typed this time.
  await page.reload();
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Tom');
  await go(page).click();
  await expect(ready(page)).toBeVisible();
  await expect(page.getByText('zz Mike, zz Dave. Your round is live.')).toBeVisible();
  await expect(page.getByText('this round has the names you typed then')).toBeVisible();
  await expect(page.locator('.s-code')).toHaveText(round.group_code);
  await expect(page.getByRole('link', { name: 'Open the scorecard' })).toHaveAttribute('href', round.scorer_url);
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  await expect(onHole(page, 1)).toBeVisible();
  trackEvent((await must('GET', `/api/score/match/${round.scorer_url.split('/').pop()}/context`)).event.id);
  const back = await must('POST', '/api/public/group-login', { body: { code: round.group_code }, headers: { 'CF-Connecting-IP': testIp() } });
  expect(back.scorer_url).toBe(round.scorer_url);
  expect(await leads('lost')).toHaveLength(1);
});
