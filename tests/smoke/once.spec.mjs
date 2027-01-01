// FL-102, FL-106, FL-115 in a real browser. The request reaches the server, the
// answer never reaches the phone, and the golfer presses again. And the owner
// sets a paid group to Free.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, cleanup, must, onHole, seedEvent, seedOrg, setStatus, siteHeader, trackEvent, watchErrors, bookPlan } from './helpers.mjs';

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

test('O1 a booked Crew loses both answers, presses again each time, and gets its card and code', async ({ page }) => {
  await visitor(page);
  const booked = loseAnswer(page, '/api/public/lead');
  await bookPlan(page, 'crew', 'lost');
  await expect(said(page)).toContainText('may have reached us already');
  const first = await booked; expect(first.start_token).toBeTruthy();
  await page.getByRole('button', { name: 'Book it and play' }).click();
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

test('O2 an outing booked with a typo in the email: put right, sent again, one booking', async ({ page }) => {
  await visitor(page);
  const booked = loseAnswer(page, '/api/public/lead');
  await bookPlan(page, 'outing', 'typo');
  await expect(said(page)).toContainText('counts once');
  const first = await booked;
  await page.getByLabel('Email', { exact: true }).fill(`zz-smoke-typo-${RUN}-right@example.com`);
  await page.getByRole('button', { name: 'Send my request' }).click();
  await expect(page.getByRole('heading', { name: 'Got it. Here’s what happens next.' })).toBeVisible();
  const list = await leads('typo'); expect(list).toHaveLength(1);
  expect(list[0].id).toBe(first.id); expect(list[0].email).toBe(`zz-smoke-typo-${RUN}-right@example.com`);
});

test('O3 a Free round: lost answer, or a first press that gets there last, is one round', async ({ page }) => {
  const errs = watchErrors(page);
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Ann');
  await buddy(page).fill('zz Ben');
  const started = loseAnswer(page, '/api/public/start-round');
  await go(page).click();
  await expect(said(page)).toContainText('won’t be made twice');
  const round = await started;
  await go(page).click();
  await expect(page.getByRole('link', { name: 'Open the scorecard' })).toHaveAttribute('href', round.scorer_url);
  await expect(page.locator('.s-code')).toHaveText(round.group_code);

  // Cut off on the way there; the same request arrives after the second press.
  await page.getByRole('button', { name: 'Start another round' }).click();
  await you(page).fill('zz Cat');
  await buddy(page).fill('zz Dan');
  let late = null;
  await page.route('**/api/public/start-round', (r) => { late = r.request(); return r.abort('connectionreset'); }, { times: 1 });
  await go(page).click();
  await expect(said(page)).toContainText('won’t be made twice');
  await go(page).click();
  await expect(ready(page)).toBeVisible();
  const href = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  expect(href).not.toBe(round.scorer_url);
  const r = await must('POST', '/api/public/start-round', { body: late.postDataJSON(), headers: { 'CF-Connecting-IP': testIp() } });
  expect(r.scorer_url).toBe(href);
  for (const u of [href, round.scorer_url]) trackEvent((await must('GET', `/api/score/match/${u.split('/').pop()}/context`)).event.id);
  errs.check();
});

test('O4 a season: lost answer, the name put right, saved again: one season', async ({ page }) => {
  const org = await seedOrg('season1', { plan: 'league' });
  const names = async () => (await must('GET', `/owner/api/orgs/${org.id}/season`)).seasons.map((s) => s.name);
  const before = (await names()).length;
  await page.goto(`/owner/org/${org.id}?tab=season`);
  await page.getByRole('button', { name: '+ New season' }).click();
  await page.getByPlaceholder('2027 Season').fill('zz Sprnig');
  const made = loseAnswer(page, `/owner/api/orgs/${org.id}/season`);
  await page.getByRole('button', { name: 'Save season' }).click();
  await expect(page.getByText('made twice')).toBeVisible(); await made;
  await page.getByPlaceholder('2027 Season').fill('zz Spring');
  await page.getByRole('button', { name: 'Save season' }).click();
  await expect(page.getByText('Season saved.')).toBeVisible();
  const now = await names(); expect(now).toHaveLength(before + 1); expect(now).toContain('zz Spring'); expect(now).not.toContain('zz Sprnig');
});

test('O5 a paid group set to Free: the owner is asked, a no changes nothing, and back on Crew nothing is lost', async ({ page }) => {
  const org = await seedOrg('tofree', { plan: 'crew' });
  const { ev } = await seedEvent(org, 'tofree', { teams: [{ team_name: 'zz Oak', players: ['zz Ann'] }] });
  await setStatus(ev.id, 'live');
  const board = () => call('GET', `/api/public/org/${org.slug}/event/${ev.slug}/leaderboard`);
  const plan = async () => (await must('GET', `/owner/api/orgs/${org.id}/summary`)).plan.id;
  let asked = ''; let yes = false;
  page.on('dialog', (d) => { asked = d.message(); return yes ? d.accept() : d.dismiss(); });
  for (const tab of ['plan', 'season']) {
    await page.goto(`/owner/org/${org.id}?tab=${tab}`);
    const pick = tab === 'plan' ? page.getByLabel('Change plan') : page.locator('.season-plan select');
    asked = ''; yes = false;
    await pick.selectOption('group_free');
    await expect.poll(() => asked).toContain('1 saved round. It stays until');
    expect(asked).toContain('deleted for good'); expect(asked).toContain(org.name);
    await expect(pick).toBeEnabled(); await expect(pick).toHaveValue('crew'); expect(await plan()).toBe('crew');
    yes = true;
    await pick.selectOption('group_free');
    await expect(pick).toHaveValue('group_free'); expect(await plan()).toBe('group_free');
    expect((await board()).status).toBe(200);
    await page.goto(`/owner/org/${org.id}?tab=plan`);
    await expect(page.getByText(/One round from before the move to Free: kept until \w+ \d+, \d{4}/)).toBeVisible();
    asked = '';
    await page.getByLabel('Change plan').selectOption('crew');
    await expect(page.getByText('from before the move to Free')).toHaveCount(0); expect(asked).toBe(''); expect(await plan()).toBe('crew');
  }
  expect((await board()).status).toBe(200);
});
