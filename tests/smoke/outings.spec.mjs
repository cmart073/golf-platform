// FL-96: the outings page and the booking page, the way an organizer uses
// them on a phone.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, watchErrors, siteHeader, bookPlan, unreadable } from './helpers.mjs';

test.use({ actionTimeout: 15000 });
test.beforeAll(checkServer);

const sent = (page) => page.getByRole('heading', { name: 'Got it. Here’s what happens next.' });
const next = (page) => page.getByRole('button', { name: 'Next: how to reach you' });
const send = (page) => page.getByRole('button', { name: 'Send my request' });
const leads = async (tag) => { const r = await call('GET', '/owner/api/leads'); return (Array.isArray(r.data) ? r.data : r.data.leads).filter((l) => l.email === `zz-smoke-${tag}-${RUN}@example.com`); };

test('O1 their event is on the TV board as they type, and goes along to the form', async ({ page }) => {
  const errs = watchErrors(page);
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/outings');
  await expect(page.locator('.s-tvname')).toHaveText('Riverbend Charity Scramble');
  const name = 'zz <img src=x onerror=alert(1)> & Friends Cup';
  await page.getByLabel('What’s your outing called?').fill(name);
  await expect(page.locator('.s-tvname')).toHaveText(name);
  await expect(page.locator('.s-tv img')).toHaveCount(0);
  await page.getByLabel('Sky').check();
  await expect(page.locator('.s-tvname')).toHaveCSS('color', 'rgb(156, 199, 232)');
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click();
  await expect(page).toHaveURL(/\/book\?plan=outing$/);
  await expect(page.getByLabel('What’s your outing called?')).toHaveValue(name);
  await next(page).click();
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(`zz-smoke-tv-${RUN}@example.com`);
  await page.getByLabel('Phone').fill('3095550100');
  await send(page).click();
  await expect(sent(page)).toBeVisible();
  const [lead] = await leads('tv');
  expect(lead.organization).toBe(name);
  expect(lead.notes).toContain('TV color: Sky');
  errs.check();
});

test('O2 two steps: only what the plan needs, the picks reach Chris, and they see what they sent', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/book?plan=outing');
  await expect(page.locator('.s-sum')).toContainText('Outing, $299');
  await next(page).click();
  await expect(page.locator('#organization-err')).toHaveText('Give your event a name so I know what to call it.');
  await expect(page.getByLabel('What’s your outing called?')).toBeFocused();
  await expect(page.getByLabel('Email')).toHaveCount(0);
  await page.getByLabel('What’s your outing called?').fill('zz Cup');
  await page.getByLabel(/^When is it/).fill('June 2027');
  await page.getByLabel(/^Course and town/).fill('zz Course, Town');
  await page.getByLabel(/^About how many teams/).fill('24');
  await page.getByLabel('Scramble').check();
  await page.getByLabel('Shotgun').check();
  await page.getByLabel(/We’re a nonprofit/).check();
  await expect(page.locator('main')).toContainText('$249 instead of $299');
  await page.getByLabel(/^EIN/).fill('123');
  await next(page).click();
  await expect(page.locator('#ein-err')).toBeVisible();
  await page.getByLabel(/^EIN/).fill('12-3456789');
  await next(page).click();
  await send(page).click();
  for (const k of ['name', 'email', 'phone']) await expect(page.locator(`#${k}-err`)).toBeVisible();
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(`zz-smoke-two-${RUN}@example.com`);
  await page.getByLabel('Phone').fill('3095550100');
  await page.getByLabel(/^Anything I should know/).fill('zz note');
  await send(page).click();
  await expect(sent(page)).toBeVisible();
  for (const text of ['zz Cup', 'June 2027', 'zz Course, Town', '24', 'Scramble, Shotgun', 'EIN 12-3456789', 'zz note']) await expect(page.locator('.s-kv')).toContainText(text);
  const [lead] = await leads('two');
  expect([lead.package, lead.organization, lead.event_date, lead.course, lead.teams, lead.format, lead.nonprofit, lead.ein, lead.phone, lead.notes])
    .toEqual(['Outing', 'zz Cup', 'June 2027', 'zz Course, Town', 24, 'Scramble, Shotgun', 1, '12-3456789', '3095550100', 'zz note']);
});

