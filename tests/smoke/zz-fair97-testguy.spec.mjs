// FAIR-97, Test Guy: cases the builder's file leaves out. Made-up data only.
// CASE lines print what the page showed, so the fix and the live code can be compared.
import { test, expect } from '@playwright/test';
import { call, testIp, checkServer, watchErrors, siteHeader } from './helpers.mjs';

const TAG = `tg${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const EMAIL = (id) => `zz-smoke-${id}-${TAG}@example.com`;
const NAME = (id) => `zz-smoke ${id} ${TAG}`;
const say = (id, what) => console.log(`CASE ${id}: ${what}`);
test.beforeAll(checkServer);

const form = (page) => page.locator('form.lp-book-form');
const formBox = (page) => form(page).getByLabel(/We're a nonprofit or park district/);
async function start(page, plan) {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto(`/?plan=${plan}#book`);
  await expect(form(page).locator(`input[name="plan"][value="${plan}"]`)).toBeChecked();
}
const pick = (page, plan) => form(page).locator('label.lp-plan-opt', { has: page.locator(`input[value="${plan}"]`) }).click();
async function send(page, id) {
  const req = form(page).locator('input[required]');
  for (let i = 0; i < await req.count(); i++) {
    const type = (await req.nth(i).getAttribute('type')) || 'text';
    await req.nth(i).fill(type === 'email' ? EMAIL(id) : { tel: '3095550100', date: '2027-05-15', number: '12' }[type] || NAME(id));
  }
  await form(page).getByRole('button', { name: 'Get started' }).click();
  await expect(page.locator('.lp-book-done')).toBeVisible({ timeout: 15000 });
}
const saved = async (id) => (await call('GET', '/owner/api/leads')).data.find((l) => l.email === EMAIL(id));

// One booking's own row on the owner page.
const row = (page, id) => page.locator('div[style*="border-top"]', { has: page.getByRole('link', { name: EMAIL(id), exact: true }) }).last();
async function open(page, id) {
  await page.goto('/owner');
  await row(page, id).getByRole('button', { name: 'Approve and set up' }).click();
  return row(page, id);
}
const np = (r) => r.getByRole('checkbox', { name: /Nonprofit price/ });
const fo = (r) => r.getByRole('checkbox', { name: /Founding course rate/ });
const inv = (r) => r.getByText(/^Invoice to send:/);
async function approve(page, r) {
  await r.getByRole('checkbox', { name: /Email the welcome/ }).uncheck();
  const [q] = await Promise.all([
    page.waitForRequest((x) => /\/leads\/[^/]+\/approve$/.test(x.url())),
    r.getByRole('button', { name: 'Approve', exact: true }).click(),
  ]);
  await expect(r.getByText(/^Account ready:/)).toBeVisible({ timeout: 15000 });
  return q.postDataJSON();
}

test('T1 tick on Outing, switch to On-site: the tick follows, $449, saved and sent', async ({ page }) => {
  const errs = watchErrors(page);
  await start(page, 'outing');
  await formBox(page).check();
  await pick(page, 'outing_onsite');
  await expect(formBox(page)).toBeChecked();
  await expect(form(page).locator('.lp-book-nonprofit')).toContainText('$449 instead of $499');
  await send(page, 't1');
  expect(Number((await saved('t1')).nonprofit)).toBe(1);
  const r = await open(page, 't1');
  await expect(np(r)).toBeChecked();
  await expect(inv(r)).toHaveText('Invoice to send: $449 (Outing + On-site)');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  say('T1', `page wider than the phone by ${over}px`);
  await r.screenshot({ path: 'test-results/keep/t1-approve.png' });
  const body = await approve(page, r);
  expect(body.nonprofit).toBe(true);
  await expect(inv(r)).toHaveText('Invoice to send: $449.');
  await r.screenshot({ path: 'test-results/keep/t1-done.png' });
  const lead = await saved('t1');
  const org = (await call('GET', '/owner/api/orgs')).data.find((o) => o.id === lead.org_id);
  expect(lead.status).toBe('booked');
  expect(org.group_plan).toBe('outing_onsite');
  // After a reload the booking can't be approved again, and what does it say?
  await page.reload();
  await expect(row(page, 't1').getByRole('link', { name: 'Open account' })).toBeVisible();
  await expect(row(page, 't1').getByRole('button', { name: 'Approve and set up' })).toHaveCount(0);
  say('T1', `price shown after a reload: ${await inv(row(page, 't1')).count() ? 'yes' : 'no'}; nonprofit chip: ${await row(page, 't1').getByText(/^Nonprofit, /).count() ? 'yes' : 'no'}`);
  errs.check();
});

