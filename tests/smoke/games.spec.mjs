// FL-98: the golf group, trip and game pages.
import { test, expect } from '@playwright/test';
import { checkServer, watchErrors, unreadable } from './helpers.mjs';

test.beforeAll(checkServer);
const PAGES = ['/golf-groups', '/golf-trips', '/skins', '/match-play', '/nassau'];
const next = (page) => page.getByRole('button', { name: 'Play the next hole' });
const LAST = {
  '/skins': 'Hole 6 is tied, so hole 7 is worth 2.',
  '/match-play': 'Mike wins 6. 1 UP thru 6.',
  '/nassau': 'Dave wins 9 and takes the front, 2 UP. The press ends square.',
};

for (const path of Object.keys(LAST)) {
  test(`G1 ${path}: six holes, one tap each, and back to the start`, async ({ page }) => {
    const errs = watchErrors(page);
    await page.goto(path);
    const holes = page.locator('.s-holes li');
    await expect(holes).toHaveCount(6);
    await expect(holes.nth(1).locator('b')).toHaveCount(0); // not played yet
    const first = await page.getByRole('status').innerText();
    for (let i = 1; i < 6; i++) {
      await next(page).click();
      await expect(holes.nth(i)).toHaveAttribute('aria-current', 'step');
      await expect(holes.nth(i).locator('b')).toHaveCount(1);
    }
    await expect(page.getByRole('status')).toHaveText(LAST[path]);
    await page.getByRole('button', { name: 'Start over' }).click();
    await expect(page.getByRole('status')).toHaveText(first);
    errs.check();
  });
}

test('G2 tabs move between the games, each its own page and title, each from its first hole', async ({ page }) => {
  await page.goto('/skins');
  await next(page).click();
  const tab = page.getByRole('navigation', { name: 'Games' }).getByRole('link', { name: 'Match play' });
  await tab.click();
  await expect(page).toHaveURL(/match-play$/);
  await expect(page).toHaveTitle(/^Match play scorecard/);
  await expect(page.getByRole('status')).toHaveText('Mike wins 1 and goes 1 up.');
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Skins, scored as you play');
});

test('G3 the trip board: each day, and a total that is the days added up', async ({ page }) => {
  await page.goto('/golf-trips');
  const read = async (day) => {
    await page.getByLabel(day, { exact: true }).check();
    const rows = await page.locator('.s-lb li').evaluateAll((l) => l.map((x) => [x.querySelector('b').textContent, x.querySelector('.s-topar').textContent]));
    const n = rows.map((r) => (r[1] === 'E' ? 0 : Number(r[1].replace('\u2212', '-'))));
    expect([...n].sort((a, b) => a - b), `${day} in order`).toEqual(n);
    return Object.fromEntries(rows.map((r, i) => [r[0], n[i]]));
  };
  const one = await read('Day 1');
  const two = await read('Day 2');
  const total = await read('Total');
  for (const name of Object.keys(total)) expect(one[name] + two[name], name).toBe(total[name]);
});

test('G4 the plan lines: tap one for what is in it, and the button books that plan', async ({ page }) => {
  await page.goto('/golf-groups');
  const line = page.locator('.s-lines details').nth(2);
  await expect(line).toContainText('$79');
  await expect(line.locator('a')).toBeHidden();
  await line.locator('summary').click();
  await line.getByRole('link', { name: 'Get Crew' }).click();
  await expect(page.locator('.s-sum b')).toHaveText('Crew, $79');
});

for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`G5 at ${w} wide: nothing cut off, too small or too faint`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      for (const s of await page.locator('.s-qa summary').all()) await s.click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
      expect(await unreadable(page), path).toEqual([]);
      const small = await page.evaluate(() => [...document.querySelectorAll('main button, main .s-b, main .s-chip, main summary')]
        .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 90)));
      expect(small, path).toEqual([]);
    }
  });
}

test('G6 no money, no town, and every link goes somewhere', async ({ page, request }) => {
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.locator('main')).not.toContainText(/peoria|wager|cash/i);
    const hrefs = await page.locator('main a[href^="/"]').evaluateAll((l) => [...new Set(l.map((a) => a.getAttribute('href')))]);
    for (const href of hrefs) {
      await page.goto(href);
      await expect(page.locator('h1').first(), href).toBeVisible();
      await expect(page.getByText(/couldn.t find that page|Page not found/i), href).toHaveCount(0);
    }
    const html = await (await request.get(path)).text();
    expect(html).toContain(`<link rel="canonical" href="https://fairwayslive.com${path}"`);
  }
});

test('G7 a link at the bottom of a page opens the next one at its top', async ({ page }) => {
  await page.goto('/golf-groups');
  await page.getByRole('link', { name: /^Going on a golf trip/ }).click();
  await expect(page).toHaveURL(/golf-trips$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('G8 the sample card never touches the words above it, and sits beside them on a computer', async ({ page }) => {
  for (const [w, h] of [[412, 839], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const path of ['/skins', '/match-play', '/nassau', '/golf-groups', '/golf-trips']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      const [words, card] = await page.evaluate(() => {
        const split = document.querySelector('.s-split');
        return [split.children[0].getBoundingClientRect(), split.children[1].getBoundingClientRect()].map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }));
      });
      if (w > 1000) expect(card.left - words.right, path).toBeGreaterThan(20);
      else expect(card.top - words.bottom, path).toBeGreaterThan(12);
    }
  }
});
