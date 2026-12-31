// FL-97: a nonprofit books on the home page and says so. When the owner
// presses "Approve and set up", the nonprofit box is already ticked and the
// invoice line shows the price the booking form promised. Made-up data only;
// nothing is emailed (the local server has no mail Worker binding).
import { test, expect } from '@playwright/test';
import { testIp, checkServer, watchErrors, siteHeader } from './helpers.mjs';
import { NONPROFIT_LINE, foundingOpen } from '../../functions/_pricing.js';

// Its own tag, not RUN: booking.spec.mjs counts the bookings that carry RUN.
const TAG = `np${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const EMAIL = (id) => `zz-smoke-${id}-${TAG}@example.com`;
const VALUES = { tel: '3095550100', date: '2027-05-15', number: '12' };

test.beforeAll(checkServer);

async function fillAndSend(form, page, id) {
  const required = form.locator('input[required]');
  for (let i = 0; i < await required.count(); i++) {
    const input = required.nth(i);
    const type = (await input.getAttribute('type')) || 'text';
    await input.fill(type === 'email' ? EMAIL(id) : VALUES[type] || `zz-smoke ${id} ${TAG}`);
  }
  await form.getByRole('button', { name: 'Get started' }).click();
  await expect(page.locator('.lp-book-done')).toBeVisible({ timeout: 15000 });
}

// Books a plan the way a buyer does. Returns the two prices the form showed:
// "($249 instead of $299)" gives ['$249', '$299'].
async function book(page, plan, id, { nonprofit = false, ein = '' } = {}) {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto(`/?plan=${plan}#book`);
  const form = page.locator('form.lp-book-form');
  await expect(form.locator(`input[name="plan"][value="${plan}"]`)).toBeChecked();
  const box = form.getByLabel(/We're a nonprofit or park district/);
  const promised = (await form.locator('.lp-book-nonprofit').innerText()).match(/\$[\d,]+/g);
  if (nonprofit) {
    await box.check();
    if (ein) await form.getByLabel(/EIN/).fill(ein);
  }
  await fillAndSend(form, page, id);
  return promised;
}

// The booking on the owner's page, with its Approve panel open.
async function openApprove(page, id) {
  await page.goto('/owner');
  const card = page.locator('div', { has: page.getByRole('link', { name: EMAIL(id), exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Approve and set up' }) }).last();
  await card.getByRole('button', { name: 'Approve and set up' }).click();
  return page.locator('body');
}
const npBox = (p) => p.getByRole('checkbox', { name: /Nonprofit price/ });
const foundingBox = (p) => p.getByRole('checkbox', { name: /Founding course rate/ });
const invoice = (p) => p.getByText(/^Invoice to send:/);

async function approve(panel) {
  await panel.getByRole('checkbox', { name: /Email the welcome/ }).uncheck();
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.getByText(/^Account ready:/)).toBeVisible({ timeout: 15000 });
}

for (const [plan, name, low, full] of [
  ['outing', 'Outing', '$249', '$299'],
  ['outing_onsite', 'Outing + On-site', '$449', '$499'],
]) {
  test(`${name}: a nonprofit booking opens Approve at ${low}, and is set up at ${low}`, async ({ page }) => {
    const errs = watchErrors(page);
    const promised = await book(page, plan, `${plan}-np`, { nonprofit: true, ein: '12-3456789' });
    expect(promised, 'what the booking form promises').toEqual([low, full]);
    const panel = await openApprove(page, `${plan}-np`);
    await expect(npBox(panel)).toBeChecked();
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${low} (${name})`);
    // By hand, both ways.
    await npBox(panel).uncheck();
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${full} (${name})`);
    await npBox(panel).check();
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${low} (${name})`);
    await approve(panel);
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${low}.`);
    errs.check();
  });

  test(`${name}: any other booking opens at ${full}; a box ticked by hand counts`, async ({ page }) => {
    await book(page, plan, `${plan}-full`);
    const panel = await openApprove(page, `${plan}-full`);
    await expect(npBox(panel)).not.toBeChecked();
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${full} (${name})`);
    await npBox(panel).check();
    await approve(panel);
    await expect(invoice(panel)).toHaveText(`Invoice to send: ${low}.`);
  });
}

test('a nonprofit box the owner unticks stays unticked: the full price is set up', async ({ page }) => {
  await book(page, 'outing', 'outing-unticked', { nonprofit: true });
  const panel = await openApprove(page, 'outing-unticked');
  await npBox(panel).uncheck();
  // Cancel and open again: what the owner chose is still there.
  await panel.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await openApproveAgain(page, 'outing-unticked');
  await expect(npBox(panel)).not.toBeChecked();
  await approve(panel);
  await expect(invoice(panel)).toHaveText('Invoice to send: $299.');
});

async function openApproveAgain(page, id) {
  const card = page.locator('div', { has: page.getByRole('link', { name: EMAIL(id), exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Approve and set up' }) }).last();
  await card.getByRole('button', { name: 'Approve and set up' }).click();
}

test('Course Season: the founding rate wins while it is open, then the nonprofit price', async ({ page }) => {
  await book(page, 'season', 'season-np', { nonprofit: true });
  const panel = await openApprove(page, 'season-np');
  await expect(npBox(panel)).toBeChecked();
  if (foundingOpen()) {
    await expect(foundingBox(panel)).toBeChecked();
    await expect(invoice(panel)).toHaveText('Invoice to send: $995 (Course Season)');
    await foundingBox(panel).uncheck();
  }
  await expect(invoice(panel)).toHaveText('Invoice to send: $1,200 (Course Season)');
});

test('the home page says the same prices', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(NONPROFIT_LINE)).toBeVisible();
  const cards = page.locator('form.lp-book-form');
  await expect(cards.getByText('$299', { exact: true })).toBeVisible();
  await expect(cards.getByText('$499', { exact: true })).toBeVisible();
});
