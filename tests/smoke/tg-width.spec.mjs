import { test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { startRelay } from './weak-signal.mjs';
const OLD = fileURLToPath(new URL('./tg-old', import.meta.url));
for (const which of ['old', 'new']) test(`W ${which}`, async ({ browser }) => {
  const air = await startRelay(); if (which === 'old') air.site(OLD);
  const ctx = await browser.newContext({ baseURL: air.url, viewport: { width: 412, height: 860 } }); const page = await ctx.newPage();
  page.on('requestfailed', (r) => console.log(`RESULT ${which} failed ${r.url().slice(0, 90)} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (/font|woff/.test(r.url())) console.log(`RESULT ${which} ${r.status()} ${r.headers()['content-length']} ${r.url().slice(0, 120)}`); });
  await page.goto('/'); await page.waitForTimeout(2500);
  const cdp = await ctx.newCDPSession(page); await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); const { root } = await cdp.send('DOM.getDocument');
  for (const s of ['.lp-nav-keep', '.lp-nav-free', '.lp-nav-cta', '.lp-h1', '.lp-lede', '.lp-aud strong', '.lp-aud span']) { const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: s }); const f = (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.map((x) => `${x.isCustomFont ? '' : 'plain '}${x.familyName}`).join(); const m = await page.evaluate((q) => { const e = document.querySelector(q); const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return [b.width.toFixed(1), e.getBoundingClientRect().left.toFixed(1), getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight].join(' '); }, s); console.log(`RESULT ${which} ${s} ${f} ${m}`); }
  await ctx.close(); air.close();
});
