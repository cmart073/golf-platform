// FL-71: FAQ and the pages people search for. Run: node tests/buddy-pages.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SEO_PAGES, SEO_PATHS, FREE_ROUND_GAMES, FOURSOME_CTA } from '../functions/_seo_pages.js';
import { FREE_GAMES, FREE_MAX_PLAYERS } from '../functions/_free_start.js';
import { GROUP_PLANS } from '../functions/_season.js';
import { PAGE_META } from '../functions/_seo_pages.js';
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

// FL-92: Nassau and wolf aren't in Free, so no page may offer them as free.
t('each page sends people to a plan that has its games', () => {
  assert.deepEqual([...FREE_ROUND_GAMES].sort(), [...FREE_GAMES, 'skins'].sort(), 'the same games the Free start takes');
  assert.equal(FOURSOME_CTA, `Get Foursome, $${GROUP_PLANS.foursome.price} a season`);
  for (const p of SEO_PATHS) {
    const pg = SEO_PAGES[p];
    if (pg.cta === 'free') assert.ok(FREE_ROUND_GAMES.includes(pg.games[0]), `${p} is about a game Free has`);
    const paid = pg.games.filter((g) => !FREE_ROUND_GAMES.includes(g));
    if (pg.cta !== 'trip' && paid.length) {
      assert.ok(pg.description.includes(`$${GROUP_PLANS.foursome.price} a season`), `${p} says what ${paid} costs`);
    }
    if (pg.cta === 'foursome') assert.ok(pg.plan_note.includes('Free rounds have'), p);
  }
  assert.equal(FREE_MAX_PLAYERS, 4);
  assert.equal(SEO_PAGES['/nassau'].cta, 'foursome');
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

// FL-94: pages with their own React page still need the same plumbing.
t('every page with its own title is routed, in the sitemap and in the app', () => {
  const sm = read('public/sitemap.xml'); const routes = JSON.parse(read('public/_routes.json')); const app = read('src/App.jsx');
  for (const [p, m] of Object.entries(PAGE_META)) {
    assert.ok(m.title && m.description && m.description.length <= 160, `${p} title and description`);
    assert.doesNotMatch(JSON.stringify(m), /Peoria/);
    assert.ok(sm.includes(`<loc>https://fairwayslive.com${p}</loc>`), `${p} in the sitemap`);
    assert.ok(routes.include.includes(p), `${p} reaches its function`);
    assert.match(read(`functions${p}.js`), new RegExp(`withSeoPage\\(context, '${p}'\\)`));
    assert.ok(app.includes(`'${p}'`) || (p === '/start' && app.includes('path={START_PATH}')) || (p === '/book' && app.includes('path={BOOK_PATH}')) || app.includes(`path="${p}"`), `${p} in the app`);
  }
  assert.equal(new Set(Object.values(PAGE_META).map((m) => m.title)).size, Object.keys(PAGE_META).length);
});

t('the open answers and the questions under the plans: plain, points never money', () => {
  const landing = read('src/pages/Landing.jsx');
  const list = (name) => landing.slice(landing.indexOf(`const ${name} = [`), landing.indexOf('];', landing.indexOf(`const ${name} = [`)));
  assert.equal((list('FAQ').match(/q:/g) || []).length, 4);
  assert.doesNotMatch(list('FAQ') + list('GROUP_FAQ'), /\$/);
  assert.match(list('FAQ'), /need an app\?/);
  assert.match(list('FAQ'), /72 hours after the last score/);
  assert.match(list('GROUP_FAQ'), /group code/);
  assert.ok(landing.indexOf('FAQ.map') < landing.indexOf('id="groups"'));
});
