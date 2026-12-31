// FL-94: the start page. Two names and one button, every old link still
// lands here, and a start that is refused never costs what was typed. Each
// test does what a golfer does, then looks at the screen or at what the
// server saved.
import { test, expect } from '@playwright/test';
import { RUN, HOLES, testIp, checkServer, seedOrg, seedEvent, setStatus, must, cleanup, trackEvent, watchErrors, siteHeader } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);

const you = (page) => page.getByLabel('You', { exact: true });
const buddy = (page) => page.getByLabel('Your buddy', { exact: true });
const go = (page) => page.getByRole('button', { name: 'Start our round' });
const ready = (page) => page.getByRole('heading', { name: /on the tee/ });
const more = (page) => page.getByText('Course, holes, strokes and group name');
const visitor = (page) => siteHeader(page, 'CF-Connecting-IP', testIp());

// The round behind the ready screen's button, as the server has it.
async function saved(page) {
  await expect(ready(page)).toBeVisible();
  const href = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  const c = await must('GET', `/api/score/match/${href.split('/match/')[1]}/context`);
  trackEvent(c.event.id);
  return c;
}
// The server lists the players by name.
const teamsOf = (c) => c.teams.map((t) => t.team_name).sort();

test('N1 two names and one button start a round, with the code in the open', async ({ page }) => {
  const errs = watchErrors(page);
  await visitor(page);
  await page.goto('/start');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Who’s playing?');
  await expect(page.locator('main input:visible:not([type=radio]):not([type=checkbox]):not(.s-hp), main select:visible')).toHaveCount(2);
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await go(page).click();
  const c = await saved(page);
  expect(teamsOf(c)).toEqual(['zz Mike', 'zz Dave'].sort());
  expect(c.holes.length).toBe(18);
  expect(c.holes.reduce((n, h) => n + h.par, 0)).toBe(72);
  // Nothing to open first: the code is on the screen, and Copy copies it.
  const code = page.locator('.s-code');
  await expect(code).toHaveText(/^[a-z]+-[a-z]+-[a-z]+-[0-9]{2}$/);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy the code' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await code.innerText());
  await expect(page.locator('main')).toContainText('72 hours after the last score');
  await page.getByRole('link', { name: 'Open the scorecard' }).click();
  await expect(page.getByRole('button', { name: 'Save Hole 1' })).toBeVisible();
  errs.check();
});

test('N2 four players, skins, nine holes, strokes, course and group name all arrive', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await page.getByRole('button', { name: 'Add a player' }).click();
  await expect(page.getByLabel('Player 3 (optional)')).toBeFocused();
  await page.keyboard.type('zz Tom');
  await page.getByRole('button', { name: 'Add a player' }).click();
  await page.keyboard.type('zz Joe');
  await expect(page.getByRole('button', { name: 'Add a player' })).toHaveCount(0); // Free stops at four
  await page.getByLabel('Stroke play').check();
  await page.getByLabel(/^Play skins too/).check();
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByLabel('Course (optional)').fill('zz Muni');
  await page.getByLabel('2 strokes').check();
  await page.getByLabel('Who gets them?').selectOption({ label: 'zz Tom' });
  await page.getByLabel('Nobody gets it').check();
  await page.getByLabel('Group name (optional)').fill(`zz-smoke start ${RUN}`);
  await go(page).click();
  const c = await saved(page);
  expect(teamsOf(c)).toEqual(['zz Mike', 'zz Dave', 'zz Tom', 'zz Joe'].sort());
  expect(c.holes.length).toBe(9);
  const ev = await must('GET', `/owner/api/events/${c.event.id}`);
  const text = JSON.stringify(ev);
  const courses = await must('GET', `/owner/api/orgs/${ev.event.org_id}/courses`);
  expect(courses.find((x) => x.id === ev.event.course_id)?.name).toBe('zz Muni');
  expect(text).toContain('stroke_play');
  expect(text).toContain('skins');
  const teams = await must('GET', `/owner/api/events/${c.event.id}/teams`);
  const list = Array.isArray(teams) ? teams : teams.teams;
  expect(Object.fromEntries(list.map((t) => [t.team_name, t.handicap_strokes]))).toEqual({ 'zz Mike': 0, 'zz Dave': 0, 'zz Tom': 2, 'zz Joe': 0 });
});

