// Test Guy's own cases for /outings and /book (FAIR-96). Made-up data only.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, call, watchErrors, seedOrg, cleanup } from './helpers.mjs';
import { visitor, spill, clipped, tinyText } from './tg-lib.mjs';
import { GROUP_PLANS } from '../../functions/_season.js';
import { seasonOption } from '../../functions/_pricing.js';

test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
test.afterAll(cleanup);
const mail = (tag) => `zz-tg-${tag}-${RUN}@example.com`;
const leads = async (tag) => { const r = await call('GET', '/owner/api/leads'); return (Array.isArray(r.data) ? r.data : r.data.leads).filter((l) => l.email === mail(tag)); };
const next = (page) => page.getByRole('button', { name: 'Next: how to reach you' });
const send = (page) => page.getByRole('button', { name: 'Send my request' });
const got = (page) => page.getByRole('heading', { name: /^Got it/ });
const eventName = (page) => page.getByLabel('What’s your outing called?');
async function who(page, tag) {
  await page.getByLabel('Your name').fill('zz Pat');
  await page.getByLabel('Email').fill(mail(tag));
  await page.getByLabel('Phone').fill('3095550100');
}
async function toStepTwo(page, tag, plan = 'outing') {
  await visitor(page);
  await page.goto(`/book?plan=${plan}`);
  await eventName(page).fill('zz Cup');
  await next(page).click();
  await who(page, tag);
}
const PRICE = { foursome: GROUP_PLANS.foursome.price, crew: GROUP_PLANS.crew.price, league: GROUP_PLANS.league.price, trip: GROUP_PLANS.trip.price, outing: GROUP_PLANS.outing.price, outing_onsite: GROUP_PLANS.outing_onsite.price };
const NAME = { foursome: 'Foursome', crew: 'Crew', league: 'League', trip: 'Trip pass', outing: 'Outing', outing_onsite: 'Outing + On-site', season: 'Course Season', unsure: 'Not sure yet' };

for (const id of Object.keys(NAME)) test(`C1 old link with ${id}: same plan, the server's price, extras kept, Back leaves`, async ({ page }) => {
  await page.goto('/privacy');
  for (const [from, to] of [[`/?plan=${id}#book`, `/book?plan=${id}`], [`/?ref=weaverridge&via=lb&plan=${id}&utm_source=ig#book`, `/book?plan=${id}&utm_source=ig`], [`/?plan=${id}`, `/book?plan=${id}`]]) {
    await page.goto(from);
    await expect(page.locator('.s-sum b')).toContainText(NAME[id]);
    await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }).toBe(to);
    const line = await page.locator('.s-sum b').innerText();
    if (PRICE[id]) expect(line).toBe(`${NAME[id]}, $${PRICE[id]}`);
    if (id === 'season') expect(line).toBe(`Course Season, ${seasonOption().price}`);
  }
  for (let i = 0; i < 3; i++) await page.goBack();
  await expect(page).toHaveURL(/\/privacy$/);
});

for (const id of ['league', 'outing', 'outing_onsite', 'season', 'unsure']) test(`C2 ${id} from an old link is really booked: right plan, everything typed, who sent them`, async ({ page }) => {
  const errs = watchErrors(page);
  await visitor(page);
  const org = await seedOrg('tgref');
  await page.goto(`/?plan=${id}&ref=${org.slug}&via=lb#book`);
  const typed = {};
  for (let step = 1; step <= 2; step++) {
    for (const box of await page.locator('form.s-form .s-f').all()) {
      const input = box.locator('input, textarea'); const k = await input.getAttribute('id');
      const v = { email: mail(`c2${id.replace('_', '')}`), phone: '(309) 555-0100', teams: '24' }[k] || `zz ${k} José & “Co” 🏌️`.slice(0, 38);
      typed[k] = v; await input.fill(v);
    }
    const b = page.locator('form.s-form button[type="submit"]'); const more = /^Next/.test(await b.innerText());
    await b.click(); if (!more) break;
    await page.getByRole('heading', { name: 'Where do I reach you?' }).waitFor();
  }
  await expect(got(page)).toBeVisible();
  const mine = await leads(`c2${id.replace('_', '')}`);
  expect(mine).toHaveLength(1);
  const lead = mine[0];
  expect(lead.package).toBe({ league: 'Group: League', season: 'Course Season', unsure: 'Not sure yet' }[id] || NAME[id]);
  for (const [k, v] of Object.entries(typed)) { expect.soft(String(lead[k]), k).toBe(v); await expect.soft(page.locator('.s-kv')).toContainText(v); }
  expect.soft([lead.ref_org_slug || lead.ref_org, lead.ref_via].join()).toMatch(new RegExp(`(${org.slug}|${org.id}).*lb`));
  if (id === 'season') { expect(lead.founding).toBe(1); await expect(page.locator('main')).toContainText('$995'); }
  errs.check();
});

