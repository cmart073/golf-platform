// FL-14: Free group codes and the Log in page's link parser.
import assert from 'node:assert/strict';
import { WORDS, makeCode, normalizeCode, looksLikeCode, hashCode } from '../functions/_group_code.js';
import { parseScorecardLink } from '../src/lib/freeRound.js';

const t = async (name, fn) => { await fn(); console.log('PASS', name); };

await t('word list is lower case words with no repeats', () => {
  assert.ok(WORDS.length >= 200);
  assert.equal(new Set(WORDS).size, WORDS.length);
  for (const w of WORDS) assert.match(w, /^[a-z]{2,12}$/);
});

await t('codes are three known words and two digits', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const c = makeCode();
    assert.match(c, /^[a-z]+-[a-z]+-[a-z]+-[1-9][0-9]$/);
    assert.ok(looksLikeCode(c), c);
    seen.add(c);
  }
  assert.ok(seen.size > 490, 'codes repeat too often');
});

await t('what people type is cleaned to the same code', () => {
  assert.equal(normalizeCode(' Maple Birdie_river 47 '), 'maple-birdie-river-47');
  assert.equal(normalizeCode('MAPLE--birdie--RIVER--47'), 'maple-birdie-river-47');
  assert.equal(normalizeCode('maple-birdie-river-47.'), 'maple-birdie-river-47');
  assert.equal(normalizeCode(null), '');
  assert.ok(looksLikeCode('maple-birdie-river-47'));
  assert.ok(!looksLikeCode('maple-birdie-notaword-47'));
  assert.ok(!looksLikeCode('maple-birdie-river'));
  assert.ok(!looksLikeCode("' or 1=1 --"));
});

await t('hash is stable, hex and differs per code', async () => {
  const a = await hashCode('maple-birdie-river-47');
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await hashCode('maple-birdie-river-47'));
  assert.notEqual(a, await hashCode('maple-birdie-river-48'));
});

await t('pasted scorecard links stay on this site', () => {
  const o = 'https://fairwayslive.com';
  const tok = 'A'.repeat(32);
  assert.equal(parseScorecardLink(`https://fairwayslive.com/match/${tok}`, o), `/match/${tok}`);
  assert.equal(parseScorecardLink(`fairwayslive.com/match/${tok}`, o), `/match/${tok}`);
  assert.equal(parseScorecardLink(`/score/${tok}/`, o), `/score/${tok}`);
  assert.equal(parseScorecardLink(`https://evil.example/match/${tok}`, o), null);
  assert.equal(parseScorecardLink(`//evil.example/match/${tok}`, o), null);
  assert.equal(parseScorecardLink(`javascript:alert(1)`, o), null);
  assert.equal(parseScorecardLink(`https://fairwayslive.com/admin`, o), null);
  assert.equal(parseScorecardLink('maple-birdie-river-47', o), null);
  assert.equal(parseScorecardLink('', o), null);
});

console.log('All group code tests passed');
