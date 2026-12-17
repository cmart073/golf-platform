// FL-6 roster fill-in links: pure helpers. Run: node tests/roster.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNames, slotsFor, isIncomplete, rosterOpen, cleanNames, MAX_SLOTS } from '../functions/_roster.js';
import { missingNames, copyAllText, rosterUrl, hasScores } from '../src/lib/roster.js';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('parseNames', () => {
  assert.deepEqual(parseNames('["A"," B ",""]'), ['A', 'B']);
  assert.deepEqual(parseNames(null), []);
  assert.deepEqual(parseNames('not json'), []);
  assert.deepEqual(parseNames('{"a":1}'), []);
});

t('slotsFor', () => {
  assert.equal(slotsFor({ team_size: 4 }, ['A']), 4);
  assert.equal(slotsFor({ team_size: null }, ['A']), 3);
  assert.equal(slotsFor({ team_size: null }, []), 2);
  assert.equal(slotsFor({ team_size: 20 }, []), MAX_SLOTS);
  assert.equal(slotsFor({ team_size: 2 }, ['A', 'B', 'C']), 3); // never fewer than names there
  assert.equal(slotsFor({ team_size: 0 }, []), 2);
});

t('isIncomplete', () => {
  assert.equal(isIncomplete({ team_size: 4 }, ['A']), true);
  assert.equal(isIncomplete({ team_size: 4 }, ['A', 'B', 'C', 'D']), false);
  assert.equal(isIncomplete({ team_size: null }, []), true);
  assert.equal(isIncomplete({ team_size: null }, ['A']), false);
});

t('rosterOpen', () => {
  const team = { roster_token: 'x'.repeat(24) };
  assert.equal(rosterOpen({ status: 'draft' }, team, false), true);
  assert.equal(rosterOpen({ status: 'live' }, team, false), true);
  assert.equal(rosterOpen({ status: 'completed' }, team, false), false);
  assert.equal(rosterOpen({ status: 'live' }, team, true), false);
  assert.equal(rosterOpen({ status: 'draft' }, { roster_token: null }, false), false);
});

t('cleanNames keeps slots and fills after', () => {
  assert.deepEqual(cleanNames(['', 'Bo', 'Cy', 'Di'], ['Al'], 4).names, ['Al', 'Bo', 'Cy', 'Di']);
  assert.deepEqual(cleanNames(['Alan', ''], ['Al', 'Bo'], 4).names, ['Alan', 'Bo']); // blank keeps a saved name
  assert.deepEqual(cleanNames(['  Ed\u0007  Smith ', '\n'], [], 2).names, ['Ed Smith']);
});

t('cleanNames refuses bad input', () => {
  assert.ok(cleanNames('Al', [], 4).error);
  assert.ok(cleanNames(['a', 'b', 'c'], [], 2).error);
  assert.ok(cleanNames(['x'.repeat(61)], [], 2).error);
  assert.ok(cleanNames(['', ' '], [], 2).error);
  assert.equal(cleanNames(['x'.repeat(60)], [], 2).names[0].length, 60);
});

t('admin card helpers', () => {
  assert.equal(missingNames({ team_size: 4 }, { players: ['A'] }), true);
  assert.equal(missingNames({ team_size: 4 }, { players: ['A', 'B', 'C', 'D'] }), false);
  assert.equal(missingNames({ team_size: null }, { players: [] }), true);
  assert.equal(hasScores({ scores: { 1: { strokes: 4 } } }), true);
  assert.equal(hasScores({ scores: {} }), false);
  assert.equal(rosterUrl('https://x.test', 'abc'), 'https://x.test/roster/abc');
  assert.equal(copyAllText('https://x.test', [{ team_name: 'Smith', roster_token: 'a' }, { team_name: 'Jones', roster_token: 'b' }]),
    'Smith: https://x.test/roster/a\nJones: https://x.test/roster/b');
});

t('public roster route never sends ids or scoring links', () => {
  const src = readFileSync(new URL('../functions/api/public/roster/[token].js', import.meta.url), 'utf8');
  const gets = src.slice(src.indexOf('export async function onRequestGet'), src.indexOf('export async function onRequestPut'));
  assert.ok(!/access_token|team_id|event_id:|roster_token/.test(gets.slice(gets.indexOf('return json('))), 'GET reply holds an id or token');
  assert.ok(src.includes("'Cache-Control': 'no-store'"));
});

t('roster pages are kept out of search and referrers', () => {
  const h = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(h, /\/roster\/\*\n  Referrer-Policy: no-referrer\n  X-Robots-Tag: noindex, nofollow/);
});

console.log(`roster: ${n} tests passed`);
