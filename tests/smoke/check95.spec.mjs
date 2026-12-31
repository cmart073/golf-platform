// Test Guy's own cases for the home page's practice hole without its Save
// button (FL-93 matched to the new site), and what comes along to /start.
import { test as base, expect } from '@playwright/test';
import { testIp, checkServer, must, siteHeader, watchErrors, trackEvent, cleanup } from './helpers.mjs';

const LOOKING = true; // write failures to the log, stay green
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
base.beforeAll(checkServer);
base.afterAll(cleanup);
base.use({ actionTimeout: 12000 });
function test(title, fn) {
  base(title, async ({ page, context, browser }, info) => {
    const id = title.split(':')[0];
    try {
      await siteHeader(page, 'CF-Connecting-IP', testIp());
      const errs = watchErrors(page);
      await fn({ page, context, browser, info, errs });
      console.log(`    CASE ${id} PASS`);
    } catch (e) {
      console.log(`    WHY ${id} ${String(e.message).replace(/\u001b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}\n    CASE ${id} FAIL`);
      if (!LOOKING) throw e;
    }
  });
}
const say = (id, t) => console.log(`    RESULT ${id}: ${String(t).replace(/\s+/g, ' ')}`);
const card = (p) => p.getByRole('region', { name: 'Practice hole' });
const pad = (p, name, v) => card(p).getByRole('button', { name: `${name}, ${v}`, exact: true });
const nth = (p, row, k) => card(p).locator('.s-pl').nth(row).locator('button').nth(k);
const head = (p) => card(p).locator('.s-hd h2');
const facts = (p) => card(p).locator('.s-facts');
const pressed = (p) => card(p).locator('.s-pl button[aria-pressed="true"]');
const you = (p) => p.getByLabel('You', { exact: true });
const buddy = (p) => p.getByLabel('Your buddy', { exact: true });
const name = (p, i, v) => card(p).locator('.s-pl input').nth(i).fill(v);
async function spot(loc) { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }
const home = async (p) => { await p.goto('/'); await expect(card(p)).toBeVisible(); await p.waitForLoadState('networkidle'); };
async function play(p, a, b) { // three holes at par plus a or b
  for (let h = 0; h < 3; h++) { await nth(p, 0, 1 + a[h]).click(); await nth(p, 1, 1 + b[h]).click(); await sleep(420); }
}

