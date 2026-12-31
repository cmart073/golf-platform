// Test Guy's own cases for the home page (FAIR-95). Made-up data only.
import { test, expect } from '@playwright/test';
import { checkServer, watchErrors, cleanup, RUN } from './helpers.mjs';
import { visitor, you, buddy, go, ctxNow, spill, clipped, tinyText, HAS } from './tg-lib.mjs';
import { GROUP_PLANS } from '../../functions/_season.js';
import { seasonCardPrice } from '../../functions/_pricing.js';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);
test.beforeEach(() => {
  const n = test.info().title.split(' ')[0];
  test.skip(!HAS.B, 'no practice hole yet');
  test.skip(HAS.C && ['B7', 'B8', 'B12'].includes(n), 'the booking form moved to /book');
  test.skip(HAS.E && n === 'B9', 'the plans moved to /pricing');
});
const card = (page) => page.getByRole('region', { name: 'Practice hole' });
const n1 = (page) => card(page).getByLabel('First player’s name');
const n2 = (page) => card(page).getByLabel('Second player’s name');

test('B1 names typed in the practice hole come along from every "start" on the page', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  const count = await page.locator('a[href^="/start"]').count();
  const lost = [];
  for (let i = 0; i < count; i++) {
    await page.goto('about:blank'); await page.goto('/');
    await n1(page).fill('zz Al'); await n2(page).fill('zz Bo');
    const a = page.locator('a[href^="/start"]').nth(i);
    if (!(await a.isVisible())) continue;
    const label = `${i} "${await a.innerText()}" in ${await a.evaluate((e) => e.closest('header, footer, section, .s-bar')?.className || '')}`;
    await a.click();
    await expect(you(page)).toBeVisible();
    const got = [await you(page).inputValue(), await buddy(page).inputValue()];
    if (got.join() !== 'zz Al,zz Bo') lost.push(`${label} -> [${got}]`);
  }
  console.log('TG B1 start links:', count, 'names lost from:', JSON.stringify(lost));
  expect(lost).toEqual([]);
});

test('B2 back to the home page, other names typed: the newest names count', async ({ page }) => {
  await page.goto('/');
  await n1(page).fill('zz Al'); await n2(page).fill('zz Bo');
  await page.locator('.s-bar').getByRole('link', { name: 'Start a free round' }).click();
  await expect(you(page)).toHaveValue('zz Al');
  await page.goBack();
  await n1(page).fill('zz Cy'); await n2(page).fill('zz Di');
  await page.locator('.s-bar').getByRole('link', { name: 'Start a free round' }).click();
  await expect(you(page)).toBeVisible();
  expect([await you(page).inputValue(), await buddy(page).inputValue()]).toEqual(['zz Cy', 'zz Di']);
});

test('B3 names typed and three holes played: nothing sent, nothing kept anywhere', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const kept = () => page.evaluate(async () => {
    const c = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) c.push(r.url);
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, (await indexedDB.databases()).map((d) => d.name), c.filter((u) => !/\/assets\/|brand|favicon|index/.test(u)), location.href, history.state]);
  });
  const before = await kept();
  const sent = [];
  context.on('request', (r) => { if (!/\.(woff2|css|js|svg|png)$/.test(new URL(r.url()).pathname)) sent.push(r.url()); });
  await n1(page).fill('zz Secret'); await n2(page).fill('zz Name');
  for (const h of [7, 8, 9]) { await page.getByRole('button', { name: 'One more for zz Secret' }).click(); await page.getByRole('button', { name: `Save hole ${h}` }).click(); }
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  expect(await kept()).toBe(before);
});

