// FL-95: the home page. A visitor scores a practice hole before reading
// anything, takes the names along to the start page, and finds the page made
// for them. Nothing done in the practice hole is saved or sent.
import { test, expect } from '@playwright/test';
import { checkServer, watchErrors, unreadable } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);

const card = (page) => page.getByRole('region', { name: 'Practice hole' });
const board = (page) => card(page).locator('.s-lb > li');
const said = (page) => card(page).locator('p[role="status"]');
const match = (page) => card(page).locator('.s-facts');
const pad = (page, name, v) => card(page).getByRole('button', { name: `${name}, ${v}`, exact: true });
const onPractice = (page, h) => card(page).getByRole('heading', { name: new RegExp(`^Hole ${h}, par`) });

test('P1 the practice hole keeps score, the match and the skins, and sends nothing', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/');
  await expect(card(page)).toBeInViewport();
  await expect(card(page)).toContainText('Practice');
  await page.waitForLoadState('networkidle');
  const kept = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  const before = await kept();
  const sent = [];
  page.on('request', (r) => sent.push(r.url()));
  // Hole 7, par 4: Mike 3, Dave 4. Mike takes it, and the skin that was riding.
  await expect(match(page)).toContainText('Mike 1 UP thru 6');
  await expect(card(page).getByRole('button', { name: /save/i }), 'no Save button, like the real card').toHaveCount(0);
  await pad(page, 'Mike', 3).click(); await expect(pad(page, 'Mike', 3)).toHaveAttribute('aria-pressed', 'true'); await expect(said(page)).toHaveText('Mike, hole 7: 3. Now Dave.');
  await pad(page, 'Dave', 4).click(); await expect(onPractice(page, 8)).toBeVisible();
  await expect(said(page)).toHaveText('Mike takes hole 7 and 2 skins.');
  await expect(match(page)).toContainText('Mike 2 UP thru 7');
  await expect(match(page)).toContainText('Mike 5, Dave 2');
  await expect(board(page).nth(0)).toContainText(/Mike.*\+1/);
  await expect(board(page).nth(1)).toContainText(/Dave.*\+3/);
  // Hole 8, par 3: tied, the skin rides.
  await pad(page, 'Mike', 3).click(); await pad(page, 'Dave', 3).click();
  await expect(said(page)).toHaveText('Hole 8 is halved. The skin rides on the next one.');
  // Hole 9, par 5: Dave birdies, two skins.
  await pad(page, 'Dave', 4).click(); await pad(page, 'Mike', 5).click();
  await expect(said(page)).toHaveText('Dave takes hole 9 and 2 skins.');
  await expect(match(page)).toContainText('Mike 1 UP thru 9');
  await expect(card(page)).toContainText('That’s the whole job');
  expect(sent, 'nothing sent').toEqual([]);
  expect(await kept(), 'nothing stored').toBe(before);
  await card(page).getByRole('button', { name: 'Play the practice holes again' }).click();
  await expect(match(page)).toContainText('Mike 1 UP thru 6');
  errs.check();
});

test('P2 names typed here are already on the start page', async ({ page }) => {
  await page.goto('/');
  await card(page).getByLabel('First player’s name').fill('zz Al');
  await card(page).getByLabel('Second player’s name').fill('zz Bo');
  await expect(board(page).nth(0)).toContainText('zz Al');
  for (const par of [4, 3, 5]) { await pad(page, 'zz Al', par).click(); await pad(page, 'zz Bo', par).click(); }
  await card(page).getByRole('link', { name: 'Start our round' }).click();
  await expect(page.getByLabel('You', { exact: true })).toHaveValue('zz Al');
  await expect(page.getByLabel('Your buddy', { exact: true })).toHaveValue('zz Bo');
});