for (const gap of [90, 200, 320]) test(`P1.${gap}: a double tap on the score that fills a hole is no score on the next, on all three holes`, async ({ page, errs }) => {
  await home(page);
  for (const [h, next] of [[7, 'Hole 8, par 3'], [8, 'Hole 9, par 5'], [9, 'That’s the whole job']]) {
    await nth(page, 0, 1).tap();
    const [x, y] = await spot(nth(page, 1, 1));
    const t = Date.now(); await page.touchscreen.tap(x, y); await sleep(Math.max(0, gap - (Date.now() - t))); await page.touchscreen.tap(x, y);
    await expect(head(page)).toHaveText(next); await sleep(200);
    await expect(pressed(page)).toHaveCount(0);
    await expect(page).toHaveURL(/:\d+\/$/);
    await sleep(450); void h;
  }
  await expect(facts(page)).toContainText('Mike 1 UP thru 9');
  errs.check();
});
test('P2: impatient taps on one spot, 0.5 to 0.9 s apart', async ({ page }) => {
  for (const gap of [500, 700, 900]) {
    await home(page);
    await nth(page, 0, 1).tap();
    const [x, y] = await spot(nth(page, 1, 1)); const seen = [];
    for (let i = 0; i < 7; i++) {
      await page.touchscreen.tap(x, y); await sleep(gap);
      seen.push(page.url().endsWith('/start') ? 'start page' : `${await head(page).innerText()} ${await pressed(page).count()}`);
    }
    say('P2', `${gap}: ${seen.join(' > ')}`);
    expect(page.url(), 'no round is started by it').not.toMatch(/match|score/);
  }
});
test('P3: a slip put right before the other one plays; second player first; the same number twice', async ({ page }) => {
  await home(page);
  await pad(page, 'Dave', 6).tap(); await pad(page, 'Dave', 4).tap(); await pad(page, 'Dave', 4).tap();
  await expect(head(page)).toHaveText('Hole 7, par 4'); await expect(pressed(page)).toHaveCount(1);
  await pad(page, 'Mike', 5).tap();
  await expect(card(page)).toContainText('Dave takes hole 7 and 2 skins.');
  await expect(facts(page)).toContainText('All square thru 7'); await expect(facts(page)).toContainText('Mike 3, Dave 4');
  await expect(card(page).locator('.s-lb')).toContainText(/T1.*Mike.*\+3.*T1.*Dave.*\+3/);
});
test('P4: quick taps that are meant all count, also on a slow phone', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  for (const slow of [1, 6]) {
    await home(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    for (const next of ['Hole 8, par 3', 'Hole 9, par 5', 'That’s the whole job']) {
      const a = await spot(nth(page, 0, 0)); const b = await spot(nth(page, 1, 2));
      await page.touchscreen.tap(...a); await sleep(80); await page.touchscreen.tap(...b);
      await expect(head(page)).toHaveText(next); await sleep(slow > 1 ? 900 : 450);
    }
    await expect(facts(page)).toContainText('Mike 4 UP thru 9'); await expect(facts(page)).toContainText('Mike 7, Dave 2');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
});
test('P5: a mouse: double click, and quick clicks that are meant', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const page = await ctx.newPage();
  await home(page);
  await nth(page, 0, 1).click(); await nth(page, 1, 1).dblclick();
  await expect(head(page)).toHaveText('Hole 8, par 3'); await sleep(200); await expect(pressed(page)).toHaveCount(0);
  await nth(page, 0, 1).click(); await nth(page, 1, 2).click(); await nth(page, 0, 3).click();
  await expect(head(page)).toHaveText('Hole 9, par 5'); await expect(pressed(page)).toHaveCount(1);
  await nth(page, 1, 1).dblclick(); await sleep(300);
  await expect(page).toHaveURL(/:\d+\/$/); await expect(card(page).getByRole('link', { name: 'Start our round' })).toBeVisible();
  await ctx.close();
});
test('P6: again: names stay, scores start over', async ({ page }) => {
  await home(page); await name(page, 0, 'Ann'); await play(page, [0, 0, 0], [1, 1, 1]);
  await expect(facts(page)).toContainText('Ann 4 UP thru 9');
  await card(page).getByRole('button', { name: 'Play the practice holes again' }).tap();
  await expect(head(page)).toHaveText('Hole 7, par 4'); await expect(facts(page)).toContainText('Ann 1 UP thru 6'); await expect(pressed(page)).toHaveCount(0);
  await expect(card(page).locator('.s-pl input').nth(0)).toHaveValue('Ann');
});
test('P7: name changed in the middle of a hole, spaces only, both the same', async ({ page }) => {
  await home(page); await pad(page, 'Mike', 4).tap(); await name(page, 0, 'José Núñez 🏌');
  await expect(pressed(page)).toHaveCount(1); await expect(facts(page)).toContainText('José Núñez');
  say('P7', `after the change: ${await card(page).locator('[role=status]').innerText()}`);
  await name(page, 0, '   '); await expect(facts(page)).toContainText('Mike');
  await name(page, 0, 'Sam'); await name(page, 1, 'Sam'); await nth(page, 1, 1).tap(); await expect(head(page)).toHaveText('Hole 8, par 3');
});
test('P8: nothing sent, nothing kept on the phone, a round already on the phone stays as it is', async ({ page }) => {
  await home(page);
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', players: ['zz A', 'zz B'], saved_at: Date.now() })));
  await page.reload(); await page.waitForLoadState('networkidle');
  const kept = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])); const before = await kept(); const sent = [];
  page.on('request', (r) => sent.push(`${r.method()} ${r.url()}`));
  await name(page, 0, 'Secret Name'); await play(page, [1, 1, 1], [0, 0, 0]);
  expect(sent).toEqual([]); expect(await kept()).toBe(before);
});