test('B4 fifteen made-up practice rounds score the way golf does', async ({ page }) => {
  test.setTimeout(120000);
  const errs = watchErrors(page);
  await page.goto('/');
  const rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
  const fmt = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${-n}`);
  for (let round = 0; round < 15; round++) {
    let par = [2, 3]; let up = 1; let ride = 1; let skins = [3, 2];
    for (const [i, p] of [4, 3, 5].entries()) {
      const s = [0, 1].map(() => Math.max(1, Math.min(12, p + Math.round((rnd() - 0.4) * 5))));
for (const k of [0, 1]) { const at = card(page).locator('.s-pl').nth(k).getByRole('button'); for (let n = p; n < s[k]; n++) await at.nth(1).click(); for (let n = p; n > s[k]; n--) await at.nth(0).click(); }
      await expect(card(page).locator('output')).toHaveText(s.map(String));
      await page.getByRole('button', { name: `Save hole ${7 + i}` }).click();
      par = par.map((v, k) => v + s[k] - p);
      if (s[0] === s[1]) ride += 1; else { const w = s[0] < s[1] ? 0 : 1; up += w ? -1 : 1; skins[w] += ride + 1; ride = 0; }
      const facts = card(page).locator('.s-facts dd');
      await expect(facts.nth(0)).toHaveText(up === 0 ? `All square thru ${7 + i}` : `${up > 0 ? 'Mike' : 'Dave'} ${Math.abs(up)} UP thru ${7 + i}`);
      await expect(facts.nth(1)).toHaveText(`Mike ${skins[0]}, Dave ${skins[1]}${ride ? `, ${ride} riding` : ''}`);
      const rows = [['Mike', par[0]], ['Dave', par[1]]].sort((a, b) => a[1] - b[1]);
      await expect(card(page).locator('.s-lb > li').nth(0)).toContainText(rows[0][0]);
      await expect(card(page).locator('.s-lb > li').nth(0)).toContainText(fmt(rows[0][1]));
      await expect(card(page).locator('.s-lb > li').nth(1)).toContainText(fmt(rows[1][1]));
    }
    await card(page).getByRole('button', { name: 'Play the practice holes again' }).click();
  }
  errs.check();
});

test('B5 a double tap on Save saves one hole', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Save hole 7' }).dblclick();
  console.log('TG B5 after a double tap:', await card(page).locator('h2').innerText());
  await expect(page.getByRole('button', { name: 'Save hole 8' })).toBeVisible();
});

for (const w of [360, 412]) test(`B6 at ${w} wide with the longest names nothing spills or is cut`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  await page.goto('/');
  expect.soft(await spill(page), 'as it opens').toEqual([]);
  expect.soft(await clipped(page), 'words cut').toEqual([]);
  expect.soft(await tinyText(page), 'boxes under 16px').toEqual([]);
  await n1(page).fill('WWWWWWWWWWWWWW'); await n2(page).fill('MMMMMMMMMMMMMM');
  for (const h of [7, 8]) await page.getByRole('button', { name: `Save hole ${h}` }).click();
  expect.soft(await spill(page), 'practice names').toEqual([]);
  await page.getByRole('button', { name: 'Save hole 9' }).click();
  expect.soft(await spill(page), 'practice done').toEqual([]);
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', players: ['W'.repeat(40), 'M'.repeat(40), 'W'.repeat(39), 'M'.repeat(39)], saved_at: Date.now() })));
  await page.reload();
  await expect(page.getByText('Welcome back')).toBeVisible();
  expect.soft(await spill(page), 'welcome back').toEqual([]);
  await page.getByRole('button', { name: 'Menu' }).click();
  expect.soft(await spill(page), 'menu').toEqual([]);
});

for (const w of [360, 412]) test(`B7 at ${w} wide every tap to a section lands on it, not under or past it`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  const at = (id) => page.evaluate((x) => document.getElementById(x).getBoundingClientRect().top, id);
  for (const [what, press, id] of [
    ['outing door', () => page.getByRole('link', { name: /^An outing/ }).click(), 'pricing'],
    ['course door', () => page.getByRole('link', { name: /^A season/ }).click(), 'pricing'],
    ['bottom bar Outing', () => page.locator('.s-bar').getByRole('link', { name: 'Outing' }).click(), 'pricing'],
    ['menu', async () => { await page.getByRole('button', { name: 'Menu' }).click(); await page.getByRole('navigation').getByRole('link', { name: /Outings and courses/ }).click(); }, 'pricing'],
  ]) {
    await page.goto('about:blank'); await page.goto('/');
    await press();
    await page.waitForTimeout(900);
    expect.soft(Math.abs(await at(id)), `${what}: ${id} is ${await at(id)}px from the top`).toBeLessThan(100);
    await expect.soft(page.getByRole('navigation', { name: 'Site' })).toBeHidden();
  }
  for (const link of ['/?plan=outing#book', '/#groups', '/#trips', '/#faq', '/?plan=crew&ref=weaverridge&via=lb#book']) {
    await page.goto('about:blank'); await page.goto(link);
    await page.waitForTimeout(1200);
    const top = await at(link.split('#')[1]);
    expect.soft(Math.abs(top), `${link} is ${top}px from the top`).toBeLessThan(120);
  }
});

test('B8 the bottom bar never covers the booking form’s button, its message or the end of the page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"zz slow down"}' }));
  await page.goto('/?plan=unsure#book');
  await page.getByLabel(/^Your name/).fill('zz Mike');
  await page.getByLabel(/^Email/).fill('zz-tg@example.com');
  await page.locator('#book').getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByText('zz slow down')).toBeVisible();
  await expect(page.getByLabel(/^Your name/)).toHaveValue('zz Mike');
  const bar = await page.locator('.s-bar').boundingBox();
  const msg = await page.getByText('zz slow down').boundingBox();
  expect.soft(msg.y + msg.height, 'the message is above the bar').toBeLessThanOrEqual(bar.y + 1);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  const end = await page.locator('.s-foot').boundingBox(); const b2 = await page.locator('.s-bar').boundingBox();
  expect(end.y + end.height, 'the footer ends above the bar').toBeLessThanOrEqual(b2.y + 1);
});

test('B9 every price on the page is the server’s, and free means four', async ({ page }) => {
  await page.goto('/');
  const price = (name) => page.locator('.lp-price', { has: page.getByRole('heading', { name, exact: true }) }).locator('.lp-price-amt');
  for (const [name, id] of [['Free', 'group_free'], ['Foursome', 'foursome'], ['Crew', 'crew'], ['League', 'league'], ['Outing', 'outing'], ['Outing + On-site', 'outing_onsite']]) {
    const p = GROUP_PLANS[id]?.price;
    if (p == null) { console.log('TG B9 no server price for', id); continue; }
    await expect.soft(price(name)).toContainText(`$${p}`);
  }
  await expect.soft(price('Course Season')).toContainText(seasonCardPrice().price);
  await expect.soft(page.getByRole('link', { name: /^A season/ })).toContainText(seasonCardPrice().price);
  await expect.soft(page.getByRole('link', { name: /^An outing/ })).toContainText(`from $${GROUP_PLANS.outing.price}`);
  expect(GROUP_PLANS.group_free.players).toBe(4);
  const all = await page.locator('body').innerText();
  console.log('TG B9 every $:', [...new Set(all.match(/\$[\d,]+/g))].join(' '));
  expect.soft(all).not.toMatch(/Peoria|Jeff Martin/i);
});

test('B10 a Free round after a trip: a month later the dead round is not offered', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ ok: true, group: 'zz trip', plan: 'trip', held_until: '2026-12-01T00:00:00Z', players: ['a', 'b'], scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', season_url: '/o/g-x/season', saved_at: Date.now() - 20 * 86400000 })));
  await page.reload();
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await go(page).click();
  await ctxNow(page);
  await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('fl-free-round')); localStorage.setItem('fl-free-round', JSON.stringify({ ...r, saved_at: Date.now() - 30 * 86400000 })); });
  await page.goto('/');
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Keep scoring' })).toHaveCount(0);
});

test('B11 from the practice hole to a real scored round, and the phone welcomes them back', async ({ page }) => {
  const errs = watchErrors(page);
  await visitor(page);
  await page.goto('/');
  await n1(page).fill('zz Al'); await n2(page).fill('zz Bo');
  for (const h of [7, 8, 9]) await page.getByRole('button', { name: `Save hole ${h}` }).click();
  await card(page).getByRole('link', { name: 'Start our round' }).click();
  await go(page).click();
  const c = await ctxNow(page);
  expect(c.teams.map((t) => t.team_name).sort()).toEqual(['zz Al', 'zz Bo']);
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  await page.getByLabel('zz Al strokes', { exact: true }).fill('4'); await page.getByLabel('zz Bo strokes', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Save Hole 1' }).click();
  await expect(page.getByText('Hole 1 saved')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Welcome back, zz Al and zz Bo')).toBeVisible();
  await page.getByRole('link', { name: 'Leaderboard', exact: true }).click();
  await expect(page.getByText('zz A').first()).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Keep scoring' }).click();
  await expect(page.getByText('zz Al').first()).toBeVisible();
  errs.check();
});

test('B12 booking Crew from a plan card, with names typed first', async ({ page }) => {
  await visitor(page);
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'crew' }) }));
  await page.goto('/');
  await n1(page).fill('zz Al'); await n2(page).fill('zz Bo');
  await page.getByRole('link', { name: 'Get Crew' }).click();
  await expect(page.locator('input[name="plan"][value="crew"]')).toBeChecked();
  await page.getByLabel(/^Your name/).fill('zz Al');
  await page.getByLabel(/^Email/).fill('zz-tg@example.com');
  await page.getByLabel(/^Group name/).fill(`zz tg ${RUN}`);
  await page.locator('#book').getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
  await expect(you(page)).toHaveValue('zz Al');
  await page.goBack();
  await expect(page.getByText('Your group can play now')).toBeVisible();
});

test('B13 the tab’s name is right after going back and forth', async ({ page }) => {
  await page.goto('/');
  const home = await page.title();
  await page.locator('.s-bar').getByRole('link', { name: 'Start a free round' }).click();
  await expect(page).toHaveTitle(/Start a free round/);
  await page.goBack();
  await expect(card(page)).toBeVisible();
  await expect(page).toHaveTitle(home);
});
