// THROWAWAY: pictures of the start page. Fails on purpose so GitHub keeps them.
import { test, expect } from '@playwright/test';
import { RUN, testIp, checkServer, siteHeader } from './helpers.mjs';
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
    await page.goto('/'); await page.getByRole('button', { name: 'Save hole 7' }).waitFor(); await snap('h1-first-screen', false); await snap('h2-home');
    await page.getByRole('button', { name: 'One less for Mike' }).click(); await page.getByRole('button', { name: 'Save hole 7' }).click(); await snap('h3-scored', false);
    await page.goto('/start'); await page.getByLabel('You', { exact: true }).fill('Mike'); await page.getByLabel('Your buddy', { exact: true }).fill('Dave');
    await page.getByRole('button', { name: 'Start our round' }).click(); await page.locator('.s-code').waitFor();
    await page.goto('/'); await snap('h4-welcome-back', false);
  });
}
