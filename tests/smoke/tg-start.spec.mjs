// Test Guy's own cases for /start (FAIR-94). Made-up data, this machine only.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, must, cleanup, trackEvent, watchErrors, siteHeader, seedOrg } from './helpers.mjs';
import { visitor, you, buddy, go, more, ready, tokenNow, ctxNow, spill, clipped, startTwo, tinyText } from './tg-lib.mjs';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

// ── Old links ──
for (const [from, to] of [
  ['/?plan=free&ref=weaverridge&via=lb#pricing', '/start'],
  ['/?via=tv&ref=weaverridge&plan=free&fbclid=abc123#book', '/start?fbclid=abc123'],
  ['/?plan=free&again=1&ref=g-abc&via=grp#book', '/start?again=1'],
  ['/start/?ref=g-abc&via=grp', '/start/'],
]) test(`A1 ${from}: lands, names from this phone where asked, referral goes with a later booking`, async ({ page }) => {
  await visitor(page);
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', players: ['zz Mike', 'zz Dave'], saved_at: Date.now() })));
  await page.goto(from);
  await expect(you(page)).toBeVisible();
  await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }).toBe(to);
  await expect(you(page)).toHaveValue(from.includes('again=1') ? 'zz Mike' : '');
  let lead;
  await page.route('**/api/public/lead', (r) => { lead = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
  await page.goto('/?plan=unsure#book');
  await page.getByLabel(/^Your name/).fill('zz Mike');
  await page.getByLabel(/^Email/).fill('zz-tg@example.com');
  await page.locator('#book').getByRole('button', { name: 'Get started' }).click();
  await expect.poll(() => lead && [lead.ref, lead.via]).toEqual([/ref=([^&#]+)/.exec(from)[1], /via=(\w+)/.exec(from)[1]]);
});

// ── A whole round, as a golfer plays it ──
test('A2 four players, strokes, skins: start, score nine holes, board, finish, same players again', async ({ page, context }) => {
  test.setTimeout(120000);
  const errs = watchErrors(page);
  await visitor(page);
  await page.goto('/start');
  const names = ['zz Mike', 'zz Dave', 'zz Tom', 'zz Joe'];
  await you(page).fill(names[0]); await buddy(page).fill(names[1]);
  for (const n of names.slice(2)) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type(n); }
  await page.getByLabel('Stroke play').check();
  await page.getByLabel(/^Play skins too/).check();
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByLabel('Other', { exact: true }).check();
  await page.getByLabel('How many?').selectOption('9');
  await page.getByLabel('Who gets them?').selectOption({ label: 'zz Joe' });
  await go(page).click();
  const c = await ctxNow(page);
  const board = await page.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round')).leaderboard_url);
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  const total = Object.fromEntries(names.map((n) => [n, 0]));
  for (let h = 1; h <= 9; h++) {
    await expect(page.getByRole('button', { name: `Save Hole ${h}` })).toBeVisible();
    for (const [i, n] of names.entries()) { const s = 3 + ((h + i) % 4); total[n] += s; await page.getByLabel(`${n} strokes`, { exact: true }).fill(String(s)); }
    await page.getByRole('button', { name: `Save Hole ${h}` }).click();
    await expect(page.getByText(`Hole ${h} saved`).first()).toBeVisible();
    if (h < 9) { const next = page.getByRole('button', { name: `Save Hole ${h + 1}` }); if (!(await next.isVisible())) await page.waitForTimeout(1500); }
  }
  const after = await must('GET', `/api/score/match/${tokenNow(page)}/context`);
  const got = {};
  for (const t of after.teams) got[t.team_name] = Object.values(t.scores).reduce((n, v) => n + Number(v?.strokes ?? v), 0);
  expect(got).toEqual(total);
  // A buddy opens the texted leaderboard on another phone.
  const other = await context.newPage();
  await other.goto(board);
  for (const n of ['zz M', 'zz D', 'zz T', 'zz J']) await expect(other.getByText(n).first()).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Finish round' }).click();
  await page.getByRole('link', { name: 'Start a new free round' }).click();
  await expect(page).toHaveURL(/\/start\?again=1$/);
  await expect(you(page)).toHaveValue('zz Mike');
  await expect(page.getByLabel('Player 4 (optional)')).toHaveValue('zz Joe');
  await go(page).click();
  expect((await ctxNow(page)).event.id).not.toBe(c.event.id);
  errs.check();
});

// ── What was typed is never lost ──
test('A3a a picked course is still picked after a look at the Terms and back', async ({ page }) => {
  const org = await seedOrg('tgcourse');
  const pars = [5, 3, 4, 4, 5, 3, 4, 4, 5];
  const name = `zz Tgcourse ${RUN}`;
  await must('POST', `/api/admin/orgs/${org.id}/courses`, { body: { name, holes: 9, pars: Object.fromEntries(pars.map((p, i) => [i + 1, p])), force_new: true } });
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('Course (optional)').fill(name.slice(0, 12));
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByText('par 37, 9 holes', { exact: false })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await page.goBack();
  await expect(you(page)).toHaveValue('zz Mike');
  await go(page).click();
  const c = await ctxNow(page);
  expect(c.holes.map((h) => h.par), 'the pars of the course that was picked').toEqual(pars);
});
test('A3b pars typed by hand are still there after a look at the Terms and back', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await page.getByLabel('Hole 2 par').selectOption('3');
  await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await page.goBack();
  await go(page).click();
  const c = await ctxNow(page);
  expect(c.holes.slice(0, 2).map((h) => h.par), 'pars typed by hand').toEqual([5, 3]);
});
test('A3c pars typed by hand arrive when nobody leaves the page', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await page.getByLabel('Hole 2 par').selectOption('3');
  await go(page).click();
  expect((await ctxNow(page)).holes.slice(0, 3).map((h) => h.par)).toEqual([5, 3, 3]);
});
test('A4 Enter in the course box looks for the course, it does not start the round', async ({ page }) => {
  await visitor(page);
  let asked = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/public/start-round')) asked += 1; });
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('Course (optional)').click();
  await page.keyboard.type('zz Tgco');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  expect(asked, 'rounds started by the keyboard’s Enter in the course box').toBe(0);
});

test('A5 a Free round after a trip on the same phone is remembered as itself', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  // What this phone keeps after a booked trip has started (the server's own answer, saved as is).
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ ok: true, group: 'zz trip', plan: 'trip', held_until: '2026-12-01T00:00:00Z', players: ['a', 'b', 'c', 'd', 'e', 'f'], teams: [{ name: 'Team 1', players: ['a', 'b'] }, { name: 'Team 2', players: ['c', 'd'] }, { name: 'Team 3', players: ['e', 'f'] }], group_code: 'maple-birdie-river-47', scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', season_url: '/o/g-x/season', saved_at: Date.now() - 20 * 86400000 })));
  await page.reload();
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await go(page).click();
  await ctxNow(page);
  await expect(page.locator('main')).toContainText('zz Mike, zz Dave');
  await page.reload();
  await expect(page.getByText('Already playing?')).toBeVisible();
  console.log('TG A5 line:', await page.getByText('Already playing?').innerText());
  await expect(page.getByText('Already playing?')).toContainText('zz Mike, zz Dave');
});

