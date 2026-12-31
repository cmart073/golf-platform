// Test Guy: around the fixes of Dec 31. Made-up data, this machine only.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, call, must, cleanup, seedOrg, watchErrors } from './helpers.mjs';
import { visitor, you, buddy, go, more, ready, ctxNow, spill, startTwo, HAS } from './tg-lib.mjs';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);
test.beforeEach(() => { const k = test.info().title.slice(0, 2); test.skip((k === 'FB' && !HAS.B) || (k === 'FC' && !HAS.C) || (k === 'FE' && !HAS.E), 'not in this part'); });
const STD = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const box = (page) => page.getByLabel('Course (optional)');
const alertText = (page) => page.getByRole('main').getByRole('alert').innerText();
const termsAndBack = async (page) => { await page.getByRole('main').getByRole('link', { name: 'Terms' }).click(); await expect(page).toHaveURL(/\/terms$/); await page.goBack(); await expect(page.locator('h1')).toBeVisible(); };
async function names(page) { await visitor(page); await page.goto('/start'); await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave'); }
async function nine(tag) {
  const org = await seedOrg(tag); const name = `zz ${tag} ${RUN}`; const pars = [5, 3, 4, 4, 5, 3, 4, 4, 5];
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name, holes: 9, pars: Object.fromEntries(pars.map((p, i) => [i + 1, p])), force_new: true } });
  return { name, pars };
}

// ── /start ──
test('FA1 course by keyboard: Enter finds it, it is picked, the Terms and back, then dropped: all as shown', async ({ page }) => {
  const c = await nine('tgenter');
  await names(page);
  await more(page).click();
  await box(page).click();
  const asked = []; page.on('request', (r) => { if (/api\/public\/(courses|start-round)/.test(r.url())) asked.push(new URL(r.url()).pathname); });
  await page.keyboard.type(c.name.slice(0, 12)); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  const hit = page.getByRole('button', { name: new RegExp(c.name) });
  await expect(hit).toBeVisible();
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  console.log('TG FA1 asked:', asked.join(' '));
  expect(asked).not.toContain('/api/public/start-round');
  await hit.click();
  await expect(page.getByText('par 37, 9 holes', { exact: false })).toBeVisible();
  await expect(page.getByLabel('18', { exact: true })).toBeDisabled();
  await termsAndBack(page);
  await expect(page.getByText('par 37, 9 holes', { exact: false }), 'still shown, the part is open').toBeVisible();
  await expect(page.getByLabel('9', { exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Not this course' }).click();
  await expect(page.getByLabel('18', { exact: true })).toBeChecked();
  await expect(page.getByText('Par 72 card', { exact: false })).toBeVisible();
  await go(page).click();
  expect((await ctxNow(page)).holes.map((h) => h.par)).toEqual(STD);
});
test('FA2 a picked course typed over is no longer that course; nine chosen by hand stays nine', async ({ page }) => {
  const c = await nine('tgover');
  await names(page);
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await box(page).fill(c.name); await page.getByRole('button', { name: new RegExp(c.name) }).click();
  await box(page).fill('zz Another place');
  await expect(page.getByLabel('9', { exact: true })).toBeChecked();
  await go(page).click();
  const x = await ctxNow(page);
  expect(x.holes.map((h) => h.par)).toEqual(STD.slice(0, 9));
});
test('FA3 typed pars: Terms and back, then 18 holes, then the standard card', async ({ page }) => {
  await names(page);
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 1 par').selectOption('6');
  await termsAndBack(page);
  await expect(page.getByLabel('Hole 1 par')).toHaveValue('6');
  await page.getByLabel('18', { exact: true }).check();
  await page.getByLabel('Hole 18 par').selectOption('3');
  await page.getByRole('button', { name: 'Use the standard card' }).click();
  await expect(page.getByText('Par 72 card, a standard layout')).toBeVisible();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 2 par').selectOption('5');
  await go(page).click();
  expect((await ctxNow(page)).holes.map((h) => h.par)).toEqual([4, 5, ...STD.slice(2)]);
});
test('FA4 everything filled in, Terms and back: strokes, skins, group name, four players all arrive', async ({ page }) => {
  await names(page);
  for (const n of ['zz Tom', 'zz Joe']) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type(n); }
  await page.getByLabel('Stroke play').check(); await page.getByLabel(/^Play skins too/).check();
  await more(page).click();
  await page.getByLabel('Other', { exact: true }).check(); await page.getByLabel('How many?').selectOption('7'); await page.getByLabel('Who gets them?').selectOption({ label: 'zz Tom' });
  await page.getByLabel('Group name (optional)').fill('zz Tuesday');
  await termsAndBack(page);
  await expect(page.getByLabel('How many?')).toHaveValue('7');
  let body; page.on('request', (r) => { if (r.url().endsWith('/start-round')) body = r.postDataJSON(); });
  await go(page).click(); await ctxNow(page);
  expect(body).toMatchObject({ players: ['zz Mike', 'zz Dave', 'zz Tom', 'zz Joe'], game: 'stroke_play', skins: true, strokes_count: 7, strokes_to: 3, group: 'zz Tuesday', holes: 18 });
  expect(Object.keys(body)).not.toContain('course_id'); expect(Object.keys(body)).not.toContain('pars');
});
test('FA5 really offline: says nothing was sent, and nothing was; signal back: one tap, one round', async ({ page, context }) => {
  await names(page);
  let reached = 0; page.on('response', (r) => { if (r.url().endsWith('/start-round')) reached += 1; });
  await context.setOffline(true);
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('nothing was sent');
  await context.setOffline(false);
  await go(page).click();
  await ctxNow(page);
  expect(reached).toBe(1);
});
test('FA6 answer lost, second tap: true words, names kept, the round on the screen is the one remembered', async ({ page }) => {
  await names(page);
  await page.route('**/api/public/start-round', async (r) => { await r.fetch(); await r.abort('connectionreset'); }, { times: 1 });
  await go(page).click();
  const said = await alertText(page); console.log('TG FA6 says:', said);
  expect(said).not.toContain('nothing was sent');
  await expect(buddy(page)).toHaveValue('zz Dave');
  await go(page).click(); await ctxNow(page);
  const [a, b] = [await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href'), await page.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round')).scorer_url)];
  expect(a).toBe(b);
});
for (const [what, extra, hours, offered] of [['a Free round 71 hours old', {}, 71, true], ['a Free round 73 hours old', {}, 73, false], ['a Crew round two months old', { plan: 'crew', held_until: '2026-12-01T00:00:00Z' }, 1440, true]])
  test(`FA7 ${what}: ${offered ? 'offered' : 'not offered'}`, async ({ page }) => {
    for (const p of HAS.B ? ['/start', '/'] : ['/start']) {
      await page.goto(p);
      await page.evaluate(([x, h]) => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', players: ['zz A', 'zz B'], saved_at: Date.now() - h * 3600000, ...x })), [extra, hours]);
      await page.reload(); await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByRole('main').getByRole('link', { name: 'Keep scoring' }), p).toHaveCount(offered ? 1 : 0);
    }
  });
