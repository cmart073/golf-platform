// FL-92: a public page only offers what the plan behind its button includes.
// Reads each page and follows its buttons like a visitor does, then looks at
// what the start form really has.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, siteHeader } from './helpers.mjs';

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
  test(`${path}: a free button only over games Free has`, async ({ page }) => {
    const free = await freeGames(page);
    expect(free).toContain('match play');
    await page.goto(path);
    const cards = page.locator('.buddy-game');
    await expect(cards.first()).toBeVisible();
    const main = page.locator('.buddy-cta .btn-primary');
    const labels = await main.allInnerTexts();
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      if (!/free/i.test(label)) continue;
      for (let i = 0; i < await cards.count(); i++) {
        if (await cards.nth(i).getByText(PAID_TAG).count()) continue;
        const game = (await cards.nth(i).locator('h2').innerText()).trim().toLowerCase();
        expect(free, `"${label}" sits over ${game}`).toContain(game);
      }
    }
    // Every button opens the plan it names, already picked.
    const buttons = page.locator('.buddy-cta a');
    const all = [];
    for (let i = 0; i < await buttons.count(); i++) all.push([await buttons.nth(i).innerText(), await buttons.nth(i).getAttribute('href')]);
    for (const [label, href] of all) {
      await page.goto('about:blank'); await page.goto(href);
      const plan = /trip/i.test(label) ? 'trip' : /foursome/i.test(label) ? 'foursome' : 'free';
      if (plan === 'free') await expect(page.getByRole('heading', { name: 'Who’s playing?' }), label).toBeVisible();
      else await expect(page.locator(`input[name="plan"][value="${plan}"]`), label).toBeChecked();
    }
  });
}

test('/nassau: says which plan has it, at the price on the plan card', async ({ page }) => {
  await page.goto('/#groups');
  const card = page.locator('.lp-group-grid .lp-price', { has: page.getByRole('heading', { name: 'Foursome', exact: true }) });
  const price = (await card.locator('.lp-price-amt').innerText()).match(/\$\d+/)[0];
  await page.goto('/nassau');
  await expect(page.locator('.buddy-cta .btn-primary').first()).toHaveText(`Get Foursome, ${price} a season`);
  await expect(page.locator('.buddy-page')).toContainText('Free rounds have match play, stroke play and skins');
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

test('home: Course Season shows the same two prices on its card and in the form', async ({ page }) => {
  await page.goto('/?plan=season#book');
  const card = page.locator('.lp-price', { has: page.getByRole('heading', { name: 'Course Season' }) });
  const option = page.locator('.lp-plan-opt', { has: page.locator('input[value="season"]') });
  const big = (await card.locator('.lp-price-amt').innerText()).match(/\$[\d,]+/)[0];
  await expect(option.locator('.lp-plan-opt-price'), 'the same large price').toHaveText(big);
  const open = Date.now() < Date.parse('2027-03-02T06:00:00Z'); // founding rate still on
  for (const where of [card, option]) {
    await expect(where).toContainText('$1,500');
    if (open) await expect(where).toContainText('$995'); else await expect(where).not.toContainText('$995');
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
  await page.goto('/?plan=foursome#book');
  const form = page.locator('form.lp-book-form');
  const required = form.locator('input[required]');
  for (let i = 0; i < await required.count(); i++) {
    const type = (await required.nth(i).getAttribute('type')) || 'text';
    await required.nth(i).fill(type === 'email' ? `zz-smoke-offer-${RUN}@example.com` : `zz-smoke offer ${RUN}`);
  }
  await form.getByRole('button', { name: 'Get started' }).click();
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