test('T2 tick, then untick before sending: full price', async ({ page }) => {
  await start(page, 'outing');
  await formBox(page).check();
  await formBox(page).uncheck();
  await send(page, 't2');
  expect(Number((await saved('t2')).nonprofit)).toBe(0);
  const r = await open(page, 't2');
  await expect(np(r)).not.toBeChecked();
  await expect(inv(r)).toHaveText('Invoice to send: $299 (Outing)');
});

for (const [plan, name, price] of [['foursome', 'Foursome', '$29'], ['crew', 'Crew', '$79'], ['league', 'League', '$149'], ['trip', 'Trip pass', '$99'], ['unsure', null, null]]) {
  test(`T3 ${plan}: ticked on Outing then switched; no nonprofit price here`, async ({ page }) => {
    await start(page, 'outing');
    await formBox(page).check();
    await pick(page, plan);
    await expect(formBox(page)).toHaveCount(0);
    await send(page, `t3${plan}`);
    expect(Number((await saved(`t3${plan}`)).nonprofit)).toBe(0);
    const r = await open(page, `t3${plan}`);
    await expect(np(r)).not.toBeChecked();
    if (!price) { await expect(inv(r)).toHaveCount(0); return; }
    await expect(inv(r)).toHaveText(`Invoice to send: ${price} (${name})`);
    await np(r).check();
    await expect(inv(r)).toHaveText(`Invoice to send: ${price} (${name})`);
    await approve(page, r);
    await expect(inv(r)).toHaveText(`Invoice to send: ${price}.`);
  });
}

test('T4 Course Season, nonprofit: every mix of the two boxes', async ({ page }) => {
  await start(page, 'season');
  await formBox(page).check();
  await send(page, 't4');
  const r = await open(page, 't4');
  await expect(np(r)).toBeChecked();
  await expect(fo(r)).toBeChecked();
  for (const [f, n, want] of [[true, true, '$995'], [true, false, '$995'], [false, false, '$1,500'], [false, true, '$1,200']]) {
    await fo(r).setChecked(f);
    await np(r).setChecked(n);
    await expect(inv(r)).toHaveText(`Invoice to send: ${want} (Course Season)`);
  }
  const body = await approve(page, r);
  expect([body.nonprofit, body.founding]).toEqual([true, false]);
  await expect(inv(r)).toHaveText('Invoice to send: $1,200.');
});

test('T5 Course Season, regular: $995 founding, $1,500 without', async ({ page }) => {
  await start(page, 'season');
  await send(page, 't5');
  const r = await open(page, 't5');
  await expect(np(r)).not.toBeChecked();
  await expect(inv(r)).toHaveText('Invoice to send: $995 (Course Season)');
  await fo(r).uncheck();
  await expect(inv(r)).toHaveText('Invoice to send: $1,500 (Course Season)');
});

test('T6 older bookings: no answer, null, 0 and text; and a season booked after March 1', async ({ page }) => {
  await start(page, 'outing');
  await formBox(page).check();
  await send(page, 't6');
  let change = (l) => l;
  await page.route('**/owner/api/leads', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const list = await res.json();
    await route.fulfill({ response: res, json: list.map((l) => (l.email === EMAIL('t6') ? change({ ...l }) : l)) });
  });
  for (const [what, fn, ticked, price] of [
    ['no such field', (l) => { delete l.nonprofit; return l; }, false, '$299 (Outing)'],
    ['null', (l) => ({ ...l, nonprofit: null }), false, '$299 (Outing)'],
    ['0', (l) => ({ ...l, nonprofit: 0 }), false, '$299 (Outing)'],
    ['text 1', (l) => ({ ...l, nonprofit: '1' }), true, '$249 (Outing)'],
    ['marked, but a plan with no nonprofit price', (l) => ({ ...l, package: 'Group: Crew' }), false, '$79 (Crew)'],
    ['season after March 1', (l) => ({ ...l, package: 'Course Season', created_at: '2027-04-05T15:00:00.000Z' }), true, '$1,200 (Course Season)'],
  ]) {
    change = fn;
    const r = await open(page, 't6');
    await expect(np(r), what).toBeChecked({ checked: ticked });
    await expect(inv(r), what).toHaveText(`Invoice to send: ${price}`);
  }
});

