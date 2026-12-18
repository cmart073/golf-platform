// Birdie and eagle highlights (FL-9).
// Run: node tests/highlights.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHighlights, highlightKind, highlightText, HIGHLIGHT_MAX } from '../functions/_highlights.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const NOW = Date.parse('2026-12-17T18:00:00Z');
const at = (minAgo) => new Date(NOW - minAgo * 60000).toISOString().replace('T', ' ').slice(0, 19);
const par = { 1: 4, 2: 5, 3: 3, 4: 4, 5: 5, 6: 4, 7: 4, 8: 3, 9: 4, 10: 4, 11: 4, 12: 5 };
const teams = { a: 'Team Smith', b: 'Team Jones', c: 'Team Lee' };
const row = (team_id, hole_number, strokes, minAgo = 1) => ({ team_id, hole_number, strokes, updated_at: at(minAgo) });

t('kinds: birdie, eagle, albatross, ace; par and bogey are not highlights', () => {
  assert.equal(highlightKind(3, 4), 'birdie');
  assert.equal(highlightKind(3, 5), 'eagle');
  assert.equal(highlightKind(2, 5), 'albatross');
  assert.equal(highlightKind(1, 3), 'ace');
  assert.equal(highlightKind(1, 4), 'ace');
  assert.equal(highlightKind(4, 4), null);
  assert.equal(highlightKind(5, 4), null);
  assert.equal(highlightKind(3, undefined), null);
  assert.equal(highlightKind(0, 4), null);
});

t('labels read the way players say them', () => {
  const [b, e, a] = buildHighlights([row('a', 7, 3, 1), row('b', 12, 3, 2), row('c', 3, 1, 3)], par, teams, null, { now: NOW });
  assert.equal(highlightText(b), 'Birdie: Team Smith on hole 7');
  assert.equal(highlightText(e), 'Eagle! Team Jones on hole 12');
  assert.equal(highlightText(a), 'Hole in one! Team Lee on hole 3');
});

t('hole with no par is skipped; bogeys and pars left out', () => {
  const out = buildHighlights([row('a', 15, 2), row('a', 1, 4), row('a', 2, 6), row('b', 9, 3)], par, teams, null, { now: NOW });
  assert.deepEqual(out.map((h) => [h.team_name, h.hole]), [['Team Jones', 9]]);
});

t('newest first, rows older than 60 minutes dropped while live', () => {
  const out = buildHighlights([row('a', 7, 3, 5), row('b', 9, 3, 1), row('c', 4, 3, 61)], par, teams, null, { now: NOW });
  assert.deepEqual(out.map((h) => h.hole), [9, 7]);
});

t('completed event keeps old rows, best first', () => {
  const out = buildHighlights([row('a', 7, 3, 500), row('b', 12, 3, 400), row('c', 3, 1, 900)], par, teams, null, { now: NOW, completed: true });
  assert.deepEqual(out.map((h) => h.kind), ['ace', 'eagle', 'birdie']);
});

t('at most 8, one per team and hole', () => {
  const rows = [];
  for (let h = 1; h <= 12; h++) rows.push(row('a', h, par[h] - 1, h));
  rows.push(row('a', 1, 3, 0.5));
  const out = buildHighlights(rows, par, teams, null, { now: NOW });
  assert.equal(out.length, HIGHLIGHT_MAX);
  assert.equal(out.filter((h) => h.hole === 1).length, 1);
});

t('sponsor only on its own hole, https logos only', () => {
  const sp = { 7: { name: 'Ace Hardware', logo_url: 'https://example.com/a.png' }, 9: { name: null, logo_url: 'http://example.com/x.png' } };
  const out = buildHighlights([row('a', 7, 3, 1), row('b', 9, 3, 2), row('c', 4, 3, 3)], par, teams, sp, { now: NOW });
  assert.deepEqual(out[0].sponsor, { name: 'Ace Hardware', logo_url: 'https://example.com/a.png' });
  assert.equal(out[1].sponsor, null);
  assert.equal(out[2].sponsor, null);
});

t('team names stay plain strings; unknown teams and no ids leak', () => {
  const evil = { a: '<img src=x onerror=alert(1)>' };
  const out = buildHighlights([row('a', 7, 3), row('zz', 9, 3)], par, evil, null, { now: NOW });
  assert.equal(out.length, 1);
  assert.equal(typeof out[0].team_name, 'string');
  assert.equal(out[0].team_name, evil.a);
  assert.deepEqual(Object.keys(out[0]).sort(), ['at', 'hole', 'kind', 'par', 'sponsor', 'strokes', 'team_name']);
});

t('empty and missing input give an empty list', () => {
  assert.deepEqual(buildHighlights(null, par, teams, null, { now: NOW }), []);
  assert.deepEqual(buildHighlights([], null, null, null), []);
});

t('leaderboard sends highlights only on a visible board, sponsors plan-gated', () => {
  const src = readFileSync(new URL('../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js', import.meta.url), 'utf8');
  assert.ok(src.includes("plan?.features?.sponsors"), 'hole sponsors must follow the plan gate');
  const hiddenIdx = src.indexOf('if (!event.leaderboard_visible) return');
  const hlIdx = src.indexOf('loadHighlights(db, event');
  assert.ok(hiddenIdx > 0 && hlIdx > hiddenIdx, 'highlights must be built after the hidden-board return');
});

t('ticker renders text, never HTML', () => {
  const src = readFileSync(new URL('../src/components/HighlightTicker.jsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('dangerouslySetInnerHTML'));
  assert.ok(src.includes('referrerPolicy="no-referrer"'));
});