test('N3 one course box: a match brings its pars, no match keeps the name', async ({ page }) => {
  const org = await seedOrg('startcourse');
  const name = `zz Startbox ${RUN}`;
  const pars = HOLES.slice(0, 9).map((_, i) => [5, 3, 4, 4, 5, 3, 4, 4, 5][i]);
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name, holes: 9, pars: Object.fromEntries(pars.map((p, i) => [i + 1, p])), force_new: true } });
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  const box = page.getByLabel('Course (optional)');
  await box.fill('zz nowhere at all');
  await expect(page.getByText(/Not on our list/)).toBeVisible();
  await box.fill(name.slice(0, 11).toLowerCase());
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(box).toHaveValue(name);
  await expect(page.getByText('par 37, 9 holes', { exact: false })).toBeVisible();
  await go(page).click();
  const c = await saved(page);
  expect(c.holes.map((h) => h.par)).toEqual(pars);
});

test('N4 what is wrong shows under its own box, and nothing typed is lost', async ({ page }) => {
  await visitor(page);
  let asked = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/public/start-round')) asked += 1; });
  await page.goto('/start');
  await go(page).click();
  await expect(page.locator('#p0-err')).toHaveText('Add your name.');
  await expect(page.locator('#p1-err')).toHaveText('Add your buddy’s name. Two names start a round.');
  await expect(you(page)).toBeFocused();
  await you(page).fill('zz Mike');
  await expect(page.locator('#p0-err')).toHaveCount(0);
  await expect(page.locator('#p1-err')).toBeVisible();
  await buddy(page).fill(' ZZ  mike ');
  await go(page).click();
  await expect(page.locator('#p1-err')).toHaveText('Each player needs a different name.');
  await expect(buddy(page)).toBeFocused();
  await expect(buddy(page)).toHaveAttribute('aria-invalid', 'true');
  // A name the server would read as empty.
  await buddy(page).fill('<>');
  await go(page).click();
  await expect(page.locator('#p1-err')).toBeVisible();
  // Strokes for a player who was taken out again: the closed part opens.
  await buddy(page).fill('zz Dave');
  await page.getByRole('button', { name: 'Add a player' }).click();
  await page.getByLabel('Player 3 (optional)').fill('zz Tom');
  await more(page).click();
  await page.getByLabel('2 strokes').check();
  await page.getByLabel('Who gets them?').selectOption({ label: 'zz Tom' });
  await more(page).click();
  await page.getByLabel('Player 3 (optional)').fill('');
  await go(page).click();
  await expect(page.locator('#strokes-err')).toHaveText('Pick who gets the strokes.');
  await expect(page.locator('#strokes-err')).toBeInViewport();
  expect(asked, 'nothing was sent').toBe(0);
  // A look at the Terms and back keeps the names.
  await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await page.goBack();
  await expect(you(page)).toHaveValue('zz Mike');
  await expect(buddy(page)).toHaveValue('zz Dave');
});

test('N5 no signal, too many tries: plain words, names kept, then it starts', async ({ page, context }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await context.setOffline(true);
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('No signal');
  await expect(page.getByRole('alert')).toBeInViewport();
  await context.setOffline(false);
  await page.route('**/api/public/start-round', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'Too many new rounds from your network. If you already started one, open the scorecard link you saved.' }) }), { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('Too many new rounds from your network');
  await expect(page.getByRole('alert')).toContainText('names are still here');
  await expect(you(page)).toHaveValue('zz Mike');
  await expect(buddy(page)).toHaveValue('zz Dave');
  await go(page).click();
  expect(teamsOf(await saved(page))).toEqual(['zz Mike', 'zz Dave'].sort());
});

