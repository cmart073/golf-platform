// Test Guy's own cases for courses, pricing, sample, legal and not found (FAIR-99).
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { checkServer, watchErrors, cleanup } from './helpers.mjs';
import { visitor, startTwo, spill, clipped, tinyText } from './tg-lib.mjs';
import { GROUP_PLANS } from '../../functions/_season.js';
import { nonprofitPrice, EXTRA_ONSITE_DAY } from '../../functions/_pricing.js';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);
const usd = (n) => `$${n.toLocaleString('en-US')}`;
const ALL = ['/', '/start', '/outings', '/book', '/book?plan=season', '/golf-groups', '/golf-trips', '/skins', '/match-play', '/nassau', '/courses', '/pricing', '/sample', '/privacy', '/terms', '/zz-nope'];

for (const [when, open] of [['2026-12-31T12:00:00-06:00', true], ['2027-03-01T23:50:00-06:00', true], ['2027-03-02T00:10:00-06:00', false], ['2027-06-10T12:00:00-05:00', false]]) test(`E1 prices on every page as of ${when}`, async ({ page }) => {
  test.setTimeout(120000);
  await page.clock.setFixedTime(new Date(when));
  const P = GROUP_PLANS;
  const ok = new Set([0, P.foursome.price, P.crew.price, P.league.price, P.trip.price, P.outing.price, P.outing_onsite.price, 1500, nonprofitPrice('outing'), nonprofitPrice('outing_onsite'), nonprofitPrice('course_season'), EXTRA_ONSITE_DAY, 7, ...(open ? [995] : [])].map(usd));
  const seen = {};
  for (const p of ALL.filter((x) => !/privacy|terms/.test(x))) {
    await page.goto(p); await expect(page.locator('h1').first()).toBeVisible();
    for (const d of await page.locator('main details').all()) await d.evaluate((e) => { e.removeAttribute('name'); e.open = true; });
    const text = await page.locator('body').innerText();
    seen[p] = [...new Set(text.match(/\$[\d,]*\d/g) || [])];
    expect.soft(seen[p].filter((x) => !ok.has(x)), p).toEqual([]);
    if (!open) expect.soft(text, p).not.toMatch(/book by March 1|founding/i);
  }
  console.log('TG E1', when.slice(0, 10), JSON.stringify(seen));
  for (const p of ['/', '/courses', '/pricing', '/book?plan=season']) expect.soft(seen[p], p).toContain(open ? '$995' : '$1,500');
  // Each plan's line, its page and its booking say the same number.
  await page.goto('/pricing');
  for (const [i, id] of ['free', 'foursome', 'crew', 'league', 'trip', 'outing', 'outing_onsite', 'season'].entries()) {
    const price = (await page.locator('.s-lines details').nth(i).locator('summary').innerText()).match(/\$[\d,]*\d/)[0];
    const want = id === 'free' ? 0 : id === 'season' ? (open ? 995 : 1500) : P[id].price;
    expect.soft(price, id).toBe(usd(want));
  }
});

test('E2 every answer on the pricing page leads to the plan that fits', async ({ page }) => {
  await page.goto('/pricing');
  const at = async () => [await page.locator('.s-yours h2').innerText(), await page.locator('.s-bar a').first().getAttribute('href')];
  const pick = (n) => page.getByLabel(n, { exact: true }).check();
  await pick('Every round this year'); expect(await at()).toEqual(['Foursome', '/book?plan=foursome']);
  await pick('5 to 16'); await pick('2 to 4'); expect((await at())[0]).toBe('Foursome');
  await pick('A one-day event'); await pick('Come and help us'); await pick('A season at a course'); expect(await at()).toEqual(['Course Season', '/book?plan=season']);
  await pick('A one-day event'); expect(await at()).toEqual(['Outing + On-site', '/book?plan=outing_onsite']);
  await pick('Our regular game'); await pick('17 or more'); expect(await at()).toEqual(['League', '/book?plan=league']);
});

