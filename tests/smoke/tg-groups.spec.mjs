// Test Guy's own cases for groups, trips and games (FAIR-98).
import { test, expect } from '@playwright/test';
import { checkServer, watchErrors } from './helpers.mjs';
import { spill, clipped, tinyText } from './tg-lib.mjs';
import { GROUP_PLANS } from '../../functions/_season.js';
import { PLAN_FEATURES } from '../../functions/_plan_limits.js';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
const PAGES = ['/golf-groups', '/golf-trips', '/skins', '/match-play', '/nassau'];

test('D1 every price is the server’s, and each plan line books that plan at that price', async ({ page }) => {
  const ok = new Set(['$0', ...['foursome', 'crew', 'league', 'trip'].map((k) => `$${GROUP_PLANS[k].price}`), '$7', '$5', '$4']);
  for (const p of PAGES) { await page.goto(p); const all = [...new Set((await page.locator('body').innerText()).match(/\$[\d,]+/g) || [])]; console.log('TG D1', p, all.join(' ')); expect.soft(all.filter((x) => !ok.has(x)), p).toEqual([]); }
  for (const [i, id] of ['free', 'foursome', 'crew', 'league'].entries()) {
    await page.goto('/golf-groups');
    const line = page.locator('.s-lines details').nth(i);
    const price = (await line.locator('summary').innerText()).match(/\$\d+/)[0];
    await line.locator('summary').click(); await line.getByRole('link').click();
    if (id === 'free') { await expect(page).toHaveURL(/\/start$/); continue; }
    await expect(page.locator('.s-sum b')).toContainText(`, ${price}`);
    await expect(page).toHaveURL(new RegExp(`plan=${id}$`));
  }
});

test('D2 what each plan line promises is what the server allows that plan', async ({ page }) => {
  await page.goto('/golf-groups');
  const text = async (i) => { const l = page.locator('.s-lines details').nth(i); await l.locator('summary').click(); return l.innerText(); };
  const [free, four, crew, league] = [await text(0), await text(1), await text(2), await text(3)];
  const F = PLAN_FEATURES;
  expect.soft(/logo and colors/i.test(crew)).toBe(F.crew.branding); expect.soft(/logo/i.test(four)).toBe(F.foursome.branding);
  expect.soft(/best rounds/i.test(crew)).toBe(F.crew.best_rounds);
  expect.soft(/league table/i.test(league)).toBe(F.league.leagues); expect.soft(/league table/i.test(crew)).toBe(F.crew.leagues);
  expect.soft(/Points by place/i.test(league)).toBe(F.league.custom_points); expect.soft(/Rematch/i.test(four)).toBe(F.foursome.rematch);
  expect.soft(/double points/i.test(four)).toBe(F.foursome.double_points);
  expect.soft(free).toContain('72 hours'); expect.soft(free).not.toMatch(/nassau|wolf|rematch|season table/i);
});

test('D3 season and trip samples add up', async ({ page }) => {
  await page.goto('/golf-groups');
  const rows = await page.locator('.s-card .s-table tbody tr').evaluateAll((l) => l.map((r) => [...r.children].map((c) => c.textContent)));
  expect(rows.reduce((n, r) => n + Number(r[2]), 0)).toBe(9 * 6); expect(rows.reduce((n, r) => n + Number(r[3]), 0)).toBe(9);
  expect([...rows].sort((a, b) => b[2] - a[2])).toEqual(rows);
});

test('D4 quick taps through the games keep each page’s words and samples together', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/golf-groups');
  for (const g of ['Skins', 'Nassau', 'Wolf', 'Match play', 'Wolf']) await page.locator('.s-chip', { hasText: g }).click();
  await expect(page.locator('.s-game')).toContainText('Tom is the wolf on 12'); await expect(page.locator('.s-game')).toContainText('Foursome and up');
  await page.goto('/nassau/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Nassau');
  for (let i = 0; i < 9; i++) await page.locator('.s-step button').click();
  await expect(page.locator('.s-holes li[aria-current]')).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Games' }).getByRole('link', { name: 'Skins' }).click();
  await expect(page.locator('.s-holes li b')).toHaveCount(1);
  await expect(page.locator('main')).toContainText('Free for up to 4 players');
  errs.check();
});

for (const w of [360, 412]) test(`D5 at ${w} wide, everything open: nothing spills, nothing under the bar`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  for (const p of PAGES) {
    await page.goto(p);
    for (const s of await page.locator('main details').all()) await s.evaluate((d) => { d.removeAttribute('name'); d.open = true; });
    while (await page.getByRole('button', { name: 'Play the next hole' }).count()) await page.getByRole('button', { name: 'Play the next hole' }).click();
    expect.soft(await spill(page), p).toEqual([]); expect.soft(await clipped(page), p).toEqual([]); expect.soft(await tinyText(page), p).toEqual([]);
    const over = await page.evaluate(async () => { window.scrollTo(0, 1e6); await new Promise((f) => setTimeout(f, 200)); const b = document.querySelector('.s-bar')?.getBoundingClientRect(); return b ? document.querySelector('.s-foot').getBoundingClientRect().bottom - b.top : 0; });
    expect.soft(over, `${p} footer under the bar`).toBeLessThanOrEqual(1);
  }
});

test('D6 (note) Back from the booking page returns to the place they left', async ({ page }) => {
  await page.goto('/golf-groups');
  const line = page.locator('.s-lines details').nth(2);
  await line.locator('summary').click(); await line.getByRole('link').scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await line.getByRole('link').click(); await expect(page.locator('.s-sum')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack(); await page.waitForTimeout(700);
  console.log('TG D6 scroll before', before, 'after Back', await page.evaluate(() => scrollY));
});