test('T7 a refused approve, a cancel and a status change keep the boxes; a double tap makes one account', async ({ page }) => {
  await start(page, 'outing');
  await formBox(page).check();
  await send(page, 't7');
  const r = await open(page, 't7');
  const addr = r.getByLabel('Web address');
  const taken = (await call('GET', '/owner/api/orgs')).data[0].slug;
  const good = await addr.inputValue();
  await addr.fill(taken);
  await r.getByRole('checkbox', { name: /Email the welcome/ }).uncheck();
  await r.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(r.getByText(/already uses that web address/)).toBeVisible();
  await expect(np(r)).toBeChecked();
  await expect(inv(r)).toHaveText('Invoice to send: $249 (Outing)');
  await r.locator('select').last().selectOption('contacted');
  await expect(np(r)).toBeChecked();
  await r.getByRole('button', { name: 'Cancel', exact: true }).click();
  await r.getByRole('button', { name: 'Approve and set up' }).click();
  await expect(np(r)).toBeChecked();
  await addr.fill(good);
  await r.getByRole('button', { name: 'Approve', exact: true }).dblclick();
  await expect(r.getByText(/^Account ready:/)).toBeVisible({ timeout: 15000 });
  await expect(inv(r)).toHaveText('Invoice to send: $249.');
  const orgs = (await call('GET', '/owner/api/orgs')).data.filter((o) => o.slug === good);
  expect(orgs.length).toBe(1);
});

test('T8 a nonprofit and a regular booking open side by side do not mix', async ({ page, browser }) => {
  await start(page, 'outing');
  await formBox(page).check();
  await send(page, 't8np');
  const other = await browser.newPage();
  await start(other, 'outing');
  await send(other, 't8full');
  await other.close();
  const a = await open(page, 't8np');
  const b = row(page, 't8full');
  await b.getByRole('button', { name: 'Approve and set up' }).click();
  await expect(inv(a)).toHaveText('Invoice to send: $249 (Outing)');
  await expect(inv(b)).toHaveText('Invoice to send: $299 (Outing)');
  await np(a).uncheck();
  await expect(np(b)).not.toBeChecked();
  await np(b).check();
  await expect(inv(a)).toHaveText('Invoice to send: $299 (Outing)');
  await expect(inv(b)).toHaveText('Invoice to send: $249 (Outing)');
});

// Not a pass or fail: what the panel says when the plan is changed by hand.
for (const [from, to, id] of [['outing', 'outing_onsite', 't9a'], ['outing_onsite', 'outing', 't9b'], ['outing', 'crew', 't9c'], ['unsure', 'outing', 't9d']]) {
  test(`T9 plan changed in the panel, booked ${from}, set to ${to}: record what it says`, async ({ page }) => {
    await start(page, from);
    await send(page, id);
    const r = await open(page, id);
    await r.locator('label', { hasText: /^Plan/ }).locator('select').selectOption(to);
    const before = await inv(r).count() ? await inv(r).innerText() : 'no invoice line';
    if (id === 't9a') await r.screenshot({ path: 'test-results/keep/t9-before.png' });
    await approve(page, r);
    const after = await inv(r).count() ? await inv(r).innerText() : 'no invoice line';
    const ready = await r.getByText(/^Account ready:/).innerText();
    if (id === 't9a') await r.screenshot({ path: 'test-results/keep/t9-after.png' });
    say('T9', `booked ${from}, set to ${to} | panel: ${before} | after: ${after} | ${ready.replace(TAG, '')}`);
  });
}
