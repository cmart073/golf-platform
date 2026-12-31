// Opens the live public pages the way a visitor does and reports what it sees.
// Reads only: nothing is typed, pressed or sent.
import { chromium } from '@playwright/test';
const SITE = 'https://fairwayslive.com';
let bad = 0;
const say = (ok, t) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${t}`); };
const b = await chromium.launch();
await Promise.all([[412, 915], [1280, 900]].map(async ([w, h]) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const others = new Set(), errs = [];
  ctx.on('request', (r) => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.host !== 'fairwayslive.com') others.add(u.host); });
  const seen = [];
  for (const path of ['/nassau', '/nassau', '/', '/privacy', '/terms', '/login', '/golf-groups','/golf-trips','/match-play','/skins']) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${path} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 400) errs.push(`${path} ${r.status()} ${new URL(r.url()).pathname}`); });
    await p.goto(SITE + path, { waitUntil: 'load' });
    await p.waitForSelector('#root > *', { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const s = await p.evaluate(async () => {
      await document.fonts.ready;
      const h1 = document.querySelector('h1');
      return { text: document.body.innerText, h1: h1?.innerText, font: h1 && getComputedStyle(h1).fontFamily,
        loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.weight}`),
        files: performance.getEntriesByType('resource').filter((e) => /woff2/.test(e.name)).map((e) => new URL(e.name).host),
        buttons: [...document.querySelectorAll('a,button')].map((x) => x.innerText.trim()).filter((x) => /\$/.test(x)) };
    });
    say(s.text.length > 200, `${w} ${path} draws (${s.text.length} letters), h1 "${s.h1}" in ${s.font}`);
    say(s.loaded.length > 0 && s.files.every((f) => f === 'fairwayslive.com'), `${w} ${path} fonts ${[...new Set(s.loaded)].join(', ')} from ${[...new Set(s.files)].join(', ')}`);
    if (path === '/nassau') { seen.push(s.font); say(s.buttons.some((x) => x.includes('Get Foursome, $29 a season')), `${w} /nassau buttons: ${s.buttons.join(' | ')}`); await p.screenshot({ path: `test-results/nassau-${w}-${seen.length}.png` }); }
    if (path === '/privacy' || path === '/terms') { say(s.text.includes('December 30, 2026'), `${w} ${path} says December 30, 2026`); say(!/google fonts|ntfy/i.test(s.text), `${w} ${path} names no Google Fonts and no ntfy`); }
    await p.close();
  }
  say(seen[0] === seen[1], `${w} /nassau: same headline font both times`);
  say(![...others].some((x) => /google|gstatic|ntfy/.test(x)), `${w} other sites asked: ${[...others].join(', ') || 'none'}`);
  say(errs.length === 0, `${w} errors: ${errs.join(' ; ') || 'none'}`);
}));
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL OK'); process.exit(bad ? 1 : 0);