test('FA8 what is picked looks picked, what is off looks off', async ({ page }) => {
  const c = await nine('tglook');
  await names(page);
  const look = (l) => page.locator('.s-chip', { has: page.getByLabel(l, { exact: true }) }).evaluate((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.color, s.opacity].join(' '); });
  const on = await look('Match play'); const off = await look('Stroke play');
  expect(on).not.toBe(off);
  await page.getByLabel('Stroke play').check();
  expect(await look('Stroke play')).toBe(on); expect(await look('Match play')).toBe(off);
  await more(page).click(); await box(page).fill(c.name); await page.getByRole('button', { name: new RegExp(c.name) }).click();
  expect((await look('18')).endsWith('0.45')).toBe(true);
});
test('FA9 a slow phone opens a link to a section: it lands there, and never pulls them back once they scroll', async ({ page }) => {
  test.skip(HAS.C, 'no such section left on the home page');
  await page.route('**/*.woff2', async (r) => { await new Promise((f) => setTimeout(f, 1500)); await r.continue(); });
  const top = () => page.evaluate(() => document.getElementById('book').getBoundingClientRect().top);
  await page.goto('/?plan=outing#book'); await page.waitForTimeout(3000);
  expect.soft(Math.abs(await top())).toBeLessThan(110);
  await page.goto('about:blank'); await page.goto('/?plan=outing#book', { waitUntil: 'commit' });
  await expect(page.locator('#book')).toBeVisible(); await page.waitForTimeout(200);
  await page.evaluate(() => window.dispatchEvent(new Event('touchstart'))); await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(2500);
  expect(Math.abs(await page.evaluate(() => scrollY) - 300), 'a few px of font shift is fine, a jump is not').toBeLessThan(60);
});
test('FA10 a Free round, then a new group code made on the card: the phone keeps both the round and the code', async ({ page }) => {
  await visitor(page); await startTwo(page);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('fl-free-round')));
  const a = await read();
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Save Hole 1' }).waitFor();
  const token = a.scorer_url.split('/match/')[1];
  expect(a.group_code).toBeTruthy(); expect(a.scorer_url).toContain(token);
  // A second group on the same phone: nothing of the first one stays.
  await visitor(page); await page.goto('/start'); await you(page).fill('zz Al'); await buddy(page).fill('zz Bo'); await go(page).click(); await ctxNow(page);
  const b = await read();
  expect(b.scorer_url).not.toBe(a.scorer_url); expect(b.group_code).not.toBe(a.group_code); expect(b.players).toEqual(['zz Al', 'zz Bo']); expect(b.season_url).not.toBe(a.season_url);
});

