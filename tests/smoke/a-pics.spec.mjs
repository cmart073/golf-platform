// THROWAWAY: pictures, printed in the run's log.
import { test } from '@playwright/test';
import { checkServer } from './helpers.mjs';
test.beforeAll(checkServer);
for (const [w, h] of [[360, 740], [412, 839], [1440, 900]]) {
  test(`pics ${w}`, async ({ page }) => {
    test.setTimeout(120000);
    const snap = async (n, fullPage = true) => {
      await page.waitForTimeout(400);
      const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css', fullPage })).toString('base64');
      for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${w}-${n} ${i / 6000} ${b.slice(i, i + 6000)}`);
    };
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/'); await snap('e0-home');
    await page.goto('/courses'); await snap('e1-courses');
    await page.goto('/pricing'); await snap('e2-pricing-first', false);
    await page.getByLabel('A season at a course').check(); await page.locator('.s-lines summary').nth(6).click(); await snap('e3-pricing');
    await page.goto('/sample'); await page.getByRole('button', { name: 'Post the next score' }).click(); await snap('e4-sample', false);
    await page.getByRole('button', { name: 'See it on the TV' }).click(); await snap('e5-tv', false);
    await page.goto('/zz-nope'); await snap('e6-lost', false);
    await page.goto('/privacy'); await snap('e7-privacy', false); await page.locator('.s-text h2').nth(3).scrollIntoViewIfNeeded(); await snap('e8-text', false);
  });
}
