// FL-71: FAQ and the pages people search for. Run: node tests/buddy-pages.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SEO_PAGES, SEO_PATHS } from '../functions/_seo_pages.js';
import { GAME_GUIDE } from '../functions/_game_guide.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

t('five pages, each with its own title and description', () => {
  assert.deepEqual(SEO_PATHS, ['/golf-groups', '/skins', '/match-play', '/nassau', '/golf-trips']);
  const titles = new Set(SEO_PATHS.map((p) => SEO_PAGES[p].title));
  const descs = new Set(SEO_PATHS.map((p) => SEO_PAGES[p].description));
  assert.equal(titles.size, 5);
  assert.equal(descs.size, 5);
  for (const p of SEO_PATHS) {
    const pg = SEO_PAGES[p];
    assert.ok(pg.description.length <= 160, `${p} description too long`);
    assert.doesNotMatch(JSON.stringify(pg), /Peoria/);
    for (const g of pg.games) assert.ok(GAME_GUIDE[g], `${p} game ${g}`);
    assert.ok(existsSync(new URL(`../functions${p}.js`, import.meta.url)), `${p} function`);
  }
  assert.match(SEO_PAGES['/golf-trips'].description, /\$99/);
});

t('sitemap, routes and the app router list them; no noindex', () => {
  const sm = read('public/sitemap.xml');
  for (const p of SEO_PATHS) assert.ok(sm.includes(`<loc>https://fairwayslive.com${p}</loc>`), p);
  const routes = JSON.parse(read('public/_routes.json'));
  for (const p of SEO_PATHS) assert.ok(routes.include.includes(p), p);
  const app = read('src/App.jsx');
  assert.match(app, /\['\/golf-groups', '\/skins', '\/match-play', '\/nassau', '\/golf-trips'\]/);
  const headers = read('public/_headers');
  for (const p of SEO_PATHS) assert.ok(!headers.includes(`${p}\n  X-Robots-Tag`), p);
});

t('FAQ: plain answers, points never money, sits above the booking form', () => {
  const landing = read('src/pages/Landing.jsx');
  const faq = landing.slice(landing.indexOf('const FAQ = ['), landing.indexOf('];', landing.indexOf('const FAQ = [')));
  assert.doesNotMatch(faq, /\$/);
  assert.match(faq, /Do my buddies need an app or an account\?/);
  assert.match(faq, /72 hours after the last score/);
  assert.match(faq, /group code/);
  assert.ok(landing.indexOf('id="faq"') < landing.indexOf('id="book"'));
});