test('A6 the round starts but its answer is lost on the way back: the words are true', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  let status = 0;
  await page.route('**/api/public/start-round', async (r) => { const a = await r.fetch(); status = a.status(); await r.abort('connectionreset'); }, { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  console.log('TG A6 server said', status, 'page says:', await page.getByRole('alert').innerText());
  expect(status).toBe(201);
  await expect(page.getByRole('alert')).not.toContainText('nothing was sent');
});

test('A7 a used Crew link with six names: free says four, names stay, two cleared and it starts', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await page.evaluate(() => sessionStorage.setItem('fl-held-start', JSON.stringify({ token: 'zz'.repeat(16), plan: 'crew', name: 'Crew', until: Date.now() + 3600000 })));
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
  await you(page).fill('zz P1'); await buddy(page).fill('zz P2');
  for (let i = 3; i <= 6; i++) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type(`zz P${i}`); }
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('already used');
  await page.getByRole('button', { name: 'Start a free round instead' }).click();
  await go(page).click();
  await expect(page.getByText('Free covers up to 4 players.').first()).toBeVisible();
  await expect(page.locator('#p5')).toHaveValue('zz P6');
  await page.locator('#p4').fill(''); await page.locator('#p5').fill('');
  await go(page).click();
  expect((await ctxNow(page)).teams).toHaveLength(4);
});

