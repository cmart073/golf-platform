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

t('one main button, with one name, on the page and in the bars', () => {
  assert.equal(START_PATH, '/start');
  const frame = read('src/components/SiteFrame.jsx');
  assert.ok((frame.match(/to=\{START_PATH\}>Start a free round</g) || []).length >= 2, 'top bar and bottom bar');
  assert.match(landing, /to=\{START_PATH\}>Start a free round</);
  assert.doesNotMatch(landing.slice(landing.indexOf('export default function Landing')), />\s*Get started\s*</);
});

t('the group door sells Free, not the paid season table', () => {
  const at = landing.indexOf('<strong>A round with my group</strong>');
  const door = landing.slice(at - 80, at + 200);
  assert.match(door, /href="\/golf-groups"/);
  assert.doesNotMatch(door, /season/i);
  assert.match(door, /free for up to four/);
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