test('E3 the sample board, every score: order, places and words worked out again', async ({ page }) => {
  await page.goto('/sample');
  const read = () => page.locator('.s-lb li').evaluateAll((l) => l.map((x) => [x.querySelector('.s-num').textContent, x.querySelector('b').textContent, x.querySelector('small').textContent, x.querySelector('.s-topar').textContent]));
  const n = (s) => (s === 'E' ? 0 : Number(s.replace('−', '-')));
  let before = await read();
  for (let step = 0; step < 8; step++) {
    await page.getByRole('button', { name: 'Post the next score' }).click();
    const rows = await read(); const said = await page.getByRole('status').innerText();
    rows.forEach((r, i) => { const s = n(r[3]); const pos = rows.findIndex((x) => n(x[3]) === s) + 1; const tie = rows.filter((x) => n(x[3]) === s).length > 1; expect.soft(r[0], `${step} ${r[1]}`).toBe(tie ? `T${pos}` : String(pos)); if (i) expect.soft(s).toBeGreaterThanOrEqual(n(rows[i - 1][3])); });
    const moved = rows.filter((r) => { const b = before.find((x) => x[1] === r[1]); return b[2] !== r[2]; });
    expect.soft(moved).toHaveLength(1); const m = moved[0]; const by = n(m[3]) - n(before.find((x) => x[1] === m[1])[3]);
    expect.soft(said).toContain(`${m[1]} makes ${{ '-2': 'an eagle', '-1': 'a birdie', 0: 'par', 1: 'a bogey' }[by]}: ${m[3]} through ${m[2].replace('thru ', '')}`);
    console.log('TG E3', said); before = rows;
  }
});

for (const path of ['/Manage', '/owner', '/manage/zz-nope']) test(`E4 the out of bounds page at ${path}: its buttons work`, async ({ page }) => {
  await visitor(page);
  const c = await startTwo(page);
  const code = await page.locator('.s-code').innerText();
  const res = await page.goto(path);
  if (!(await page.getByRole('heading', { name: /out of bounds/ }).count())) { console.log(`TG E4 ${path}: ${res.status()} not the lost page`); return; }
  for (const [name, there] of [['Start a free round', /Who’s playing/], ['Go to the home page', /Tap a score/]]) {
    await page.goto(path);
    await page.locator('main').getByRole('link', { name }).click(); await page.waitForTimeout(600);
    console.log(`TG E4 ${path} "${name}" ->`, new URL(page.url()).pathname, '|', await page.locator('h1').innerText());
    await expect.soft(page.getByRole('heading', { level: 1 }), name).toHaveText(there);
  }
  await page.goto(path);
  await page.getByLabel('Have a group code?').fill(code); await page.getByRole('button', { name: 'Go to our round' }).click(); await page.waitForTimeout(1200);
  await expect.soft(page.getByRole('button', { name: 'Save Hole 1' }), 'the group code opens the card').toBeVisible();
  expect(c.event.id).toBeTruthy();
});

test('E5 a group code typed on a phone that ran a trip: the round is remembered as itself', async ({ page }) => {
  await visitor(page);
  await startTwo(page); const code = await page.locator('.s-code').innerText();
  await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ plan: 'trip', held_until: '2026-12-01T00:00:00Z', players: ['a', 'b'], teams: [{ name: 'Team 1' }, { name: 'Team 2' }, { name: 'Team 3' }], scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', saved_at: Date.now() - 20 * 86400000 })));
  await page.goto('/login'); await page.getByLabel(/group code/i).fill(code); await page.getByRole('button', { name: 'Go to my round' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  await page.goto('/start');
  console.log('TG E5:', await page.getByText('Already playing?').innerText());
  await expect(page.getByText('Already playing?')).not.toContainText('3 teams');
});

test('E6 old section links land on their pages, the referral is kept, Back leaves', async ({ page }) => {
  await page.goto('/privacy');
  for (const [hash, to] of [['groups', '/golf-groups'], ['pricing', '/pricing'], ['trips', '/golf-trips'], ['faq', '/golf-groups'], ['how', '/sample']]) {
    await page.goto(`/?ref=weaverridge&via=lb&utm_source=ig#${hash}`);
    await expect.poll(() => new URL(page.url()).pathname).toBe(to);
    console.log('TG E6', hash, '->', page.url().replace(/^.*8788/, ''));
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('fl-ref')).ref)).toBe('weaverridge');
    await page.goBack(); await expect(page).toHaveURL(/\/privacy$/);
  }
});