for (const [plan, box, h] of [['outing', 'What’s your outing called?', 'Tell me about the event'], ['season', 'Course name', 'Tell me about the course']]) test(`C3 ${plan}: the page reloads on step 2 (a phone does that by itself), then they type again: step 1 stays until Next`, async ({ page }) => {
  await page.goto(`/book?plan=${plan}`);
  await page.getByLabel(box).fill('zz First');
  await next(page).click();
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Step 1 of 2')).toBeVisible();
  await page.getByLabel(box).click();
  await page.keyboard.type('Riverbend', { delay: 40 });
  await page.waitForTimeout(300);
  console.log(`TG C3 ${plan}: heading now "${await page.locator('h1').innerText()}"`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(h);
  await expect(page.getByLabel(box)).toHaveValue('Riverbend');
});

test('C4 a double tap and Enter send one booking', async ({ page }) => {
  await toStepTwo(page, 'c4');
  await page.route('**/api/public/lead', async (r) => { await new Promise((f) => setTimeout(f, 500)); await r.fallback(); });
  await send(page).dblclick();
  await page.getByLabel('Phone').press('Enter').catch(() => {});
  await expect(got(page)).toBeVisible();
  expect(await leads('c4')).toHaveLength(1);
});

test('C5 the booking lands but its answer is lost: the words are true', async ({ page }) => {
  await toStepTwo(page, 'c5');
  let status = 0;
  await page.route('**/api/public/lead', async (r) => { const a = await r.fetch({ headers: { ...r.request().headers(), 'cf-connecting-ip': '198.18.7.7' } }); status = a.status(); await r.abort('connectionreset'); }, { times: 1 });
  await send(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  const words = await page.getByRole('alert').innerText();
  await send(page).click();
  await expect(got(page)).toBeVisible();
  console.log('TG C5 server said', status, '; page said:', words, '; bookings now:', (await leads('c5')).length);
  expect(status).toBe(201);
  expect(words).not.toContain('nothing was sent');
});

test('C6 (note) a Crew booking whose answer is lost: what the second tap shows', async ({ page }) => {
  await visitor(page);
  await page.goto('/book?plan=crew');
  await page.getByLabel('What’s your group called?').fill('zz Crew'); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('c6'));
  await page.route('**/api/public/lead', async (r) => { await r.fetch({ headers: { ...r.request().headers(), 'cf-connecting-ip': '198.18.7.8' } }); await r.abort('connectionreset'); }, { times: 1 });
  const b = page.getByRole('button', { name: 'Book it and play' });
  await b.click(); await expect(page.getByRole('alert')).toBeVisible();
  await b.click(); await page.waitForTimeout(1500);
  console.log('TG C6 second tap:', page.url().replace(/^.*8788/, ''), '|', await page.locator('h1').innerText(), '|', (await page.locator('main').innerText()).slice(0, 260).replace(/\n/g, ' '));
});

test('C7 four bookings in ten minutes from one organizer: none is dropped behind a "Got it"', async ({ page }) => {
  for (let i = 1; i <= 4; i++) {
    await visitor(page);
    await page.goto('about:blank'); await page.goto('/book?plan=unsure');
    await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('c7'));
    await page.getByLabel(/^What are you trying to do/).fill(`zz event ${i}`);
    await send(page).click();
    await page.waitForTimeout(500);
    console.log(`TG C7 booking ${i}:`, await page.locator('h1').innerText(), '; saved:', (await leads('c7')).length);
  }
  const saved = (await leads('c7')).length; const said = await got(page).isVisible();
  expect(said && saved < 4, 'says Got it for a booking that was not saved').toBe(false);
});

test('C8 nothing typed is lost: plan changed and back, step 2 and back, the Terms and back', async ({ page }) => {
  await page.goto('/outings');
  await page.getByLabel('What’s your outing called?').fill('zz Cup'); await page.getByLabel('Coral').check();
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click();
  await page.getByLabel(/^When is it/).fill('June 2027'); await page.getByLabel(/^About how many/).fill('24'); await page.getByLabel('Best ball').check(); await page.getByLabel('Tee times').check();
  await next(page).click();
  await who(page, 'c8'); await page.getByLabel(/^Anything I should know/).fill('zz note');
  await page.getByRole('main').getByRole('link', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/terms$/); await page.goBack();
  await expect(page.getByLabel('Your name')).toHaveValue('zz Pat');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('.s-plans').getByRole('button', { name: /^Outing \+ On-site/ }).click();
  await expect(page.getByText('Step 1 of 2')).toBeVisible();
  await next(page).click();
  await expect(page.locator('#course-err')).toBeVisible();
  await page.getByLabel(/^Course and town/).fill('zz Muni, Town');
  await next(page).click();
  let body; await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
  await send(page).click(); await expect(got(page)).toBeVisible();
  expect(body).toMatchObject({ package: 'Outing + On-site', organization: 'zz Cup', event_date: 'June 2027', teams: '24', format: 'Best ball, Tee times', course: 'zz Muni, Town', name: 'zz Pat', phone: '3095550100' });
  expect(body.notes).toBe('zz note\nTV color: Coral');
});

