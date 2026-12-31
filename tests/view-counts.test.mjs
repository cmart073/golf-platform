// Sponsor exposure counts (FL-32).
// Run: node tests/view-counts.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPage, utcDay, summarize, PAGES } from '../functions/_view_counts.js';
import { hourBucket, shouldSend, viewKey } from '../src/lib/viewBeacon.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

t('only the three counted pages are accepted', () => {
  assert.deepEqual(PAGES, ['scoring', 'leaderboard', 'tv']);
  for (const p of PAGES) assert.equal(cleanPage(p), p);
  for (const bad of ['results', 'embed', '', null, undefined, 3, 'TV', ['tv'], { page: 'tv' }]) assert.equal(cleanPage(bad), null);
});

t('utcDay is the UTC date', () => {
  assert.equal(utcDay(Date.UTC(2026, 11, 18, 23, 59)), '2026-12-18');
  assert.equal(utcDay(Date.UTC(2026, 11, 19, 0, 0)), '2026-12-19');
});

t('summarize with no rows and no sponsors', () => {
  const s = summarize([], []);
  assert.deepEqual(s.totals, { scoring: 0, leaderboard: 0, tv: 0, all: 0 });
  assert.deepEqual(s.byDay, []);
  assert.deepEqual(s.perSponsor, []);
});

t('totals and days add up; junk rows are ignored', () => {
  const s = summarize([
    { day: '2026-12-18', page: 'leaderboard', n: 10 },
    { day: '2026-12-18', page: 'tv', n: 2 },
    { day: '2026-12-17', page: 'scoring', n: 5 },
    { day: '2026-12-17', page: 'embed', n: 99 },
    { day: '2026-12-17', page: 'tv', n: -4 },
    { day: null, page: 'tv', n: 4 },
  ], []);
  assert.deepEqual(s.totals, { scoring: 5, leaderboard: 10, tv: 2, all: 17 });
  assert.deepEqual(s.byDay.map((d) => d.day), ['2026-12-17', '2026-12-18']);
  assert.equal(s.byDay[1].all, 12);
});

t('event sponsor: leaderboard + TV; hole sponsor adds team scoring with an honest note', () => {
  const rows = [
    { day: '2026-12-18', page: 'leaderboard', n: 10 },
    { day: '2026-12-18', page: 'tv', n: 3 },
    { day: '2026-12-18', page: 'scoring', n: 7 },
  ];
  const s = summarize(rows, [
    { id: 'sp_e', name: 'Acme', logo_url: 'https://e.com/a.png', hole_number: null },
    { id: 'sp_h', name: null, logo_url: 'https://e.com/b.png', hole_number: 7 },
  ]);
  const [ev, hole] = s.perSponsor;
  assert.deepEqual(ev.shown.map((x) => x.page), ['leaderboard', 'tv']);
  assert.equal(ev.opens, 13);
  assert.deepEqual(hole.shown.map((x) => x.page), ['leaderboard', 'tv', 'scoring']);
  assert.equal(hole.opens, 20);
  assert.match(hole.shown[2].note, /reaches hole 7/);
  assert.equal(hole.name, null);
});

t('device sends once per page per hour', () => {
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const key = viewKey('acme', 'open-2026', 'leaderboard');
  const h = Date.UTC(2026, 11, 18, 14, 5);
  assert.equal(shouldSend(store, key, h), true);
  assert.equal(shouldSend(store, key, h + 50 * 60000), false);
  assert.equal(shouldSend(store, viewKey('acme', 'open-2026', 'tv'), h), true);
  assert.equal(shouldSend(store, key, h + 60 * 60000), true);
  assert.equal(hourBucket(h), Math.floor(h / 3600000));
});

t('blocked storage: once per page load', () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  const key = viewKey('acme', 'blocked', 'tv');
  assert.equal(shouldSend(broken, key), true);
  assert.equal(shouldSend(broken, key), false);
  assert.equal(shouldSend(null, viewKey('acme', 'nostore', 'tv')), true);
  assert.equal(shouldSend(null, viewKey('acme', 'nostore', 'tv')), false);
});

t('nothing personal is stored or sent', () => {
  const sql = read('migrations/0028_view_counts.sql').replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /ip|device|agent|team|user/i);
  const route = read('functions/api/public/view.js');
  assert.match(route, /INSERT INTO event_view_counts \(event_id, day, page, n\)/);
  assert.doesNotMatch(route, /json\(|err\(/, 'beacon replies are always an empty 204');
  const score = read('src/pages/ScoreEntry.jsx');
  assert.match(score, /sendView\(lbOrgSlug, lbEventSlug, 'scoring'\)/);
  assert.doesNotMatch(score, /sendView\([^)]*accessToken/);
  assert.doesNotMatch(read('src/pages/EmbedLeaderboard.jsx'), /sendView/);
});

t('event delete also clears its counts, outside the batch', () => {
  const del = read('functions/manage/api/events/[eventId]/index.js');
  assert.match(del, /await db\.batch\(stmts\);\s*\n[\s\S]*DELETE FROM event_view_counts/);
});