test('O3 Back goes to step 1 with everything still there; a link straight to step 2 starts at 1', async ({ page }) => {
  await page.goto('/book?plan=outing&step=2');
  await expect(page.getByText('Step 1 of 2')).toBeVisible();
  await page.goto('/book?plan=outing');
  await page.getByLabel('What’s your outing called?').fill('zz Cup');
  await next(page).click();
  await page.getByLabel('Your name').fill('zz Pat');
  await page.goBack();
  await expect(page.getByLabel('What’s your outing called?')).toHaveValue('zz Cup');
  await next(page).click();
  await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
  await page.getByRole('button', { name: 'Back to the event' }).click();
  await expect(page.getByLabel('What’s your outing called?')).toHaveValue('zz Cup');
});

test('O11 after a reload on step 2 they can type step 1 again, letter by letter', async ({ page }) => {
  for (const [plan, box] of [['outing', 'What\u2019s your outing called?'], ['season', 'Course name']]) {
    await page.goto(`/book?plan=${plan}`);
    await page.getByLabel(box).fill('zz First');
    await next(page).click();
    await expect(page.getByText('Step 2 of 2')).toBeVisible();
    await page.reload();
    await page.getByLabel(box).click();
    await page.keyboard.type('zz Bend', { delay: 30 });
    await expect(page.getByLabel(box)).toHaveValue('zz Bend');
    await expect(page.getByText('Step 1 of 2')).toBeVisible();
  }
});

test('O13 what they sent fits a small phone, however long', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto('/book?plan=unsure');
  await page.getByLabel('Your name').fill('W'.repeat(80));
  await page.getByLabel('Email').fill(`${'w'.repeat(100)}@example.com`);
  await send(page).click();
  await expect(sent(page)).toBeVisible();
  // Against the phone's own 360: a page that is too wide makes the window wider too.
  expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('main *')].map((e) => Math.ceil(e.getBoundingClientRect().right))))).toBeLessThanOrEqual(360);
});

test('O14 the color the board shows is the one that is sent, tapped or not', async ({ page }) => {
  let body;
  await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
  await page.goto('/outings');
  await page.getByLabel('What\u2019s your outing called?').fill('zz Cup');
  await expect(page.getByLabel('Gold')).toBeChecked();
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click();
  await next(page).click();
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(`zz-smoke-gold-${RUN}@example.com`);
  await page.getByLabel('Phone').fill('3095550100');
  await send(page).click();
  await expect(sent(page)).toBeVisible();
  expect(body.notes).toContain('TV color: Gold');
});

test('O12 a request the site didn\u2019t save never says "Got it"', async ({ page }) => {
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"duplicate":true}' }));
  await page.goto('/book?plan=unsure');
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(`zz-smoke-dup-${RUN}@example.com`);
  await send(page).click();
  await expect(page.getByRole('alert')).toContainText('wasn\u2019t saved');
  await expect(sent(page)).toHaveCount(0);
  await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
});

test('O4 no signal and a full site: it says so and keeps every word', async ({ page }) => {
  await page.goto('/book?plan=outing');
  await page.getByLabel('What’s your outing called?').fill('zz Cup');
  await next(page).click();
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(`zz-smoke-off-${RUN}@example.com`);
  await page.getByLabel('Phone').fill('3095550100');
  await page.context().setOffline(true);
  await send(page).click();
  await expect(page.getByRole('alert')).toContainText('No signal, so nothing was sent.');
  await page.context().setOffline(false);
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'We are getting a lot of requests right now. Please try again in a few minutes.' }) }), { times: 1 });
  await send(page).click();
  await expect(page.getByRole('alert')).toContainText('a lot of requests');
  // The answer lost on the way back: it may have arrived, so don't say it didn't.
  await page.route('**/api/public/lead', (r) => r.abort('connectionreset'), { times: 1 });
  await send(page).click();
  await expect(page.getByRole('alert')).toContainText('may have reached us');
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }), { times: 1 });
  await send(page).click();
  await expect(page.getByRole('alert')).toContainText('on our side');
  await expect(page.getByRole('alert')).not.toContainText('JSON');
  await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
  await expect(send(page)).toBeEnabled();
});