test('N6 a double tap starts one round', async ({ page }) => {
  await visitor(page);
  let asked = 0;
  await page.route('**/api/public/start-round', async (r) => { asked += 1; await new Promise((f) => setTimeout(f, 600)); await r.continue(); });
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await go(page).dblclick();
  await buddy(page).press('Enter');
  await saved(page);
  expect(asked).toBe(1);
});

// Every address the free form has had, in ads, texts and saved boards.
const OLD = [
  ['/?plan=free#book', '/start'],
  ['/?plan=free', '/start'],
  ['/?plan=free&utm_source=ig#book', '/start?utm_source=ig'],
  ['/?ref=g-abc&via=grp&plan=free#book', '/start'],
  ['/?plan=free&ref=weaverridge&via=lb', '/start'],
  ['/start?ref=g-abc&via=grp', '/start'],
];
for (const [from, to] of OLD) {
  test(`N7 old link ${from}`, async ({ page }) => {
    await page.goto('/login');
    await page.goto(from);
    await expect(you(page)).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(to);
    const ref = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fl-ref') || 'null'));
    const m = /ref=([^&#]+)&via=(\w+)/.exec(from);
    expect(ref && { ref: ref.ref, via: ref.via }).toEqual(m ? { ref: m[1], via: m[2] } : null);
    await page.goBack(); // Back leaves, it doesn't bounce to the form again
    await expect(page).toHaveURL(/\/login$/);
  });
}

for (const link of ['/?plan=free&again=1#book', '/start?again=1']) {
  test(`N8 the same players again from ${link}`, async ({ page }) => {
    await page.goto('/start');
    await page.evaluate(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', players: ['zz Mike', 'zz Dave', 'zz Tom'] })));
    await page.goto('about:blank');
    await page.goto(link);
    await expect(you(page)).toHaveValue('zz Mike');
    await expect(buddy(page)).toHaveValue('zz Dave');
    await expect(page.getByLabel('Player 3 (optional)')).toHaveValue('zz Tom');
  });
}

test('N9 other plans still open the booking form', async ({ page }) => {
  for (const id of ['foursome', 'outing', 'trip']) {
    await page.goto('about:blank');
    await page.goto(`/?plan=${id}#book`);
    await expect(page.locator(`input[name="plan"][value="${id}"]`)).toBeChecked();
    expect(new URL(page.url()).pathname).toBe('/');
  }
  // Picking Free there leads to the page too.
  await page.locator('.lp-plan-opt', { hasText: 'Up to 4 players' }).first().click();
  await page.locator('#book').getByRole('link', { name: 'Start a free round' }).click();
  await expect(you(page)).toBeVisible();
});

test('N10 every "start free" button on the site opens the start page', async ({ page }) => {
  const org = await seedOrg('startlinks', { plan: 'foursome' });
  const { ev } = await seedEvent(org, 'startlinks', { holes: 9, teams: ['zz Al', 'zz Bo'].map((n) => ({ team_name: n, players: [n] })) });
  await setStatus(ev.id, 'live');
  const found = [];
  for (const p of ['/', '/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips', '/login', `/o/${org.slug}/e/${ev.slug}`]) {
    await page.goto(p);
    const links = page.getByRole('link', { name: /start.*free|free.*round|round free/i });
    await links.first().waitFor();
    for (const a of await links.all()) found.push([p, await a.innerText(), await a.getAttribute('href')]);
  }
  expect(found.length).toBeGreaterThan(9);
  for (const [p, label, href] of found) expect(`${p} ${label}: ${href.split('?')[0]}`).toBe(`${p} ${label}: /start`);
});

test('N11 keep our rounds asks to upgrade this very round', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await go(page).click();
  const c = await saved(page);
  await page.getByRole('button', { name: 'Keep our rounds' }).click();
  const box = page.getByRole('dialog', { name: /^Upgrade/ });
  await expect(box).toBeVisible();
  await box.getByLabel('Your name').fill('zz Mike');
  await box.getByLabel('Email').fill(`zz-smoke-keep-${RUN}@example.com`);
  await box.getByRole('button', { name: 'Send upgrade request' }).click();
  await expect(box).toContainText('Your rounds are kept');
  const tok = (await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href')).split('/match/')[1];
  const after = await must('GET', `/api/score/match/${tok}/context`);
  expect(after.free_held_until, 'this round is kept').toBeTruthy();
  expect(c.free_held_until).toBeFalsy();
});

async function book(page, plan, tag) {
  await visitor(page);
  await page.goto(`/?plan=${plan}#book`);
  const form = page.locator('form.lp-book-form');
  const required = form.locator('input[required]');
  for (let i = 0; i < await required.count(); i++) {
    const type = (await required.nth(i).getAttribute('type')) || 'text';
    await required.nth(i).fill(type === 'email' ? `zz-smoke-${tag}-${RUN}@example.com` : `zz-smoke ${tag} ${RUN}`);
  }
  await form.getByRole('button', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/start$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
}

test('N12 a booked Crew starts here, more than four, and a refresh keeps its place', async ({ page }) => {
  await book(page, 'crew', 'startcrew');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
  await you(page).fill('zz P1');
  await buddy(page).fill('zz P2');
  for (let i = 3; i <= 6; i++) { await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type(`zz P${i}`); }
  await expect(page.getByText('More than four players play stroke play.')).toBeVisible();
  await expect(page.getByLabel('Match play')).toHaveCount(0);
  await go(page).click();
  const c = await saved(page);
  expect(teamsOf(c)).toHaveLength(6);
  await expect(page.locator('main')).toContainText('Your rounds are kept');
  await expect(page.locator('main')).not.toContainText(/upgrade|72 hours/i);
  // The one-time link is used: the page is the free form again.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Who’s playing?');
});

test('N13 a booked trip: teams that don’t add up are caught before anything is sent', async ({ page }) => {
  // Booked and started without the server: 20 groups a day may start at once,
  // and trip.spec.mjs plays real trips with teams.
  let sent;
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'trip' }) }));
  await page.route('**/api/public/start-round', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'zz not today' }) }); });
  await book(page, 'trip', 'starttrip');
  for (let i = 1; i <= 5; i++) {
    if (i > 2) await page.getByRole('button', { name: 'Add a player' }).click();
    await page.getByLabel([, 'You', 'Your buddy'][i] || `Player ${i} (optional)`, { exact: true }).fill(`zz T${i}`);
  }
  await page.getByLabel('Teams of 3').check();
  await go(page).click();
  await expect(page.locator('#teams-err')).toHaveText('Teams of 3 need at least 6 players.');
  await page.getByLabel('Teams of 2').check();
  await expect(page.locator('#teams-err')).toHaveCount(0);
  await go(page).click();
  await expect(page.locator('#teams-err')).toContainText('last team would have one player');
  expect(sent).toBeUndefined();
  await page.getByRole('button', { name: 'Add a player' }).click();
  await page.keyboard.type('zz T6');
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('zz not today');
  expect([sent.team_size, sent.players.length, sent.held_token]).toEqual([2, 6, 'zz'.repeat(16)]);
  await expect(page.locator('main')).not.toContainText(/foursome|upgrade|season|72 hours/i);
});

