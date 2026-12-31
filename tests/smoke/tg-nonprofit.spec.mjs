// Test Guy: a nonprofit's answer, from the booking to the owner's approval. Made-up data only.
import { test, expect } from '@playwright/test';
import { RUN, checkServer, call, must } from './helpers.mjs';
import { visitor, HAS } from './tg-lib.mjs';
test.use({ actionTimeout: 12000 });
test.beforeAll(checkServer);
const mail = (t) => `zz-tg-${t}-${RUN}@example.com`;
const lead = async (t) => { const r = await call('GET', '/owner/api/leads'); const all = (Array.isArray(r.data) ? r.data : r.data.leads).filter((l) => l.email === mail(t)); expect(all).toHaveLength(1); return all[0]; };
const tick = (page) => page.getByRole('checkbox', { name: /nonprofit or park district/ });
const change = async (page, name) => { await page.getByRole('button', { name: 'Change' }).click(); await page.locator('.s-plans').getByRole('button', { name }).click(); };
async function finish(page, t) {
  await page.getByRole('button', { name: 'Next: how to reach you' }).click();
  await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail(t)); await page.getByLabel('Phone').fill('3095550100');
  await page.getByRole('button', { name: 'Send my request' }).click();
  await expect(page.getByRole('heading', { name: /^Got it/ })).toBeVisible();
}
async function owner(page, t) {
  await page.goto('/owner');
  const card = page.locator('div', { has: page.getByRole('link', { name: mail(t), exact: true }) }).filter({ has: page.getByRole('button', { name: 'Approve and set up' }) }).last();
  await card.getByRole('button', { name: 'Approve and set up' }).click();
  return [page.getByRole('checkbox', { name: /Nonprofit price/ }), page.getByText(/^Invoice to send:/)];
}
test.describe('from /book', () => {
  test.skip(!HAS.C, 'no /book yet');
  test('N1 ticked on Outing, plan changed to On-site, the Terms and back: still ticked, $449 all the way', async ({ page }) => {
    await visitor(page); await page.goto('/?plan=outing#book');
    await page.getByLabel('What’s your outing called?').fill('zz Charity'); await tick(page).check(); await page.getByLabel(/EIN/).fill('123456789');
    await change(page, /^Outing \+ On-site/);
    await expect(tick(page)).toBeChecked(); await expect(page.locator('label', { has: tick(page) })).toContainText('$449');
    await page.getByLabel(/^Course and town/).fill('zz Muni');
    await page.getByRole('button', { name: 'Next: how to reach you' }).click(); // the Terms link is on step 2
    await page.getByRole('main').getByRole('link', { name: 'Terms' }).click(); await expect(page).toHaveURL(/\/terms$/); await page.goBack();
    await expect(page.getByText('Step 2 of 2')).toBeVisible(); await page.goBack();
    await expect(tick(page)).toBeChecked(); await expect(page.getByLabel(/EIN/)).toHaveValue('123456789');
    await finish(page, 'n1'); await expect(page.locator('.s-kv')).toContainText('Yes, EIN');
    const l = await lead('n1'); console.log('TG N1 saved:', l.package, l.nonprofit, l.ein);
    expect([l.package, l.nonprofit]).toEqual(['Outing + On-site', 1]); expect(String(l.ein).replace('-', '')).toBe('123456789');
    const [box, line] = await owner(page, 'n1'); await expect(box).toBeChecked(); await expect(line).toHaveText('Invoice to send: $449 (Outing + On-site)');
  });
  test('N2 ticked, then taken off again: full price; nothing about it is sent', async ({ page }) => {
    await visitor(page); await page.goto('/book?plan=outing'); await page.getByLabel('What’s your outing called?').fill('zz Cup');
    await tick(page).check(); await page.getByLabel(/EIN/).fill('12-3456789'); await tick(page).uncheck();
    await finish(page, 'n2'); const l = await lead('n2'); expect([l.nonprofit, l.ein]).toEqual([0, null]); await expect(page.locator('.s-kv')).not.toContainText('Nonprofit');
    const [box, line] = await owner(page, 'n2'); await expect(box).not.toBeChecked(); await expect(line).toHaveText('Invoice to send: $299 (Outing)');
  });
  test('N3 ticked on an outing, then a group plan: no nonprofit price is promised or sent', async ({ page }) => {
    let body; await page.route('**/api/public/lead', (r) => { body = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); });
    await page.goto('/book?plan=outing'); await tick(page).check(); await change(page, /^League/);
    await expect(tick(page)).toHaveCount(0); await expect(page.locator('main')).not.toContainText(/nonprofit/i);
    await page.getByLabel(/called\?/).fill('zz League'); const b = page.locator('form.s-form button[type="submit"]');
    if (await page.getByLabel('Your name').count()) { await page.getByLabel('Your name').fill('zz Pat'); await page.getByLabel('Email').fill(mail('n3')); }
    await b.click(); await expect.poll(() => body?.package).toBe('Group: League'); expect(body.nonprofit || false).toBe(false);
  });
  test('N4 Course Season: today it says the founding price is lower, from March 2 it says $1,200', async ({ page }) => {
    for (const [when, words] of [['2027-02-28T12:00:00-06:00', /\$995 is lower than the nonprofit rate/], ['2027-03-02T00:10:00-06:00', /\$1,200/]]) {
      await page.clock.setFixedTime(new Date(when)); await page.goto('about:blank'); await page.goto('/book?plan=season');
      await expect(page.locator('label', { has: tick(page) })).toContainText(words);
    }
  });
});
test('N5 approved with no choice sent: the booking’s own answer sets the price; the owner’s choice wins', async () => {
  for (const [pkg, np, sent, want] of [['Outing', true, undefined, 249], ['Outing + On-site', true, undefined, 449], ['Course Season', true, undefined, 1200], ['Outing', false, undefined, 299], ['Outing', true, false, 299], ['Outing', false, true, 249]]) {
    const t = `n5${pkg.replace(/\W/g, '')}${np ? 1 : 0}${sent === undefined ? 'x' : sent ? 1 : 0}`;
    const r = await call('POST', '/api/public/lead', { headers: { 'CF-Connecting-IP': `198.18.9.${Math.floor(Math.random() * 250) + 1}`, Origin: 'http://127.0.0.1:8788' }, body: { name: 'zz Pat', email: mail(t), phone: '3095550100', organization: `zz ${t} ${RUN}`, course: 'zz Muni', package: pkg, nonprofit: np } });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    const l = await lead(t);
    const a = await must('POST', `/owner/api/leads/${l.id}/approve`, { body: { name: `zz ${t} ${RUN}`, slug: `zz-smoke-${t}-${RUN}`.toLowerCase(), send_email: false, ...(sent === undefined ? {} : { nonprofit: sent }) } });
    expect.soft(a.invoice, t).toBe(want);
  }
});
