import { test } from '@playwright/test';
import { checkServer } from './helpers.mjs';
test.beforeAll(checkServer);
for (let k = 0; k < 6; k++) test(`DBG scroll ${k}`, async ({ page }) => {
  if (k % 2) await page.addInitScript(() => localStorage.setItem('fl-free-round', JSON.stringify({ scorer_url: '/match/' + 'A'.repeat(32), players: ['zz Mike', 'zz Dave'], saved_at: Date.now() })));
  await page.addInitScript(() => { window.L = []; const go = () => { const e = document.getElementById('pricing'); if (e) window.L.push([Math.round(performance.now()), Math.round(e.getBoundingClientRect().top), Math.round(scrollY), document.body.scrollHeight, document.fonts.status].join()); }; setInterval(go, 40); });
  await page.goto('/#pricing'); await page.waitForTimeout(1500);
  const l = await page.evaluate(() => window.L); const u = l.filter((x, i) => !i || x.split(',').slice(1).join() !== l[i - 1].split(',').slice(1).join());
  console.log('DBG', k, u.join(' ; '));
});