// ── Home ──
test('FB1 fingers: a quick double tap saves one hole, an ordinary next tap the next, a keyboard is not held back', async ({ page }) => {
  await page.goto('/');
  const save = page.getByRole('button', { name: /^Save hole/ });
  const at = await save.boundingBox(); const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
  await expect(save).toHaveText('Save hole 8');
  await page.waitForTimeout(900);
  await save.tap(); await expect(save).toHaveText('Save hole 9');
  await page.waitForTimeout(900);
  await save.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Play the practice holes again' })).toBeVisible();
});
test('FB2 names changed on /start, back home, start again without typing: the changed names stay; one new name replaces one', async ({ page }) => {
  const start = () => page.locator('.s-bar').getByRole('link', { name: 'Start a free round' }).click();
  await page.goto('/');
  const p = page.getByRole('region', { name: 'Practice hole' });
  await p.getByLabel('First player’s name').fill('zz Al'); await p.getByLabel('Second player’s name').fill('zz Bo');
  await start(); await you(page).fill('zz Alan'); await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type('zz Tom');
  await page.goBack(); await start();
  await expect(you(page)).toHaveValue('zz Alan');
  await page.goBack(); await p.getByLabel('Second player’s name').fill('zz Bob'); await start();
  await expect(you(page)).toHaveValue('zz Alan'); await expect(buddy(page)).toHaveValue('zz Bob'); await expect(page.locator('#p2')).toHaveValue('zz Tom');
});
test('FB3 odd things saved on a phone never blank the home or start page', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/privacy');
  for (const v of ['{"scorer_url":"/match/AAAAAAAAAAAAAAAAAAAAAAAA","players":"zz","saved_at":9999999999999}', '{"scorer_url":"/match/AAAAAAAAAAAAAAAAAAAAAAAA","players":{"a":1},"plan":"crew"}', '[]', 'null', '"x"', '{bad'])
    for (const p of ['/', '/start']) { await page.evaluate((x) => localStorage.setItem('fl-free-round', x), v); await page.goto(p); await expect(page.locator('h1'), `${p} ${v}`).toBeVisible(); }
  errs.check();
});