test('N14 a used booking link says so and still lets them play', async ({ page }) => {
  // The booking is answered here, not by the server: 20 groups a day may
  // book and start at once, and the other tests need those.
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'foursome' }) }));
  await book(page, 'foursome', 'startused');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await page.route('**/api/public/start-round', (r) => r.fulfill({ status: 410, contentType: 'application/json', body: JSON.stringify({ error: 'That start link was already used or has run out. Your booking request is still in; Chris will reach out.' }) }), { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('already used');
  await page.getByRole('button', { name: 'Start a free round instead' }).click();
  await expect(you(page)).toHaveValue('zz Mike');
  await go(page).click();
  expect(teamsOf(await saved(page))).toEqual(['zz Mike', 'zz Dave'].sort());
  await expect(page.locator('main')).toContainText('72 hours after the last score');
});

for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`N15 at ${w} wide nothing is cut off and the button is on the first screen`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/start');
    await expect(go(page)).toBeVisible();
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    const btn = await go(page).boundingBox();
    expect(btn.y + btn.height, 'button above the fold').toBeLessThanOrEqual(h);
    await more(page).click();
    await page.getByLabel(/^Play skins too/).check();
    expect(await wide()).toBeLessThanOrEqual(0);
    // Fingers: everything to press is at least 44 px high.
    const small = await page.evaluate(() => [...document.querySelectorAll('main button, main .s-chip, main input:not([type=radio]):not([type=checkbox]):not([tabindex="-1"]), main select, main summary, header a, header button')]
      .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => `${e.tagName} ${e.textContent || e.id} ${e.getBoundingClientRect().height}`));
    expect(small).toEqual([]);
    if (w < 900) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await expect(page.getByRole('navigation').getByRole('link', { name: /Golf trips/ })).toBeVisible();
      expect(await wide()).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('navigation').getByRole('link', { name: /Golf trips/ })).toBeHidden();
    }
  });
}