test('P3 the made-up names never turn up in a real round', async ({ page }) => {
  await page.goto('/');
  await pad(page, 'Mike', 4).click(); await pad(page, 'Dave', 4).click();
  await page.locator('.s-bar').getByRole('link', { name: 'Start a free round' }).click();
  await expect(page.getByLabel('You', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Your buddy', { exact: true })).toHaveValue('');
});

test('P4 three doors, and every link on the page goes somewhere', async ({ page, request }) => {
  await page.goto('/');
  for (const [door, there] of [['A round with my group', '/golf-groups'], ['An outing I’m running', '/outings'], ['A season at our course', '/courses']]) {
    await page.goto('/');
    await page.getByRole('link', { name: new RegExp(`^${door}`) }).click();
    if (there[0] === '#') await expect(page.locator(there)).toBeInViewport();
    else await expect(page).toHaveURL(new RegExp(`${there}$`));
  }
  await page.goto('/');
  const hrefs = [...new Set(await page.locator('a[href]').evaluateAll((all) => all.map((a) => a.getAttribute('href'))))];
  expect(hrefs.length).toBeGreaterThan(12);
  for (const href of hrefs) {
    if (href.startsWith('mailto:')) continue;
    const [path, part] = href.split('#');
    if (part) { await page.goto(path || "/"); await expect(page.locator(`[id="${part}"]`), href).toHaveCount(1); continue; }
    const html = await request.get(path || '/');
    expect(html.status(), href).toBe(200);
    await page.goto(path || '/');
    await expect(page.getByText(/can.t find that page/i), href).toHaveCount(0);
  }
});

test('P5 a phone with a round sees it first', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveCount(0);
  const keep = (extra) => page.evaluate((x) => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', players: ['zz Mike', 'zz Dave'], saved_at: Date.now(), ...x })), extra);
  await keep({});
  await page.reload();
  await expect(page.getByText('Welcome back, zz Mike and zz Dave')).toBeInViewport();
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveAttribute('href', '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  // A Free round from last month is long gone: no button to a dead end.
  await keep({ saved_at: Date.now() - 30 * 86400000 });
  await page.reload();
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveCount(0);
});

for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`P6 at ${w} wide nothing is cut off and nothing is too small to press`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await expect(card(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // The top bar and the bottom bar: every word inside the screen.
    const out = await page.evaluate(() => [...document.querySelectorAll('.s-top a, .s-top button, .s-bar a')].filter((e) => e.offsetParent)
      .map((e) => [e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5 || r.height < 44).map(([t, r]) => `${t} ${r.left} ${r.right} ${r.height}`));
    expect(out).toEqual([]);
    const small = await page.evaluate(() => [...document.querySelectorAll('.s-play button, .s-play input, .s-play a')].filter((e) => { const r = e.getBoundingClientRect(); return e.offsetParent && (r.height < 44 || r.width < 44); }).map((e) => e.outerHTML.slice(0, 80)));
    expect(small).toEqual([]);
    // The hole itself is on the first screen, above the bottom bar.
    const last = await pad(page, 'Dave', 6).boundingBox();
    const bar = w < 900 ? (await page.locator('.s-bar').boundingBox()).y : h;
    expect(last.y + last.height).toBeLessThanOrEqual(bar);
  });
}

test('P7 the prices on the doors are the prices on the plans', async ({ page }) => {
  await page.goto('/');
  const doors = [await page.getByRole('link', { name: /^An outing/ }).innerText(), await page.getByRole('link', { name: /^A season/ }).innerText()];
  await page.goto('/pricing');
  const price = async (n) => (await page.locator('.s-lines').nth(1).locator('summary').nth(n).locator('em').innerText()).match(/\$[\d,]+/)[0];
  expect(doors[0]).toContain(await price(0));
  expect(doors[1]).toContain(await price(2));
});

test('P8 keyboard only: score a hole and start', async ({ page }) => {
  await page.goto('/');
  await pad(page, 'Mike', 3).focus(); await page.keyboard.press('Enter'); await expect(pad(page, 'Mike', 3)).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab'); // past 4, 5, 6 and Dave's name, to his 3
  await expect(pad(page, 'Dave', 3)).toBeFocused(); await page.keyboard.press('Space');
  await expect(onPractice(page, 8)).toBeVisible(); await expect(pad(page, 'Dave', 2)).toBeFocused();
});

test('P9 every word can be read against what is behind it', async ({ page }) => {
  for (const path of ['/', '/start']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    expect(await unreadable(page), path).toEqual([]);
  }
});

// ── What Test Guy found (Dec 30) ──
const first = (page) => card(page).getByLabel('First player\u2019s name');
const second = (page) => card(page).getByLabel('Second player\u2019s name');

test('P10 names typed in the practice hole come along from every way to start on the page', async ({ page }) => {
  await page.goto('/');
  await expect(card(page)).toBeVisible();
  const count = await page.locator('a[href^="/start"]').count();
  const lost = []; let tried = 0;
  for (let i = 0; i < count; i++) {
    await page.goto('about:blank');
    await page.goto('/');
    await first(page).fill('zz Al');
    await second(page).fill('zz Bo');
    const a = page.locator('a[href^="/start"]').nth(i);
    if (!(await a.isVisible())) continue;
    const label = await a.innerText();
    tried += 1;
    await a.click();
    await expect(page.getByLabel('You', { exact: true })).toBeVisible();
    const got = [await page.getByLabel('You', { exact: true }).inputValue(), await page.getByLabel('Your buddy', { exact: true }).inputValue()];
    if (got.join() !== 'zz Al,zz Bo') lost.push(`${i} ${label}: ${got}`);
  }
  expect(tried).toBeGreaterThan(1); // the bottom bar and the footer: the plan cards have a page of their own now
  expect(lost).toEqual([]);
});

test('P11 back home, other names typed: the newest names count', async ({ page }) => {
  const start = page.locator('.s-bar').getByRole('link', { name: 'Start a free round' });
  await page.goto('/');
  await first(page).fill('zz Al');
  await second(page).fill('zz Bo');
  await start.click();
  await expect(page.getByLabel('You', { exact: true })).toHaveValue('zz Al');
  await page.goBack();
  await first(page).fill('zz Cy');
  await second(page).fill('zz Di');
  await start.click();
  await expect(page.getByLabel('You', { exact: true })).toHaveValue('zz Cy');
  await expect(page.getByLabel('Your buddy', { exact: true })).toHaveValue('zz Di');
  // A name changed on the form itself stays when nothing new is typed here.
  await page.getByLabel('You', { exact: true }).fill('zz Ed');
  await page.goBack();
  await expect(card(page)).toBeVisible();
  await start.click();
  await expect(page.getByLabel('You', { exact: true })).toHaveValue('zz Ed');
});

test('P12 a double tap is one score, and never the next hole or the way out', async ({ page }) => {
  await page.goto('/');
  const twice = async (b, ms) => { const r = await b.boundingBox(); const at = [r.x + r.width / 2, r.y + r.height / 2]; await page.touchscreen.tap(...at); await page.waitForTimeout(ms); await page.touchscreen.tap(...at); await page.waitForTimeout(500); };
  await twice(pad(page, 'Mike', 4), 150); await twice(pad(page, 'Dave', 5), 150);
  await expect(onPractice(page, 8)).toBeVisible(); await expect(card(page).locator('[aria-pressed=true]')).toHaveCount(0);
  await pad(page, 'Mike', 3).tap(); await twice(pad(page, 'Dave', 3), 250); await expect(onPractice(page, 9)).toBeVisible(); await expect(card(page).locator('[aria-pressed=true]')).toHaveCount(0);
  await pad(page, 'Mike', 5).tap(); await twice(pad(page, 'Dave', 5), 200); await expect(card(page)).toContainText('That\u2019s the whole job'); await expect(page).toHaveURL(/\/$/);
  // Two players right after each other are two scores.
  await card(page).getByRole('button', { name: 'Play the practice holes again' }).tap(); await pad(page, 'Mike', 4).tap(); await pad(page, 'Dave', 5).tap(); await expect(onPractice(page, 8)).toBeVisible();
});

test('P13 a saved round the page can\u2019t read never stops it from drawing', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/');
  for (const players of ['zz Mike', 7, null, {}]) {
    await page.evaluate((x) => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: `/match/${'A'.repeat(32)}`, players: x, saved_at: Date.now() })), players);
    await page.reload();
    await expect(page.getByRole('link', { name: 'Keep scoring' })).toBeVisible();
    await expect(card(page)).toBeVisible();
  }
  errs.check();
});