// ── Booking ──
const mail = (t) => `zz-tg-${t}-${RUN}@example.com`;
const leads = async (t) => { const r = await call('GET', '/owner/api/leads'); return (Array.isArray(r.data) ? r.data : r.data.leads).filter((l) => l.email === mail(t)); };
const next = (page) => page.getByRole('button', { name: 'Next: how to reach you' });
const send = (page) => page.getByRole('button', { name: 'Send my request' });
const got = (page) => page.getByRole('heading', { name: /^Got it/ });
async function two(page, t) { await visitor(page); await page.goto('/book?plan=outing'); await page.getByLabel('What’s your outing called?').fill('zz Cup'); await next(page).click(); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail(t)); await page.getByLabel('Phone').fill('3095550100'); }
test('FC1 reload on step 2: address, Back and a full booking afterwards are right', async ({ page }) => {
  await page.goto('/privacy'); await two(page, 'fc1'); await page.reload();
  await expect(page.getByText('Step 1 of 2')).toBeVisible();
  await expect.poll(() => new URL(page.url()).search).toBe('?plan=outing');
  await page.getByLabel('What’s your outing called?').fill('zz Again'); await next(page).click();
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await page.goBack(); await expect(page.getByText('Step 1 of 2')).toBeVisible(); await expect(page.getByLabel('What’s your outing called?')).toHaveValue('zz Again');
  await page.goForward(); await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('fc1')); await page.getByLabel('Phone').fill('3095550100');
  await send(page).click(); await expect(got(page)).toBeVisible();
  const all = await leads('fc1'); expect(all).toHaveLength(1); expect(all[0].organization).toBe('zz Again');
});
test('FC2 offline: nothing was sent, nothing typed is lost, one booking when the signal is back', async ({ page, context }) => {
  await two(page, 'fc2'); await context.setOffline(true); await send(page).click();
  await expect(page.getByRole('alert')).toContainText('nothing was sent');
  await context.setOffline(false); await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
  await send(page).click(); await expect(got(page)).toBeVisible(); expect(await leads('fc2')).toHaveLength(1);
});
test('FC3 the fourth in ten minutes: says it was not saved, everything typed stays', async ({ page }) => {
  await two(page, 'fc3');
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"duplicate":true}' }), { times: 1 });
  await page.setViewportSize({ width: 360, height: 740 });
  await send(page).click(); console.log('TG FC3 says:', await alertText(page));
  await expect(page.getByRole('alert')).toContainText('wasn’t saved'); expect(await spill(page)).toEqual([]);
  await expect(page.getByLabel('Phone')).toHaveValue('3095550100');
  await send(page).click(); await expect(got(page)).toBeVisible(); expect(await leads('fc3')).toHaveLength(1);
});
test('FC4 the color on the board is the color sent; no board looked at, no color sent', async ({ page }) => {
  let body; await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
  const finish = async () => { await next(page).click(); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('fc4')); await page.getByLabel('Phone').fill('3095550100'); await send(page).click(); await expect(got(page)).toBeVisible(); };
  await page.goto('/outings'); await page.getByLabel('What’s your outing called?').fill('zz Cup'); await expect(page.getByLabel('Gold')).toBeChecked();
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click(); await finish();
  expect(body.notes).toBe('TV color: Gold');
  await page.goto('/book?plan=outing'); await page.getByLabel('What’s your outing called?').fill('zz Cup'); await finish();
  console.log('TG FC4 no board:', JSON.stringify(body.notes)); expect(body.notes || '').not.toContain('TV color');
});
test('FC5 the server breaks: plain words, one more tap books it', async ({ page }) => {
  await two(page, 'fc5');
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }), { times: 1 });
  await send(page).click(); console.log('TG FC5 says:', await alertText(page)); await expect(page.getByRole('alert')).not.toContainText(/JSON|html|502/);
  await send(page).click(); await expect(got(page)).toBeVisible(); expect(await leads('fc5')).toHaveLength(1);
});
test('FC6 a play-now booking whose answer is lost: the words tell them what to do', async ({ page }) => {
  await visitor(page); await page.goto('/book?plan=crew');
  await page.getByLabel('What’s your group called?').fill('zz Crew'); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('fc6'));
  await page.route('**/api/public/lead', async (r) => { await r.fetch({ headers: { ...r.request().headers(), 'cf-connecting-ip': '198.18.7.9' } }); await r.abort('connectionreset'); }, { times: 1 });
  const b = page.getByRole('button', { name: 'Book it and play' });
  await b.click(); const said = await alertText(page); console.log('TG FC6 first:', said); expect(said).not.toContain('nothing was sent');
  await b.click(); await expect(page.locator('h1')).not.toHaveText(/Book|What/); console.log('TG FC6 then:', (await page.locator('main').innerText()).slice(0, 300).replace(/\n/g, ' '));
  await expect(page.locator('main a[href^="mailto:"]').first()).toBeVisible();
});

// ── The rest ──
test('FE1 out of bounds: a wrong code is answered there, a right one opens the card', async ({ page }) => {
  await visitor(page); await startTwo(page); const code = await page.locator('.s-code').innerText();
  for (const p of ['/manage/zz-nope', '/zz-nope']) {
    await page.goto(p); await page.getByLabel('Have a group code?').fill('zz-not-a-code-11'); await page.getByRole('button', { name: 'Go to our round' }).click();
    await expect(page.locator('#code-err')).toBeVisible();
    await page.getByLabel('Have a group code?').fill(code); await page.getByRole('button', { name: 'Go to our round' }).click();
    await expect(page.getByRole('button', { name: 'Save Hole 1' }), p).toBeVisible();
  }
});
test('FE2 old section links keep the ad tags and drop the plan', async ({ page }) => {
  for (const [from, to] of [['/?utm_source=ig&utm_campaign=a%26b&ref=weaverridge&via=lb#pricing', '/pricing?utm_source=ig&utm_campaign=a%26b'], ['/?fbclid=x1#groups', '/golf-groups?fbclid=x1'], ['/#trips', '/golf-trips']]) {
    await page.goto('about:blank'); await page.goto(from);
    await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }, from).toBe(to);
    await expect(page.locator('h1')).toBeVisible();
  }
});
