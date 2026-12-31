// FL-39: every paid plan on the booking form reaches the thanks screen and
// lands in the admin Booking requests list. Local only; nothing is emailed
// (the local server has no mail Worker binding).
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, watchErrors, siteHeader } from './helpers.mjs';

// Plan ids as Landing.jsx lists them (PLAN_OPTIONS); Free and "Not sure yet" aren't paid.
const PAID = ['foursome', 'crew', 'league', 'outing', 'outing_onsite', 'season'];

const VALUES = {
  email: (id) => `zz-smoke-${id}-${RUN}@example.com`,
  tel: () => '3095550100',
  date: () => '2027-05-15',
  number: () => '12',
  text: (id) => `zz-smoke ${id} ${RUN}`,
};

// The site takes at most 60 booking requests in any 10 minutes (lead.js).
// test:e2e makes many, so say so plainly instead of failing at the form.
test.beforeAll(async () => {
  await checkServer();
  const r = await call('GET', '/owner/api/leads');
  const list = Array.isArray(r.data) ? r.data : (r.data.leads || []);
  const since = Date.now() - 10 * 60 * 1000;
  const recent = list.filter((l) => Date.parse(l.created_at) >= since).length;
  if (recent + PAID.length > 60) {
    throw new Error(`smoke: ${recent} booking requests in the last 10 minutes (site limit 60). Wait 10 minutes after test:e2e, then run test:smoke.`);
  }
});

test.describe('booking form', () => {
  for (const id of PAID) {
    test(`books ${id}`, async ({ page }) => {
      const errs = watchErrors(page);
      await siteHeader(page, 'CF-Connecting-IP', testIp());
      await page.goto(`/?plan=${id}#book`);
      await expect(page.locator('.lp-nav')).toBeVisible();
      const form = page.locator('form.lp-book-form');
      await expect(form.locator(`input[name="plan"][value="${id}"]`)).toBeChecked();
      // Fill every required field by its type, the way a buyer would.
      const required = form.locator('input[required]');
      const n = await required.count();
      expect(n).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const input = required.nth(i);
        const type = (await input.getAttribute('type')) || 'text';
        await input.fill((VALUES[type] || VALUES.text)(id));
      }
      await form.getByRole('button', { name: 'Get started' }).click();
      // FL-70: Foursome and Crew can start playing now (each test uses its own network and email).
      if (id !== 'foursome' && id !== 'crew') await expect(page.locator('.lp-book-done')).toBeVisible({ timeout: 15000 });
      else {
        // FL-94: booking leads straight to the start page.
        const start = page.getByRole('heading', { name: 'You’re in. Play today if you want.' });
        await expect(start).toBeVisible({ timeout: 15000 });
        // FL-77: a refresh keeps the start form (this tab only).
        await page.reload();
        await expect(start).toBeVisible({ timeout: 15000 });
        // And the home page leads back to it.
        await page.goto('/#book');
        await page.getByRole('link', { name: 'Start your first round' }).click();
        await expect(start).toBeVisible({ timeout: 15000 });
        // FL-76: Crew offers more than four name boxes.
        if (id === 'crew') await expect(page.getByText('Up to 16 on your Crew')).toBeVisible();
        else {
          await page.getByRole('button', { name: 'Add a player' }).click();
          await page.getByRole('button', { name: 'Add a player' }).click();
          await expect(page.getByRole('button', { name: 'Add a player' })).toHaveCount(0);
        }
      }
      errs.check();
    });
  }

  test('the owner sees every smoke booking', async () => {
    const r = await call('GET', '/owner/api/leads');
    expect(r.status).toBe(200);
    const list = Array.isArray(r.data) ? r.data : (r.data.leads || []);
    const ours = list.filter((l) => String(l.email || '').includes(RUN));
    expect(ours.length).toBe(PAID.length);
  });
});