test('A8 names people really have arrive as typed', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  const names = ['O’Brien & Sons', 'José "Chi-Chi" Peña', '李雷 🏌️', 'zz 50% / #1 \\ {{7*7}}'];
  await you(page).fill(names[0]); await buddy(page).fill(names[1]);
  for (const n of names.slice(2)) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.locator('input:focus').fill(n); }
  await go(page).click();
  expect((await ctxNow(page)).teams.map((t) => t.team_name).sort()).toEqual([...names].sort());
  for (const n of names) await expect(page.locator('.s-sub').first()).toContainText(n);
});
test('A9 markup in a name is only text', async ({ page }) => {
  await visitor(page);
  let ran = false; page.on('dialog', (d) => { ran = true; d.dismiss(); });
  await page.goto('/start');
  await you(page).fill('<img src=x onerror=alert(1)>'); await buddy(page).fill('zz </p><b>Bo');
  await go(page).click();
  await ctxNow(page);
  expect(await page.locator('main img, main b').count()).toBe(0);
  expect(ran).toBe(false);
});

test('A10 a phone that refuses to store anything can still start and open the card', async ({ page }) => {
  await visitor(page);
  await page.addInitScript(() => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('no', 'SecurityError'); } }); });
  await page.goto('/?plan=free#book');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await go(page).click();
  await expect(ready(page)).toBeVisible();
  await expect(page.locator('.s-code')).toBeVisible();
});

test('A11 nine-hole course by mistake, then an 18-hole one: all 18 are played', async ({ page }) => {
  const org = await seedOrg('tgholes');
  for (const [n, h] of [['Nine', 9], ['Full', 18]]) await must('POST', `/api/admin/orgs/${org.id}/courses`, { body: { name: `zz Tgholes ${n} ${RUN}`, holes: h, pars: Object.fromEntries(Array.from({ length: h }, (_, i) => [i + 1, 4])), force_new: true } });
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await more(page).click();
  const box = page.getByLabel('Course (optional)');
  await box.fill('zz Tgholes');
  await page.getByRole('button', { name: /Tgholes Nine/ }).click();
  await page.getByRole('button', { name: 'Not this course' }).click();
  await box.fill('zz Tgholes F');
  await page.getByRole('button', { name: /Tgholes Full/ }).click();
  await go(page).click();
  expect((await ctxNow(page)).holes).toHaveLength(18);
});

