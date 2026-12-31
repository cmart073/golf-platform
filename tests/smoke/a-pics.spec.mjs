// THROWAWAY: pictures of the start page. Printed in the run's log.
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
    await page.goto('/start'); await snap('1-first-screen', false); await snap('2-form');
    if (w < 900) { await page.getByRole('button', { name: 'Menu' }).click(); await snap('3-menu', false); await page.keyboard.press('Escape'); }
    await page.getByRole('button', { name: 'Start our round' }).click(); await snap('4-errors', false);
    await page.getByLabel('You', { exact: true }).fill('Mike'); await page.getByLabel('Your buddy', { exact: true }).fill('Dave');
    await page.getByRole('button', { name: 'Add a player' }).click(); await page.keyboard.type('Tom');
    await page.getByLabel(/^Play skins too/).check();
    await page.getByText('Course, holes, strokes and group name').click();
    await page.getByLabel('Course (optional)').fill('Nowhere');
    await page.getByLabel('Other').check(); await page.getByRole('button', { name: /Type in your course/ }).click(); await snap('5-everything-open');
    await page.context().setOffline(true); await page.getByRole('button', { name: 'Start our round' }).click(); await snap('6-no-signal', false); await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Start our round' }).click(); await page.locator('.s-code').waitFor(); await snap('7-ready');
    await page.getByRole('button', { name: 'Keep our rounds' }).click(); await snap('8-upgrade');
    await page.goto('/start'); await snap('9-been-here', false);
    await page.goto('/#book'); await page.locator('.lp-plan-opt').first().click(); await snap('10-home-free', false);
    await page.route('**/api/public/lead', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, start_token: 'zz'.repeat(16), plan: 'trip' }) }));
    await page.goto('/?plan=trip#book');
    const req = page.locator('form.lp-book-form input[required]');
    for (let i = 0; i < await req.count(); i++) await req.nth(i).fill((await req.nth(i).getAttribute('type')) === 'email' ? `zz-smoke-pics${w}-${RUN}@example.com` : 'zz pics');
    await page.getByRole('button', { name: 'Get started' }).click(); await page.getByRole('heading', { name: /You’re in/ }).waitFor(); await snap('11-trip', false);
  });
}
