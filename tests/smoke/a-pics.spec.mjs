// THROWAWAY: pictures of the start page. Fails on purpose so GitHub keeps them.
import { test, expect } from '@playwright/test';
import { testIp, checkServer, siteHeader, bookPlan } from './helpers.mjs';
test.beforeAll(checkServer);
for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`pics ${w}`, async ({ page }, info) => {
    test.setTimeout(120000);
    const snap = async (n, fullPage = true) => {
      await page.waitForTimeout(400);
      const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', fullPage })).toString('base64');
      for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${w}-${n} ${i / 6000} ${b.slice(i, i + 6000)}`);
    };
    await siteHeader(page, 'CF-Connecting-IP', testIp());
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/outings'); await snap('o1-first-screen', false);
    await page.getByLabel('What’s your outing called?').fill('Oak Hill Boosters Classic'); await page.getByLabel('Sky').check(); await snap('o2-outings');
    await page.goto('/book'); await snap('o3-pick');
    await page.goto('/book?plan=season'); await snap('o4-season');
    await page.goto('/book?plan=outing'); await page.getByRole('button', { name: 'Change' }).click(); await page.getByRole('button', { name: /^Next/ }).click(); await snap('o5-step1');
    await page.getByLabel('What’s your outing called?').fill('Oak Hill Boosters Classic'); await page.getByLabel('Scramble').check(); await page.getByLabel(/nonprofit/).check(); await page.getByRole('button', { name: /^Next/ }).click(); await snap('o6-step2');
    await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
    await page.getByLabel('Your name').fill('Pat'); await page.getByLabel('Email').fill('pat@example.com'); await page.getByLabel('Phone').fill('3095550100');
    await page.getByRole('button', { name: 'Send my request' }).click(); await page.getByRole('heading', { name: /^Got it/ }).waitFor(); await snap('o7-sent');
  });
}
