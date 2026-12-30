import { test, expect } from '@playwright/test';
import { startRelay } from './weak-signal.mjs';
const shots = [['nassau', '/nassau', null], ['groups', '/golf-groups', '.buddy-game:nth-of-type(3)'], ['home', '/', null], ['how', '/', '#how'], ['bud', '/', '.lp-buddy-features'], ['games', '/', '#games'], ['season', '/', '.lp-price-grid .lp-price:nth-child(3)'], ['form', '/?plan=season#book', '.lp-plan-pick'], ['login', '/login', null]];
for (const [name, path, at] of shots) test(`look ${name}`, async ({ page }) => {
  const air = await startRelay();
  await page.goto(`${air.url}/login`);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker?.controller), { timeout: 20000 }).toBe(true);
  await page.goto('about:blank'); await page.goto(air.url + path); await page.waitForTimeout(1200);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  console.log(`WIDE ${name} ${wide}`);
  const o = { type: 'jpeg', quality: 55, scale: 'css' };
  const b = (await (at ? page.locator(at).first().screenshot(o) : page.screenshot(o))).toString('base64');
  for (let i = 0; i < b.length; i += 6000) console.log(`SHOT ${name} ${i / 6000} ${b.slice(i, i + 6000)}`);
  air.close();
});
