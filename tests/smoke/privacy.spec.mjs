// FL-90, Test Guy: the privacy page at phone size. Its text changed (alerts
// go by email, ntfy is gone). Checks what a person sees, and prints small
// pictures of the changed parts into the log.
import { test, expect } from '@playwright/test';

for (const width of [412, 320]) {
  test(`privacy page reads well at ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy policy' })).toBeVisible();
    await expect(page.getByText('Last updated December 31, 2026')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/ntfy/i);
    const google = page.locator('li', { hasText: 'hosts our email' });
    await expect(google).toContainText('a page\'s address can contain a group or event name, and a crash report from a browser can quote something from the page.');
    const kept = page.locator('li', { hasText: 'Error alert emails stay in our mailbox until we delete them.' });
    await expect(kept).toHaveCount(1);
    const wide = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      return { page: document.documentElement.scrollWidth - w, out: [...document.querySelectorAll('.legal-page *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 1 || r.left < -1); }).length, small: [...document.querySelectorAll('.legal-page p, .legal-page li')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 14).length };
    });
    expect(wide).toEqual({ page: 0, out: 0, small: 0 });
    expect(errors).toEqual([]);
    if (width === 412) for (const [name, el] of [['share', google], ['kept', kept]]) {
      await el.scrollIntoViewIfNeeded(); await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const b = (await page.screenshot({ type: 'jpeg', quality: 45, scale: 'css' })).toString('base64');
      for (let i = 0; i * 4000 < b.length; i++) console.log(`PIC ${name} ${i} ${b.slice(i * 4000, (i + 1) * 4000)}`);
    }
  });
}
test('the Terms page shows the same date and no ntfy', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByText('Last updated December 31, 2026')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/ntfy/i);
});
