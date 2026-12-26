import { test } from '@playwright/test';
import { BASE } from './helpers.mjs';
import { startRelay } from './weak-signal.mjs';
test.only('diag: why the service worker does not start', async ({ browser }) => {
  const air = await startRelay();
  for (const [name, base] of [['direct', BASE], ['relay', air.url]]) {
    const ctx = await browser.newContext({ baseURL: base });
    ctx.on('serviceworker', (w) => console.log(`DIAG ${name} serviceworker event ${w.url()}`));
    const page = await ctx.newPage();
    page.on('console', (m) => console.log(`DIAG ${name} console ${m.type()} ${m.text().slice(0, 300)}`));
    ctx.on('requestfailed', (r) => console.log(`DIAG ${name} failed ${r.url()} ${r.failure()?.errorText}`));
    ctx.on('response', (r) => { if (/sw\.js|index\.html|logo-dark\.svg|favicon\.svg/.test(r.url())) console.log(`DIAG ${name} ${r.status()} ${r.url()} loc=${r.headers().location || ''} ct=${r.headers()['content-type']}`); });
    await page.goto('/');
    await page.waitForTimeout(3000);
    const out = await page.evaluate(async () => {
      const o = { secure: isSecureContext, sw: 'serviceWorker' in navigator, regs: (await navigator.serviceWorker.getRegistrations()).length };
      for (const u of ['/sw.js', '/index.html', '/brand/fairways-live-logo-dark.svg', '/favicon.svg']) {
        try { const r = await fetch(u); o[u] = `${r.status} redirected=${r.redirected} ${r.url} ${r.headers.get('content-type')}`; } catch (e) { o[u] = String(e); }
      }
      try { const r = await navigator.serviceWorker.register('/sw.js'); o.register = 'ok';
        const w = r.installing || r.waiting || r.active; o.state0 = w?.state;
        await new Promise((ok) => { setTimeout(ok, 4000); w?.addEventListener('statechange', () => { o.states = (o.states || '') + ' ' + w.state; }); });
        o.active = r.active?.state;
      } catch (e) { o.register = String(e); }
      try { const c = await caches.open('x'); await c.addAll(['/index.html']); o.addAll = 'ok'; } catch (e) { o.addAll = String(e); }
      return o;
    });
    console.log(`DIAG ${name} ${JSON.stringify(out)}`);
    await ctx.close();
  }
  air.close();
});