test('O5 changing the plan keeps what fits and asks for the rest', async ({ page }) => {
  await page.goto('/book?plan=crew');
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('.s-plans').getByRole('button', { name: /^Course Season/ }).click();
  await expect(page).toHaveURL(/plan=season$/);
  await expect(page.getByLabel('Course name')).toBeVisible();
  await page.getByLabel('Course name').fill('zz Muni');
  await next(page).click();
  await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
});

test('O6 a second booking from the same email is told how to get back in', async ({ page }) => {
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_note: 'repeat' }) }));
  await bookPlan(page, 'crew', 'again');
  await expect(page.getByRole('heading', { name: 'You may already have a group' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Get back to our round' })).toHaveAttribute('href', '/login');
});

for (const [from, to] of [
  ['/?plan=outing#book', '/book?plan=outing'], ['/?plan=trip', '/book?plan=trip'], ['/#book', '/book'],
  ['/?plan=season&utm_source=ig#book', '/book?plan=season&utm_source=ig'], ['/?plan=crew#groups', '/golf-groups'], ['/?utm_source=ig#pricing', '/pricing?utm_source=ig'], ['/#pricing', '/pricing'], ['/#trips', '/golf-trips'],
]) {
  test(`O7 ${from} opens ${to}`, async ({ page }) => {
    await page.goto(from);
    await expect(page.locator('h1')).toBeVisible();
    await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }).toBe(to);
  });
}

test('O8 who sent them still counts after the link has moved on', async ({ page }) => {
  let body;
  await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) }); });
  await bookPlan(page, 'unsure', 'ref', '/?ref=weaverridge&via=lb&plan=unsure#book');
  await expect(sent(page)).toBeVisible();
  expect([body.ref, body.via, body.package]).toEqual(['weaverridge', 'lb', 'Not sure yet']);
});

for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`O9 at ${w} wide nothing is cut off or too small to press`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const path of ['/outings', '/book', '/book?plan=outing', '/book?plan=season', '/book?plan=crew']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      if (path === '/outings') await page.getByLabel('What’s your outing called?').fill('Averyveryverylongwordwithoutanyspaces Memorial Invitational Scramble 2027');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
      expect(await unreadable(page), path).toEqual([]);
      const small = await page.evaluate(() => [...document.querySelectorAll('main button, main .s-b, main input:not(.s-hp):not([type=radio]):not([type=checkbox]), .s-chip, .s-ck, summary')]
        .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 90)));
      expect(small, path).toEqual([]);
    }
  });
}

test('O10 prices, links and words on the outings page', async ({ page, request }) => {
  await page.goto('/outings');
  const main = page.locator('main');
  for (const text of ['$299', '$249', '$499', '$449']) await expect(main).toContainText(text);
  await expect(main).not.toContainText(/peoria|money|ten minutes|bulk-import|most outings/i);
  for (const href of await main.locator('a[href^="/"]').evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute('href')))])) {
    await page.goto(href);
    await expect(page.locator('h1, h2').first(), href).toBeVisible();
    await expect(page.getByText(/can.t find that page/i), href).toHaveCount(0);
  }
  for (const [p, title] of [['/outings', 'Live scoring for golf outings'], ['/book', 'Book your outing, trip or season']]) {
    const html = await (await request.get(p)).text();
    expect(html).toContain(`<title>${title}`);
    expect(html).toContain(`<link rel="canonical" href="https://fairwayslive.com${p}"`);
  }
});