test('A12 after starting: reload, Back and "another round" never start a second round or lose the first', async ({ page }) => {
  await visitor(page);
  let asked = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/public/start-round')) asked += 1; });
  await startTwo(page);
  await page.getByRole('button', { name: 'Start another round' }).click();
  await expect(you(page)).toHaveValue('');
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', /^\/match\//);
  await page.reload();
  await page.getByRole('link', { name: 'Keep scoring' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  await page.goBack();
  await expect(you(page)).toBeVisible();
  expect(asked).toBe(1);
});

test('A13 a round that was deleted long ago is not offered as "Already playing?"', async ({ page }) => {
  await page.goto('/start');
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', players: ['zz Mike', 'zz Dave'], saved_at: Date.now() - 30 * 86400000 })));
  await page.reload();
  await expect(you(page)).toBeVisible();
  await expect(page.getByText('Already playing?')).toHaveCount(0);
});

test('A14 every link on /start and on the ready screen goes somewhere', async ({ page, request }) => {
  test.setTimeout(120000);
  await visitor(page);
  await page.goto('/start');
  const grab = () => page.locator('a[href]').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
  const all = new Set(await grab());
  await startTwo(page);
  for (const h of await grab()) all.add(h);
  for (const href of all) {
    if (href.startsWith('mailto:')) { expect(href).toContain('chris@fairwayslive.com'); continue; }
    const [path, part] = href.split('#');
    expect((await request.get(path || '/')).status(), href).toBe(200);
    await page.goto('about:blank'); await page.goto(href);
    await expect(page.locator('h1, .ms-hole-label').first(), href).toBeVisible();
    await expect(page.getByText(/couldn.t find that page|Page not found/i), href).toHaveCount(0);
    if (part) { await page.waitForTimeout(900); const top = await page.evaluate((id) => document.getElementById(id)?.getBoundingClientRect().top, part); expect(Math.abs(top), `${href} sits at the top, is ${top}`).toBeLessThan(120); }
  }
});

// ── Nothing cut off ──
for (const w of [360, 412]) test(`A15 at ${w} wide with the longest names nothing spills or is cut, in every state`, async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  await visitor(page);
  const L = 'WWWWMMMMWWWWMMMMWWWWMMMMWWWWMMMMWWWWMMM'; // 39 letters, no space
  await page.goto('/start');
  await you(page).fill(L + 'A'); await buddy(page).fill(L + 'A');
  await go(page).click();
  await expect.soft(page.locator('#p1-err')).toBeVisible();
  await buddy(page).fill(L + 'B');
  await more(page).click();
  await page.getByLabel('Course (optional)').fill('W'.repeat(80));
  await page.getByLabel('2 strokes').check();
  await page.getByLabel(/^Play skins too/).check();
  await page.waitForTimeout(800);
  expect.soft(await spill(page), 'form').toEqual([]);
  expect.soft(await clipped(page), 'form words cut').toEqual([]);
  expect.soft(await tinyText(page), 'boxes under 16px zoom the page on an iPhone').toEqual([]);
  await page.getByLabel('Who gets them?').selectOption('1');
  expect.soft(await spill(page), 'strokes').toEqual([]);
  await page.getByLabel('Group name (optional)').fill('M'.repeat(60));
  await go(page).click();
  await ctxNow(page);
  expect.soft(await spill(page), 'ready screen').toEqual([]);
  await page.getByRole('button', { name: 'Keep our rounds' }).click();
  await page.waitForTimeout(700);
  expect.soft(await spill(page), 'upgrade panel').toEqual([]);
  expect.soft(await clipped(page), 'upgrade words cut').toEqual([]);
  await page.goto('/start');
  await expect(page.getByText('Already playing?')).toBeVisible();
  expect.soft(await spill(page), 'already playing line').toEqual([]);
});

test('A16 the form with a big text setting at 360 still fits', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/start');
  await page.evaluate(() => { document.body.style.zoom = '1.3'; });
  await more(page).click();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(over).toBeLessThanOrEqual(1);
});

test('A17 a booked Foursome really starts on its plan, with the referral, and the link works once', async ({ page }) => {
  await visitor(page);
  await page.goto('/?plan=foursome&ref=weaverridge&via=lb#book');
  await page.getByLabel(/^Your name/).fill('zz Mike');
  await page.getByLabel(/^Email/).fill(`zz-tg-${RUN}@example.com`);
  await page.getByLabel(/^Group name/).fill(`zz tg ${RUN}`);
  await page.locator('#book').getByRole('button', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/start$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await go(page).click();
  const c = await ctxNow(page);
  const orgs = await must('GET', '/api/admin/orgs');
  const org = (orgs.orgs || orgs).find((o) => o.id === c.event.org_id || o.name === `zz tg ${RUN}`);
  expect(org?.name).toBe(`zz tg ${RUN}`);
  await expect(page.locator('main')).toContainText('Your rounds are kept');
  await expect(page.locator('main')).not.toContainText(/72 hours|Want to keep/);
});

test('A19 (note) a booked Foursome whose answer is lost: what a second tap says', async ({ page }) => {
  await visitor(page);
  await page.goto('/?plan=foursome#book');
  await page.getByLabel(/^Your name/).fill('zz Mike');
  await page.getByLabel(/^Email/).fill(`zz-tg19-${RUN}@example.com`);
  await page.getByLabel(/^Group name/).fill(`zz tg19 ${RUN}`);
  await page.locator('#book').getByRole('button', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/start$/);
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await page.route('**/api/public/start-round', async (r) => { await r.fetch(); await r.abort('connectionreset'); }, { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await go(page).click();
  await expect(page.getByRole('alert')).not.toContainText('No signal');
  console.log('TG A19 second tap says:', await page.getByRole('alert').innerText());
});

test('A18 server trouble is told in plain words', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await page.route('**/api/public/start-round', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }), { times: 1 });
  await go(page).click();
  console.log('TG A18 says:', await page.getByRole('alert').innerText());
  await expect(you(page)).toHaveValue('zz Mike');
  await expect.soft(page.getByRole('alert')).not.toContainText(/JSON|text\/html|502/);
  await go(page).click();
  await ctxNow(page);
});
