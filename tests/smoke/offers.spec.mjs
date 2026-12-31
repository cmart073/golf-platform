// FL-92: a public page only offers what the plan behind its button includes.
// Reads each page and follows its buttons like a visitor does, then looks at
// what the start form really has.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, siteHeader, bookPlan } from './helpers.mjs';

test.beforeAll(checkServer);

const GAME_PAGES = ['/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips'];
const PAID_TAG = 'Foursome and up';

// The games the Free form lets you start.
async function freeGames(page) {
  await page.goto('/start');
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Start our round' }) });
  await expect(form).toBeVisible();
  const games = await form.getByRole('group', { name: 'Game' }).locator('label').allInnerTexts();
  if (await form.getByLabel(/^Play skins too/).count()) games.push('Skins');
  return games.map((g) => g.trim().toLowerCase());
}

for (const path of GAME_PAGES) {
  test(`${path}: every button opens the plan it names`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    const all = await page.locator('main a.s-b, .s-bar a').evaluateAll((l) => [...new Map(l.map((a) => [a.textContent, a.getAttribute('href')]))]);
    expect(all.length).toBeGreaterThan(0);
    for (const [label, href] of all) {
      await page.goto('about:blank'); await page.goto(href);
      const plan = /trip/i.test(label) ? 'Trip pass' : (label.match(/Foursome|Crew|League/) || [])[0];
      if (!plan) await expect(page.getByRole('heading', { name: 'Who’s playing?' }), label).toBeVisible();
      else await expect(page.locator('.s-sum b'), label).toContainText(`${plan}, $`);
    }
  });
}

test('/golf-groups: only games Free has say Free', async ({ page }) => {
  const free = await freeGames(page);
  await page.goto('/golf-groups');
  const card = page.locator('.s-game');
  const games = (await page.getByRole('group', { name: 'Pick your game' }).locator('label').allInnerTexts()).map((g) => g.trim());
  expect(games).toEqual(['Match play', 'Skins', 'Nassau', 'Wolf']);
  for (const game of games) {
    const isFree = free.includes(game.toLowerCase());
    await page.getByLabel(game, { exact: true }).check();
    await expect(card.locator('.s-hd b'), game).toHaveText(isFree ? 'Free' : PAID_TAG);
    if (!isFree) await expect(card).toContainText('Free rounds have match play, stroke play and skins');
  }
});

test('/nassau: says which plan has it, at the price on the plan card', async ({ page }) => {
  await page.goto('/#groups');
  const card = page.locator('.lp-group-grid .lp-price', { has: page.getByRole('heading', { name: 'Foursome', exact: true }) });
  const price = (await card.locator('.lp-price-amt').innerText()).match(/\$\d+/)[0];
  await page.goto('/nassau');
  await expect(page.locator('main a.s-b').first()).toHaveText(`Get Foursome, ${price} a season`);
  await expect(page.locator('main')).toContainText('Free rounds have match play, stroke play and skins');
});

test('home: Nassau, wolf and your own points are never offered as free', async ({ page }) => {
  await page.goto('/');
  const groups = page.locator('#groups');
  await expect(groups.locator('.lp-group-point', { hasText: 'Nassau' })).toContainText('Free rounds have match play, stroke play and skins');
  await expect(groups.locator('.lp-group-point', { hasText: '5, 3, 2, 1' })).toContainText('League');
  // Above the plans, only games Free has are named.
  await expect(page.locator('.s-sec').first()).toBeVisible();
  for (const text of await page.locator('.s-sec').allInnerTexts()) expect(text).not.toMatch(/nassau|wolf|bingo/i);
});

test('home: an outing is built by Chris everywhere on the page', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#pricing')).toContainText('I build the event and load your teams');
  await expect(page.getByRole('link', { name: /^An outing/ })).toContainText('I set it up for you');
  await expect(page.locator('main')).not.toContainText(/ten minutes|bulk-import|Most outings/i);
});

test('Course Season shows the same two prices on its card and on the booking page', async ({ page }) => {
  await page.goto('/#pricing');
  const card = page.locator('.lp-price', { has: page.getByRole('heading', { name: 'Course Season' }) });
  const big = (await card.locator('.lp-price-amt').innerText()).match(/\$[\d,]+/)[0];
  const onCard = await card.innerText();
  await card.getByRole('link').click();
  await expect(page).toHaveURL(/\/book\?plan=season$/);
  const sum = page.locator('.s-sum');
  await expect(sum.locator('b'), 'the same large price').toHaveText(`Course Season, ${big}`);
  const open = Date.now() < Date.parse('2027-03-02T06:00:00Z'); // founding rate still on
  for (const text of [onCard, await sum.innerText()]) {
    expect(text).toContain('$1,500');
    if (open) expect(text).toContain('$995'); else expect(text).not.toContain('$995');
  }
});

async function start(page, names) {
  await page.getByLabel('You', { exact: true }).fill(names[0]);
  await page.getByLabel('Your buddy', { exact: true }).fill(names[1]);
  await page.getByRole('button', { name: 'Start our round' }).click();
  await expect(page.getByRole('heading', { name: 'You’re on the tee' })).toBeVisible({ timeout: 15000 });
  return page.locator('main').innerText(); // the ready screen itself
}

test('a group that just booked Foursome is never told to upgrade', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await bookPlan(page, 'foursome', 'offer');
  await expect(page.getByRole('heading', { name: 'You’re in. Play today if you want.' })).toBeVisible({ timeout: 15000 });
  const text = await start(page, ['zzMike', 'zzDave']);
  expect(text).not.toMatch(/upgrade|new free round/i);
  expect(text).toMatch(/Rematch/);
});

test('a Free group still hears how to keep its round', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/start');
  expect(await start(page, ['zzTom', 'zzJoe'])).toMatch(/72 hours after the last score\. Foursome keeps every round/);
});
