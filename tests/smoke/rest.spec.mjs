// FL-99: courses, pricing, the sample board, the legal pages and not found.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, watchErrors, siteHeader, unreadable } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);

const LOST = '/zz-no-such-page';
const PAGES = ['/courses', '/pricing', '/sample', '/privacy', '/terms', LOST];
const yours = (page) => page.locator('.s-yours');

test('E1 pricing: two taps to a plan, and its button books that plan', async ({ page }) => {
  await page.goto('/pricing');
  await expect(yours(page).locator('h2')).toHaveText('Free');
  await page.getByLabel('Every round this year').check();
  await expect(yours(page)).toContainText('Foursome');
  await page.getByLabel('5 to 16').check();
  await expect(yours(page)).toContainText('Crew');
  await expect(page.getByLabel('Every round this year')).toHaveCount(0);
  await page.getByLabel('17 or more').check();
  await expect(yours(page)).toContainText('League');
  await page.getByLabel('A golf trip').check();
  await expect(yours(page)).toContainText('Trip pass');
  await page.getByLabel('A one-day event').check();
  await expect(yours(page).locator('.s-price')).toHaveText('$299');
  await page.getByLabel('Come and help us').check();
  await expect(yours(page).locator('.s-price')).toHaveText('$499');
  await page.locator('.s-bar').getByRole('link', { name: 'Ask for our date' }).click();
  await expect(page.locator('.s-sum b')).toHaveText('Outing + On-site, $499');
});

test('E2 pricing: all eight plans in the open list, each with its button', async ({ page }) => {
  await page.goto('/pricing');
  const lines = page.locator('.s-lines details');
  await expect(lines).toHaveCount(8);
  const hrefs = [];
  for (const line of await lines.all()) {
    await line.locator('summary').click();
    await expect(line.getByRole('link')).toBeVisible();
    hrefs.push(await line.getByRole('link').getAttribute('href'));
  }
  expect(hrefs).toEqual(['/start', '/book?plan=foursome', '/book?plan=crew', '/book?plan=league', '/book?plan=trip', '/book?plan=outing', '/book?plan=outing_onsite', '/book?plan=season']);
});

test('E3 the sample board moves with every score, the same on the phone and the TV', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/sample');
  const read = () => page.locator('.s-lb li').evaluateAll((l) => l.map((x) => x.textContent));
  const first = await read();
  expect(first).toHaveLength(5);
  await page.getByRole('button', { name: 'Post the next score' }).click();
  await expect(page.getByRole('status')).toContainText('Team Cypress makes a birdie');
  const second = await read();
  expect(second).not.toEqual(first);
  await page.getByRole('button', { name: 'See it on the TV' }).click();
  await expect(page.locator('.s-tv')).toBeVisible();
  expect(await read()).toEqual(second);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What the clubhouse sees');
  while (await page.getByRole('button', { name: 'Post the next score' }).count()) await page.getByRole('button', { name: 'Post the next score' }).click();
  await page.getByRole('button', { name: 'Start over' }).click();
  expect(await read()).toEqual(first);
  errs.check();
});

test('E4 the event tried on the outings page is the one on the sample board', async ({ page }) => {
  await page.goto('/outings');
  await page.getByLabel('What’s your outing called?').fill('zz <b>Cup</b>');
  await page.locator('main').getByRole('link', { name: 'Open a sample board' }).click();
  await expect(page.locator('main')).toContainText('zz <b>Cup</b>');
  await page.getByRole('button', { name: 'See it on the TV' }).click();
  await expect(page.locator('.s-tvname')).toHaveText('zz <b>Cup</b>');
});

for (const [path, count, words] of [['/privacy', 11, 'the player names (up to four)'], ['/terms', 20, 'Illinois law governs these terms.']]) {
  test(`E5 ${path}: the list jumps to each section, and the text is all there`, async ({ page }) => {
    await page.goto(path);
    const links = page.getByRole('navigation', { name: 'Sections' }).getByRole('link');
    const heads = page.locator('.s-text h2');
    expect(await links.count()).toBe(await heads.count());
    expect(await heads.count()).toBe(count);
    expect(await links.allInnerTexts()).toEqual(await heads.allInnerTexts());
    await links.last().click();
    await expect(heads.last()).toBeInViewport();
    await expect(page.locator('main')).toContainText(words);
  });
}

