// FL-64: the buddy front door. Start free links, true copy, meta tags.
// Run: node tests/front-door.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUP_PLANS } from '../functions/_season.js';
import { START_PATH } from '../src/lib/startLinks.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const t = (name, fn) => { fn(); console.log('PASS', name); };
const landing = read('src/pages/Landing.jsx');
const html = read('index.html');

t('no "Most groups" / "Most booked" claims', () => {
  assert.doesNotMatch(landing, /Most groups|Most booked/);
});

t('Start a free round sits in the hero and the closing call, plus the nav', () => {
  assert.equal(START_PATH, '/start');
  assert.ok((landing.match(/Start a free round<\/a>/g) || []).length >= 2, 'two Start a free round buttons');
  assert.match(landing, /className="lp-nav-keep lp-nav-free">Start free<\/a>/);
  assert.match(landing, /className="lp-nav-keep">Log in<\/a>/);
  assert.match(read('src/index.css'), /:not\(\.lp-nav-keep\)/);
});

t('hero groups card sells Free, not the paid season table', () => {
  const card = landing.slice(landing.indexOf('<strong>Golf groups and buddies</strong>') - 120, landing.indexOf('<strong>Golf groups and buddies</strong>') + 200);
  assert.match(card, /href=\{START_PATH\}/);
  assert.doesNotMatch(card, /season points table/i);
  assert.match(card, /Free, no app, no sign-up/);
});

t('Free card opens with no app, no sign-up, nothing to pay', () => {
  assert.match(landing, /items: \[\n\s+'No app, no sign-up, nothing to pay',/);
});

t('trust line says No ads, never no tracking', () => {
  assert.match(landing, /No ads\. Free rounds are deleted 72 hours after the last score\./);
  assert.doesNotMatch(landing, /no tracking/i);
});

t('meta description leads with groups; og price matches the Outing plan', () => {
  const desc = /<meta name="description" content="([^"]*)"/.exec(html)[1];
  assert.doesNotMatch(desc, /Season points tables/i);
  assert.match(desc, /Start a free round/);
  const og = /<meta property="og:description" content="([^"]*)"/.exec(html)[1];
  const m = /\$(\d+)/.exec(og);
  assert.ok(m, 'og:description names a price');
  assert.equal(Number(m[1]), GROUP_PLANS.outing.price);
});
