// FL-34: referral from our own "Live scoring by Fairways Live" links.
// Run: node tests/referral.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanRef, cleanVia, referralHref, parseReferral, captureReferral, readReferral, REF_KEY, REF_MAX_AGE_MS } from '../src/lib/referral.js';
import { cleanReferral, resolveReferral } from '../functions/_referral.js';

const t = async (name, fn) => { await fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function store() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}
function win(search, hash = '') {
  const w = { location: { pathname: '/', search, hash }, calls: [] };
  w.history = { replaceState: (_s, _t, url) => { w.calls.push(url); } };
  return w;
}
function fakeDb(orgs) {
  return {
    prepare(sql) {
      return { bind: (slug) => ({ first: async () => { assert.match(sql, /FROM organizations WHERE slug = \?/); return orgs.includes(slug) ? { slug } : null; } }) };
    },
  };
}

await t('shape check accepts real slugs and rejects junk', () => {
  for (const ok of ['weaverridge', 'g-abc123', 'zz-sec-a-1x2']) assert.equal(cleanRef(ok), ok);
  for (const bad of ['../x', '<b>', 'A-Caps', '-lead', '', 'a'.repeat(64), 'a b', 'x/y', null, 7]) assert.equal(cleanRef(bad), null, String(bad));
  assert.equal(cleanVia('lb'), 'lb');
  assert.equal(cleanVia('hack'), null);
  assert.deepEqual(cleanReferral('weaverridge', 'embed'), { ref: 'weaverridge', via: 'embed' });
  assert.equal(cleanReferral('weaverridge', 'x'), null);
  assert.equal(cleanReferral('<b>', 'lb'), null);
  assert.equal(cleanReferral(['a'], 'lb'), null);
});

await t('links carry the org slug, embed points at the live site', () => {
  assert.equal(referralHref('weaverridge', 'lb'), '/?ref=weaverridge&via=lb');
  assert.equal(referralHref('weaverridge', 'embed', 'https://fairwayslive.com'), 'https://fairwayslive.com/?ref=weaverridge&via=embed');
  assert.equal(referralHref('../evil', 'lb'), '/');
  assert.equal(referralHref('ok', 'bad'), '/');
  // FL-66, FL-94: a group board's link opens the start page.
  assert.equal(referralHref('g-abc', 'grp'), '/start?ref=g-abc&via=grp');
  assert.equal(cleanVia('grp'), 'grp');
  const p = parseReferral('?ref=g-abc&via=grp&plan=free');
  assert.deepEqual(p.saved, { ref: 'g-abc', via: 'grp' });
  assert.equal(p.rest, '?plan=free');
});

await t('capture saves for this tab, strips ref/via, keeps plan and hash', () => {
  const s = store();
  const w = win('?ref=weaverridge&via=lb&plan=outing', '#book');
  const saved = captureReferral(w, s, 1000);
  assert.deepEqual(saved, { ref: 'weaverridge', via: 'lb' });
  assert.deepEqual(JSON.parse(s.getItem(REF_KEY)), { ref: 'weaverridge', via: 'lb', at: 1000 });
  assert.deepEqual(w.calls, ['/?plan=outing#book']);
  assert.deepEqual(readReferral(s, 1000 + 60000), { ref: 'weaverridge', via: 'lb' });
});

await t('junk ref is stripped but never saved; no ref leaves the address alone', () => {
  const s = store();
  const w = win('?ref=%3Cb%3E&via=lb');
  assert.equal(captureReferral(w, s, 1), null);
  assert.equal(s.getItem(REF_KEY), null);
  assert.deepEqual(w.calls, ['/']);
  const w2 = win('?plan=outing');
  assert.equal(captureReferral(w2, s, 1), null);
  assert.deepEqual(w2.calls, []);
  assert.deepEqual(parseReferral('?plan=x&ref=a&via=tv'), { found: true, saved: { ref: 'a', via: 'tv' }, rest: '?plan=x' });
});

await t('saved referral expires after 24 hours and ignores tampering', () => {
  const s = store();
  s.setItem(REF_KEY, JSON.stringify({ ref: 'a', via: 'lb', at: 0 }));
  assert.deepEqual(readReferral(s, REF_MAX_AGE_MS), { ref: 'a', via: 'lb' });
  assert.equal(readReferral(s, REF_MAX_AGE_MS + 1), null);
  s.setItem(REF_KEY, JSON.stringify({ ref: '<x>', via: 'lb', at: 0 }));
  assert.equal(readReferral(s, 1), null);
  s.setItem(REF_KEY, 'not json');
  assert.equal(readReferral(s, 1), null);
  assert.equal(readReferral(null, 1), null);
});

await t('server saves the slug only for an organization that exists', async () => {
  const db = fakeDb(['weaverridge']);
  assert.deepEqual(await resolveReferral(db, 'weaverridge', 'recap'), { ref_org: 'weaverridge', ref_via: 'recap' });
  assert.deepEqual(await resolveReferral(db, 'nobody', 'lb'), { ref_org: null, ref_via: null });
  assert.deepEqual(await resolveReferral(db, "x' OR 1", 'lb'), { ref_org: null, ref_via: null });
  const broken = { prepare() { throw new Error('db down'); } };
  assert.deepEqual(await resolveReferral(broken, 'weaverridge', 'lb'), { ref_org: null, ref_via: null });
});

await t('pages use the referral links and the lead route keeps a fallback insert', () => {
  // FL-66: group boards send 'grp' (opens the Free form); others keep lb/recap.
  assert.match(read('src/pages/Leaderboard.jsx'), /<PoweredBy orgSlug=\{orgSlug\} via=\{data\?\.org\?\.group \? 'grp' : 'lb'\} \/>/);
  assert.match(read('src/pages/ResultsRecap.jsx'), /referralHref\(orgSlug, group \? 'grp' : 'recap'\)/);
  const emb = read('src/pages/EmbedLeaderboard.jsx');
  assert.match(emb, /referralHref\(orgSlug, 'embed', 'https:\/\/fairwayslive\.com'\)/);
  assert.doesNotMatch(emb, /\?ref=embed"/);
  const tv = read('src/pages/TVMode.jsx');
  assert.match(tv, /tv-credit/);
  assert.doesNotMatch(tv, /referralHref|PoweredBy/);
  // Kept before the page is drawn, so it still counts after an old link has
  // moved on to the start or booking page (FL-96).
  const app = read('src/App.jsx');
  assert.ok(app.includes('captureReferral()') && app.indexOf('captureReferral()') < app.indexOf('return to ?'), 'capture must run before the page moves on');
  assert.match(read('src/pages/Book.jsx'), /bookingBody\(form, id, readReferral\(\)\)/);
  const lead = read('functions/api/public/lead.js');
  assert.match(lead, /resolveReferral\(env\.DB, body\.ref, body\.via\)/);
  assert.match(lead, /no such column/);
  const mig = read('migrations/0029_lead_referral.sql');
  assert.doesNotMatch(mig.replace(/--.*$/gm, ''), /DROP|DELETE|UPDATE|RENAME/i);
  assert.equal((mig.match(/ALTER TABLE leads ADD COLUMN/g) || []).length, 2);
  // Nothing about the visitor is stored: no IP or device id next to the ref.
  assert.doesNotMatch(read('functions/_referral.js'), /clientIp|CF-Connecting-IP|user-agent/i);
});
