import { test } from '@playwright/test';
for (const [w, h] of [[360, 740], [1440, 900]]) test(`shot ${w}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h }); await page.goto('/'); await page.waitForTimeout(800);
  const put = async (n) => { const b = (await page.screenshot({ type: 'jpeg', quality: 45 })).toString('base64'); for (let i = 0, k = 0; i < b.length; i += 6000, k++) console.log(`SHOT ${n} ${k} ${b.slice(i, i + 6000)}`); };
  await page.getByRole('button', { name: 'Mike, 3', exact: true }).click(); await put(`a${w}`); await page.getByRole('button', { name: 'Dave, 4', exact: true }).click(); await put(`b${w}`);
});