test('E7 every link on every page, once, and every address in the sitemap', async ({ page, request }) => {
  test.setTimeout(180000);
  const seen = new Map();
  for (const p of ALL) { await page.goto('about:blank'); await page.goto(p); await expect(page.locator('h1').first()).toBeVisible(); for (const d of await page.locator('main details').all()) await d.evaluate((e) => { e.open = true; }); for (const h of await page.locator('a[href]').evaluateAll((l) => l.map((a) => a.getAttribute('href')))) if (!seen.has(h)) seen.set(h, p); }
  for (const [href, from] of seen) {
    if (/^mailto:/.test(href)) { expect.soft(href, from).toContain('chris@fairwayslive.com'); continue; }
    if (/^https?:/.test(href)) { console.log('TG E7 outside link', href, 'on', from); continue; }
    if (href.startsWith('#')) { await page.goto(from); expect.soft(await page.locator(`[id="${href.slice(1)}"]`).count(), `${from}${href}`).toBe(1); continue; }
    if (/^\/manage/.test(href)) continue;
    await page.goto('about:blank'); await page.goto(href);
    await expect.soft(page.locator('h1').first(), `${href} on ${from}`).toBeVisible();
    await expect.soft(page.getByText(/out of bounds|can.t find that page/i), `${href} on ${from}`).toHaveCount(0);
  }
  for (const [, url] of readFileSync('public/sitemap.xml', 'utf8').matchAll(/<loc>https:\/\/fairwayslive\.com([^<]*)<\/loc>/g)) {
    const r = await request.get(url || '/'); const html = await r.text(); expect.soft(r.status(), url).toBe(200);
    if (!/privacy|terms|^\/$/.test(url)) expect.soft(html, url).toContain(`href="https://fairwayslive.com${url}"`);
  }
});

for (const w of [360, 412]) test(`E8 at ${w} wide, everything open: nothing spills, nothing cut, nothing under the bar`, async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  for (const p of ALL) {
    await page.goto('about:blank'); await page.goto(p); await expect(page.locator('h1').first()).toBeVisible();
    for (const d of await page.locator('main details').all()) await d.evaluate((e) => { e.removeAttribute('name'); e.open = true; });
    expect.soft(await spill(page), p).toEqual([]); expect.soft(await clipped(page), p).toEqual([]); expect.soft(await tinyText(page), p).toEqual([]);
    const over = await page.evaluate(async () => { window.scrollTo(0, 1e6); await new Promise((f) => setTimeout(f, 200)); const b = document.querySelector('.s-bar')?.getBoundingClientRect(); return b ? document.querySelector('.s-foot').getBoundingClientRect().bottom - b.top : 0; });
    expect.soft(over, `${p} footer under the bar`).toBeLessThanOrEqual(1);
  }
  await page.goto('/outings'); await page.getByLabel('What’s your outing called?').fill('W'.repeat(80));
  await page.locator('main').getByRole('link', { name: 'Open a sample board' }).click();
  expect.soft(await spill(page), 'sample, long name').toEqual([]);
  await page.getByRole('button', { name: 'See it on the TV' }).click(); expect.soft(await spill(page), 'TV, long name').toEqual([]);
});

test('E9 an outing seen, tried on the sample board, booked: name and color go all the way', async ({ page }) => {
  const errs = watchErrors(page);
  await visitor(page);
  await page.goto('/outings'); await page.getByLabel('What’s your outing called?').fill('zz Cup'); await page.getByLabel('Mint').check();
  await page.locator('main').getByRole('link', { name: 'Open a sample board' }).click();
  await page.locator('.s-bar').getByRole('link', { name: 'Ask for our date' }).click();
  await expect(page.getByLabel('What’s your outing called?')).toHaveValue('zz Cup');
  await page.getByRole('button', { name: 'Next: how to reach you' }).click();
  await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill('zz-tg-e9@example.com'); await page.getByLabel('Phone').fill('3095550100');
  let body; await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
  await page.getByRole('button', { name: 'Send my request' }).click();
  await expect(page.getByRole('heading', { name: /^Got it/ })).toBeVisible();
  expect(body.organization).toBe('zz Cup'); expect(body.notes).toContain('Mint');
  errs.check();
});