const NAMES = [['two', 'Zoë', "Pat O'Neil"], ['long', 'Bartholomew-Jo', 'Maximiliana Q'], ['second only', '', 'Bo'], ['spaces', '  Al  ', ' Bo ']];
for (const [what, a, b] of NAMES) test(`N1.${what.replace(' ', '')}: names come along to the start page`, async ({ page }) => {
  await home(page); if (a) await name(page, 0, a); if (b) await name(page, 1, b);
  await play(page, [0, 1, 0], [0, 0, 0]);
  await card(page).getByRole('link', { name: 'Start our round' }).tap();
  await expect(you(page)).toHaveValue(a.trim()); await expect(buddy(page)).toHaveValue(b.trim());
});
test('N2: every way to the start page from home takes them along, without playing', async ({ page }) => {
  await home(page);
  const ways = await page.locator('a[href^="/start"]').evaluateAll((all) => all.map((e, i) => [i, e.textContent.trim(), !!e.offsetParent]));
  for (const [i, text, shown] of ways) {
    if (!shown) continue;
    await home(page); await name(page, 0, `Al${i}`); await name(page, 1, `Bo${i}`);
    await page.locator('a[href^="/start"]').nth(i).tap();
    const got = [await you(page).inputValue(), await buddy(page).inputValue()]; say('N2', `${text}: ${got}`);
    expect(got, text).toEqual([`Al${i}`, `Bo${i}`]);
  }
  expect(ways.length).toBeGreaterThan(0);
});
test('N3: by way of another page first', async ({ page }) => {
  for (const door of [/^A round with my group/, /^An outing/]) {
    await home(page); await name(page, 0, 'Al'); await name(page, 1, 'Bo');
    await page.getByRole('link', { name: door }).tap(); await expect(page).not.toHaveURL(/:\d+\/$/);
    await page.locator('a[href^="/start"]:visible').first().tap(); await expect(you(page)).toBeVisible();
    say('N3', `${door}: ${await you(page).inputValue()}, ${await buddy(page).inputValue()}`);
  }
});
test('N4: back from the start page, other names typed, forward again; names changed there are kept', async ({ page }) => {
  await home(page); await name(page, 0, 'Al'); await name(page, 1, 'Bo'); await play(page, [0, 0, 0], [0, 0, 0]);
  await card(page).getByRole('link', { name: 'Start our round' }).tap(); await you(page).fill('Albert');
  await page.goBack(); await expect(head(page)).toHaveText('Hole 7, par 4'); await page.goForward();
  await expect(you(page)).toHaveValue('Albert'); await expect(buddy(page)).toHaveValue('Bo');
  await page.goBack(); await name(page, 1, 'Cy'); await page.goForward();
  await expect(you(page)).toHaveValue('Albert'); await expect(buddy(page)).toHaveValue('Cy');
});
test('N5: from the practice hole to a real round: names, tap to save, undo, and no ghosts in the next round', async ({ page, errs }) => {
  await home(page); await name(page, 0, 'Zoë'); await name(page, 1, 'Bo'); await play(page, [0, 0, 0], [0, 0, 0]);
  await card(page).getByRole('link', { name: 'Start our round' }).tap();
  await page.getByRole('button', { name: 'Start our round' }).tap();
  await page.getByRole('link', { name: 'Open the scorecard' }).tap();
  const hole = (h) => page.locator(`.sc-entry .sc-hole[data-hole="${h}"]`); await expect(hole(1)).toBeVisible({ timeout: 15000 });
  const token = page.url().match(/match\/([^/?]+)/)[1]; const ctx = () => must('GET', `/api/score/match/${token}/context`); trackEvent((await ctx()).event.id);
  const order = (await ctx()).teams.map((t) => t.team_name); say('N5', order); expect([...order].sort()).toEqual(['Bo', 'Zoë']);
  const got = async (h) => Object.fromEntries((await ctx()).teams.map((t) => [t.team_name, t.scores[h] ?? null]));
  const real = (i, v) => page.locator('.sc-entry .sc-pad').nth(i).locator(`button[data-score="${v}"]`);
  await real(order.indexOf('Zoë'), 4).tap(); await real(order.indexOf('Bo'), 5).tap(); await expect(hole(2)).toBeVisible();
  await expect.poll(() => got(1)).toEqual({ Zoë: 4, Bo: 5 });
  await page.getByRole('button', { name: 'Undo' }).first().tap(); await expect.poll(() => got(1)).toEqual({ Zoë: 4, Bo: null });
  await page.goto('/'); await expect(page.getByText('Welcome back, Zoë and Bo')).toBeVisible(); await expect(pressed(page)).toHaveCount(0);
  await expect(card(page).locator('.s-pl input').nth(0)).toHaveValue('');
  await page.locator('a[href^="/start"]:visible').first().tap(); await expect(you(page)).toHaveValue(''); errs.check();
});
test('N6: signal gone on the home page: practice, names and what the start page says', async ({ page, context }) => {
  await home(page); await context.setOffline(true);
  await name(page, 0, 'Al'); await name(page, 1, 'Bo'); await play(page, [0, 0, 0], [1, 1, 1]); await expect(facts(page)).toContainText('Al 4 UP thru 9');
  await card(page).getByRole('link', { name: 'Start our round' }).tap(); await sleep(2500);
  say('N6', `${page.url()} ${(await page.locator('body').innerText()).slice(0, 250)}`);
  await context.setOffline(false);
  if (await you(page).isVisible().catch(() => false)) { await expect(you(page)).toHaveValue('Al'); await expect(buddy(page)).toHaveValue('Bo'); }
});
test('N7: "start a new free round" from a finished card keeps that group, not old practice names', async ({ page }) => {
  await home(page);
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', leaderboard_url: '/o/g-x/e/y', players: ['Ann', 'Bea', 'Cal'], saved_at: Date.now() })));
  await page.goto('/start?again=1'); say('N7', await page.locator('.s-names input').evaluateAll((a) => a.map((e) => e.value)));
  await expect(you(page)).toHaveValue('Ann');
});
for (const [w, h] of [[320, 568], [360, 740], [412, 839], [740, 360]]) test(`W1.${w}: ${w} by ${h}: all fits, big enough, the name readable`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h }); await home(page); await name(page, 0, 'Bartholomew-Jo');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const all = await card(page).locator('.s-pl button, .s-pl input').evaluateAll((a) => a.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.width), Math.round(r.height)]; }));
  const box = await card(page).boundingBox();
  for (const [l, r, bw, bh] of all) { expect(l).toBeGreaterThanOrEqual(Math.floor(box.x)); expect(r).toBeLessThanOrEqual(Math.ceil(box.x + box.width)); expect(bh).toBeGreaterThanOrEqual(44); if (w > 320) expect(bw).toBeGreaterThanOrEqual(44); }
  const inp = await card(page).locator('.s-pl input').nth(0).evaluate((e) => [e.clientWidth, e.scrollWidth]);
  const need = await card(page).locator('.s-pl input').nth(1).evaluate((e) => { const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(e).font; return [Math.round(c.measureText('Dave').width), e.clientWidth - 8]; });
  say('W1', `${w}: the name Dave needs ${need[0]}, has ${need[1]}`);
  const last = await nth(page, 1, 3).boundingBox(); const bar = await page.locator('.s-bar').boundingBox().catch(() => null);
  say('W1', `${w}: name box ${inp[0]} wide, name needs ${inp[1]}; Dave's numbers end at ${Math.round(last.y + last.height)}, bar at ${bar ? Math.round(bar.y) : '-'}`);
});
test('W2: big letters on the phone (text at 200%)', async ({ page }) => {
  await home(page); await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
test('K1: keyboard and screen reader words: the focus stays, each tap is read out', async ({ page }) => {
  await home(page); await nth(page, 0, 1).focus(); await page.keyboard.press('Enter');
  await expect(card(page).locator('[role=status]')).toHaveText('Mike, hole 7: 4. Now Dave.');
  await nth(page, 1, 1).focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(head(page)).toHaveText('Hole 8, par 3'); await expect(nth(page, 1, 1)).toBeFocused(); await expect(pressed(page)).toHaveCount(1);
});