test('N16 keyboard only', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).focus();
  await page.keyboard.type('zz Mike');
  await page.keyboard.press('Tab');
  await page.keyboard.type('zz Dave');
  await page.keyboard.press('Tab'); // Add a player
  await page.keyboard.press('Tab'); // the game
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Stroke play')).toBeChecked();
  await buddy(page).focus();
  await page.keyboard.press('Enter');
  await expect(ready(page)).toBeFocused();
  await saved(page);
});

test('N17 the page has its own name for search and for a texted link', async ({ request }) => {
  const html = await (await request.get('/start')).text();
  expect(html).toMatch(/<title>Start a free round · Fairways Live<\/title>/);
  expect(html).toContain('<link rel="canonical" href="https://fairwayslive.com/start"');
  expect(html).toMatch(/<meta property="og:title" content="Start a free round/);
});

test('N18 a section link from another page lands on that section', async ({ page }) => {
  // Five loads: the fonts arrive after the first jump and move the page, more
  // often than not.
  for (let i = 0; i < 5; i++) {
    await page.goto('about:blank');
    await page.goto('/#pricing');
    await expect(page.locator('#pricing')).toBeInViewport();
    await page.waitForFunction(() => document.fonts.status === 'loaded');
    await page.waitForTimeout(400);
    const top = await page.evaluate(() => document.getElementById('pricing').getBoundingClientRect().top);
    expect(Math.abs(top), `load ${i}`).toBeLessThan(110);
  }
});

// ── What Test Guy found (Dec 30), each as a golfer meets it ──
async function seedCourse(tag, name, pars) {
  const org = await seedOrg(tag);
  await must('POST', `/owner/api/orgs/${org.id}/courses`, { body: { name, holes: pars.length, pars: Object.fromEntries(pars.map((p, i) => [i + 1, p])), force_new: true } });
}
const NINE = [5, 3, 4, 4, 5, 3, 4, 4, 5];

test('N19 a picked course, and pars typed by hand, are still there after a look at the Terms', async ({ page }) => {
  const name = `zz Termscourse ${RUN}`;
  await seedCourse('startterms', name, NINE);
  const look = async () => {
    await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Terms'); // really there, not only the address
    await page.goBack();
    await expect(you(page)).toHaveValue('zz Mike');
  };
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('Course (optional)').fill(name.slice(0, 14));
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await look();
  // The closed part is open, so the course can be seen.
  await expect(page.getByText('par 37, 9 holes', { exact: false })).toBeVisible();
  await go(page).click();
  expect((await saved(page)).holes.map((h) => h.par)).toEqual(NINE);

  await page.getByRole('button', { name: 'Start another round' }).click();
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  await page.getByLabel('9', { exact: true }).check();
  await page.getByRole('button', { name: /Type in your course/ }).click();
  await page.getByLabel('Hole 1 par').selectOption('5');
  await page.getByLabel('Hole 2 par').selectOption('3');
  await look();
  await expect(page.getByLabel('Hole 1 par')).toHaveValue('5');
  await go(page).click();
  expect((await saved(page)).holes.slice(0, 3).map((h) => h.par)).toEqual([5, 3, 3]);
});

test('N20 Enter in the course box looks for the course and never starts the round', async ({ page }) => {
  const name = `zz Entercourse ${RUN}`;
  await seedCourse('startenter', name, NINE);
  await visitor(page);
  let asked = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/public/start-round')) asked += 1; });
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  const box = page.getByLabel('Course (optional)');
  await box.press('Enter');
  await box.fill(name.slice(0, 14));
  await box.press('Enter');
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await box.press('Enter');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await box.press('Enter');
  await page.waitForTimeout(600);
  expect(asked).toBe(0);
  await expect(box).toHaveValue(name);
});

test('N21 a nine-hole course by mistake, then the right one: all 18 are played', async ({ page }) => {
  await seedCourse('startnine', `zz Mixup Nine ${RUN}`, NINE);
  await seedCourse('startfull', `zz Mixup Full ${RUN}`, [...NINE, ...NINE]);
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await more(page).click();
  const box = page.getByLabel('Course (optional)');
  await box.fill('zz Mixup');
  await page.getByRole('button', { name: /Mixup Nine/ }).click();
  await expect(page.getByLabel('9', { exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Not this course' }).click();
  await expect(page.getByLabel('18', { exact: true })).toBeChecked();
  await box.fill('zz Mixup F');
  await page.getByRole('button', { name: /Mixup Full/ }).click();
  await go(page).click();
  expect((await saved(page)).holes).toHaveLength(18);
});

test('N22 a Free round after a trip on the same phone is remembered as itself', async ({ page }) => {
  const day = 86400000;
  await visitor(page);
  await page.goto('/start');
  await page.evaluate((at) => localStorage.setItem('fl-free-round', JSON.stringify({ ok: true, group: 'zz trip', plan: 'trip', held_until: '2026-12-01T00:00:00Z', players: ['a', 'b', 'c', 'd', 'e', 'f'], teams: [{ name: 'Team 1' }, { name: 'Team 2' }, { name: 'Team 3' }], group_code: 'maple-birdie-river-47', scorer_url: `/match/${'A'.repeat(32)}`, leaderboard_url: '/o/g-x/e/y', season_url: '/o/g-x/season', saved_at: at })), Date.now() - 20 * day);
  await page.reload();
  await expect(page.getByText('Already playing?')).toContainText('3 teams'); // a trip stays
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await go(page).click();
  await saved(page);
  await page.reload();
  await expect(page.getByText('Already playing?')).toContainText('zz Mike, zz Dave');
  // Three days on that round is deleted, so it isn't offered.
  await page.evaluate((at) => localStorage.setItem('fl-free-round', JSON.stringify({ ...JSON.parse(localStorage.getItem('fl-free-round')), saved_at: at })), Date.now() - 4 * day);
  await page.reload();
  await expect(you(page)).toBeVisible();
  await expect(page.getByText('Already playing?')).toHaveCount(0);
});

test('N23 the round starts but its answer is lost, or the site has trouble: the words are true', async ({ page }) => {
  await visitor(page);
  await page.goto('/start');
  await you(page).fill('zz Mike');
  await buddy(page).fill('zz Dave');
  await page.route('**/api/public/start-round', async (r) => { await r.fetch(); await r.abort('connectionreset'); }, { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('before we heard back');
  await expect(page.getByRole('alert')).not.toContainText('nothing was sent');
  await page.route('**/api/public/start-round', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }), { times: 1 });
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('Something went wrong on our side');
  await expect(page.getByRole('alert')).not.toContainText(/JSON|html|502/);
  await expect(you(page)).toHaveValue('zz Mike');
  await go(page).click();
  await saved(page);
});
