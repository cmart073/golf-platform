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
    await page.goto('/golf-groups'); await snap('g1-first', false);
    await page.getByLabel('Wolf').check(); await page.locator('.s-lines summary').nth(1).click(); await snap('g2-groups');
    await page.goto('/golf-trips'); await snap('g3-trips-first', false); await page.getByLabel('Total').check(); await snap('g4-trips');
    await page.goto('/skins'); for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Play the next hole' }).click(); await snap('g5-skins');
    await page.goto('/nassau'); for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Play the next hole' }).click(); await snap('g6-nassau');
  });
}
