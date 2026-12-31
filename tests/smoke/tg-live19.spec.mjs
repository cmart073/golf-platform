// The booked Foursome fault, on today's live files (8172f94). Made-up data.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, call, siteHeader } from './helpers.mjs';
test.beforeAll(checkServer);
test('A19 live: a booked Foursome whose start answer is lost', async ({ page }) => {
  await siteHeader(page, 'CF-Connecting-IP', testIp());
  await page.goto('/?plan=foursome#book');
  const form = page.locator('form.lp-book-form');
  await form.getByLabel(/^Your name/).fill('zz Mike'); await form.getByLabel(/^Email/).fill(`zz-live19-${RUN}@example.com`); await form.getByLabel(/^Group name/).fill(`zz live19 ${RUN}`);
  await form.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByText('Your group can play now')).toBeVisible();
  await page.locator('input[placeholder="Mike"]').fill('zz Mike'); await page.locator('input[placeholder="Dave"]').fill('zz Dave');
  const go = page.getByRole('button', { name: 'Start our round' });
  console.log('TG live button:', await go.innerText());
  let status = 0;
  await page.route('**/api/public/start-round', async (r) => { const a = await r.fetch(); status = a.status(); await r.abort('connectionreset'); }, { times: 1 });
  const words = async () => (await page.locator('.lp-book-error').allInnerTexts()).join(' | ');
  await go.click(); await page.waitForTimeout(1500);
  console.log('TG live server', status, '; first tap says:', await words());
  await go.click(); await page.waitForTimeout(1500);
  console.log('TG live second tap says:', await words());
  await page.reload(); await page.waitForTimeout(1000);
  console.log('TG live after a reload, scorecard anywhere:', await page.locator('a[href^="/match/"]').count(), '; play now offered:', await page.getByText('Your group can play now').count());
  const r = await call('GET', '/owner/api/leads'); const l = (Array.isArray(r.data) ? r.data : r.data.leads).filter((x) => x.email.includes(`live19-${RUN}`));
  console.log('TG live owner sees:', l.length, 'booking, tied to a group:', !!l[0]?.org_id);
  expect(status).toBe(201);
});