test('C9 the longest note and the color both reach Chris whole', async ({ page }) => {
  await visitor(page);
  await page.goto('/outings');
  await page.getByLabel('What’s your outing called?').fill('zz Cup'); await page.getByLabel('Mint').check();
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click();
  await next(page).click(); await who(page, 'c9');
  await page.getByLabel(/^Anything I should know/).fill('n'.repeat(1890) + 'THE END');
  await send(page).click(); await expect(got(page)).toBeVisible();
  const [lead] = await leads('c9');
  expect(lead.notes).toContain('THE END'); expect(lead.notes).toContain('TV color: Mint');
});

test('C10 after "Got it": Back, Forward and reload never send again', async ({ page }) => {
  await toStepTwo(page, 'c10');
  await send(page).click(); await expect(got(page)).toBeVisible();
  await page.goBack(); await page.waitForTimeout(400);
  console.log('TG C10 after Back:', await page.locator('h1').innerText());
  await page.goForward(); await page.reload(); await page.waitForTimeout(400);
  console.log('TG C10 after reload:', await page.locator('h1').innerText());
  expect(await leads('c10')).toHaveLength(1);
});

for (const w of [360, 412]) test(`C11 at ${w} wide with the longest words nothing spills, in every state`, async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: w, height: w === 360 ? 740 : 839 });
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
  const W = 'W'.repeat(80);
  await page.goto('/outings');
  await page.getByLabel('What’s your outing called?').fill(W);
  for (const s of await page.locator('summary').all()) await s.click();
  expect.soft(await spill(page), 'outings').toEqual([]); expect.soft(await clipped(page), 'outings cut').toEqual([]); expect.soft(await tinyText(page)).toEqual([]);
  const over = await page.evaluate(async () => { window.scrollTo(0, 1e6); await new Promise((f) => setTimeout(f, 200)); const b = document.querySelector('.s-bar').getBoundingClientRect(); return document.querySelector('.s-foot').getBoundingClientRect().bottom - b.top; });
  expect.soft(over, 'the bar covers the end of the footer').toBeLessThanOrEqual(1);
  await page.locator('main').getByRole('link', { name: 'Ask for our date' }).first().click();
  await page.getByLabel(/We’re a nonprofit/).check(); await page.getByLabel(/^EIN/).fill('1');
  await page.getByLabel(/^Course and town/).fill(W);
  await next(page).click(); await expect(page.locator('#ein-err')).toBeVisible();
  await page.getByRole('button', { name: 'Change' }).click();
  expect.soft(await spill(page), 'step 1, errors, plans open').toEqual([]); expect.soft(await tinyText(page)).toEqual([]);
  await page.getByLabel(/^EIN/).fill('12-3456789'); await next(page).click();
  await send(page).click();
  expect.soft(await spill(page), 'step 2 errors').toEqual([]); expect.soft(await tinyText(page)).toEqual([]);
  await page.getByLabel('Your name').fill('M'.repeat(120)); await page.getByLabel('Email').fill(`${'w'.repeat(120)}@${'m'.repeat(20)}.com`); await page.getByLabel('Phone').fill('5'.repeat(40)); await page.getByLabel(/^Anything I should know/).fill('W'.repeat(300));
  await send(page).click(); await expect(got(page)).toBeVisible();
  expect.soft(await spill(page), 'what you sent').toEqual([]);
});

test('C12 storage switched off: Crew still gets from booking to its own start page', async ({ page }) => {
  await visitor(page);
  await page.addInitScript(() => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('no', 'SecurityError'); } }); });
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'crew' }) }));
  await page.goto('/book?plan=crew');
  await page.getByLabel('What’s your group called?').fill('zz Crew'); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('c12'));
  await page.getByRole('button', { name: 'Book it and play' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You’re in');
  await expect(page.getByText('Up to 16 on your Crew')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('your group can play now')).toBeVisible();
});

test('C13 a trip booking asks for the names, not for a league, and lands on trip words', async ({ page }) => {
  await visitor(page);
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'trip' }) }));
  await page.goto('/?plan=trip#book');
  await page.getByLabel('What’s the trip called?').fill('zz Trip'); await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('c13'));
  await expect(page.locator('main')).toContainText('one invoice for the trip'); await expect(page.locator('main')).not.toContainText(/season/i);
  await page.getByRole('button', { name: 'Book it and play' }).click();
  await expect(page.locator('main')).toContainText('one invoice for the trip');
});

for (const [w, email] of [[360, 'membership@riverbendgolfandcountryclub.org'], [412, 'christopher.montgomery@riverbendgolfclub.com'], [360, 'pat@riverbend.org']]) test(`C14 at ${w} wide the "Got it" page fits ${email}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 740 });
  await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto('/book?plan=outing');
  await eventName(page).fill('zz Cup'); await next(page).click();
  await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(email); await page.getByLabel('Phone').fill('3095550100');
  await send(page).click(); await expect(got(page)).toBeVisible();
  expect(await spill(page)).toEqual([]);
});