test('E6 not found: a wrong code says so and stays, and a round is one tap away', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto(LOST);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('That one’s out of bounds');
  const box = page.getByLabel('Have a group code?');
  const go = page.getByRole('button', { name: 'Go to our round' });
  await go.click();
  await expect(page.locator('#code-err')).toContainText('Type your group code');
  await box.fill(`zz-wrong-${RUN}`);
  await go.click();
  await expect(page.locator('#code-err')).toBeVisible();
  await expect(box).toHaveValue(`zz-wrong-${RUN}`);
  await page.locator('main').getByRole('link', { name: 'Start a free round' }).click();
  await expect(page.getByRole('heading', { name: 'Who’s playing?' })).toBeVisible();
});

test('E7 a real group code or a pasted link works from the not found page and from log in', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/start');
  await page.getByLabel('You', { exact: true }).fill('zz Mike');
  await page.getByLabel('Your buddy', { exact: true }).fill('zz Dave');
  await page.getByRole('button', { name: 'Start our round' }).click();
  const code = await page.locator('.s-code').innerText();
  const card = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  for (const [path, label, button] of [[LOST, 'Have a group code?', 'Go to our round'], ['/login', /group code/i, 'Go to my round']]) {
    for (const typed of [code, `https://fairwayslive.com/match/${card.split('/match/')[1]}`]) {
      await page.goto(path);
      await page.getByLabel(label).fill(typed);
      await page.getByRole('button', { name: button }).click();
      await expect(page).toHaveURL(new RegExp(`${card.split('/match/')[1]}$`));
    }
  }
});

test('E11 the buttons work too where the server itself says there is nothing', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  const { data } = await call('POST', '/api/public/start-round', { headers: { 'CF-Connecting-IP': testIp() }, body: { player1: 'zz Al', player2: 'zz Bo', holes: 9 } });
  expect(data.scorer_url).toBeTruthy();
  const nowhere = '/manage/zz-nope';
  for (const [name, there] of [['Start a free round', 'Who\u2019s playing?'], ['Go to the home page', 'Tap a score. Everyone sees it.']]) {
    await page.goto(nowhere);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('That one\u2019s out of bounds');
    await page.locator('main').getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(there);
  }
  await page.goto(nowhere);
  await page.getByLabel('Have a group code?').fill(data.scorer_url);
  await page.getByRole('button', { name: 'Go to our round' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  // Back to the bad address: still not found.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('That one\u2019s out of bounds');
});

for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`E8 at ${w} wide: nothing cut off, too small or too faint`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const path of ['/', '/start', '/outings', '/book', ...PAGES]) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
      expect(await unreadable(page), path).toEqual([]);
      const small = await page.evaluate(() => [...document.querySelectorAll('.s-top a, .s-top button, main button, main .s-b, main .s-chip, main summary, main nav a')]
        .filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().right > innerWidth + 0.5)).map((e) => e.outerHTML.slice(0, 90)));
      expect(small, path).toEqual([]);
    }
  });
}

test('E9 the top bar still fits just above phone width', async ({ page }) => {
  for (const w of [900, 960, 1024]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto('/');
    await expect(page.locator('h1')).toBeVisible();
    const out = await page.evaluate(() => [...document.querySelectorAll('.s-top a, .s-top button')].filter((e) => e.offsetParent)
      .map((e) => [e.textContent || 'logo', e.getBoundingClientRect()]).filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5 || r.height > 60).map(([t]) => t));
    expect(out, `${w}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${w}`).toBeLessThanOrEqual(0);
  }
});

test('E10 titles, canonical addresses and live links on every page', async ({ page, request }) => {
  for (const [path, title] of [['/courses', 'Live scoring for golf courses'], ['/pricing', 'Pricing'], ['/sample', 'Sample leaderboard']]) {
    const html = await (await request.get(path)).text();
    expect(html).toContain(`<title>${title}`);
    expect(html).toContain(`<link rel="canonical" href="https://fairwayslive.com${path}"`);
  }
  const seen = new Set();
  for (const path of ['/', '/courses', '/pricing', '/sample', '/outings', LOST]) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    for (const href of await page.locator('a[href^="/"]').evaluateAll((l) => l.map((a) => a.getAttribute('href')))) seen.add(href);
  }
  expect(seen.size).toBeGreaterThan(20);
  for (const href of seen) {
    if (href.startsWith('/admin') || href.startsWith('/manage')) continue;
    await page.goto(href);
    await expect(page.locator('h1').first(), href).toBeVisible();
    await expect(page.getByText(/can.t find that page/i), href).toHaveCount(0);
  }
});
