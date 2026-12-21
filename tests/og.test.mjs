// FL-66: link previews and the shared result line.
// Run: node tests/og.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ogFor, escapeAttr, OG_DESCRIPTION } from '../functions/_og.js';
import { resultLine, shareText } from '../src/lib/shareResult.js';
import { cleanReferral } from '../functions/_referral.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('Free board: short names, live', () => {
  const o = ogFor({ groupPlan: 'group_free', eventName: 'Round on Dec 20', status: 'live', teamNames: ['Mike Rogers', 'Dan Kelly'] });
  assert.equal(o.title, 'Mike R. vs Dan K., live');
  assert.equal(o.description, OG_DESCRIPTION);
  assert.doesNotMatch(o.title, /Rogers|Kelly/);
});

t('Free with four players and the results page', () => {
  const o = ogFor({ groupPlan: 'group_free', eventName: 'x', status: 'completed', teamNames: ['A One', 'B Two', 'C Three', 'D Four'], results: true });
  assert.equal(o.title, 'A O. vs B T. vs C T. vs D F.: results');
});

t('outing board: event name only, never team names', () => {
  const o = ogFor({ groupPlan: 'outing', eventName: 'Spring Scramble', status: 'live', teamNames: ['Team Magnolia', 'Team Cypress'] });
  assert.equal(o.title, 'Spring Scramble, live');
  const legacy = ogFor({ groupPlan: null, eventName: 'Club Day', status: 'draft', teamNames: ['A', 'B'] });
  assert.equal(legacy.title, 'Club Day');
});

t('a big group uses the event name; paid groups keep their name setting', () => {
  const many = ogFor({ groupPlan: 'crew', eventName: 'Saturday', status: 'live', teamNames: ['A', 'B', 'C', 'D', 'E'] });
  assert.equal(many.title, 'Saturday, live');
  const full = ogFor({ groupPlan: 'foursome', nameDisplay: 'full', eventName: 'R', status: 'live', teamNames: ['Mike Rogers', 'Dan Kelly'] });
  assert.equal(full.title, 'Mike Rogers vs Dan Kelly, live');
});

t('titles are plain one-line text, capped, and escaping is available', () => {
  const o = ogFor({ groupPlan: 'outing', eventName: 'A\u0000\nB '.repeat(40), status: 'live' });
  assert.ok(o.title.length <= 90);
  assert.doesNotMatch(o.title, /[\u0000-\u001f]/);
  assert.equal(escapeAttr('"a" <b> & c'), '&quot;a&quot; &lt;b&gt; &amp; c');
});

t('the og function only covers the two public pages', () => {
  const routes = JSON.parse(readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'));
  assert.ok(routes.include.includes('/api/*') && routes.include.includes('/o/*'));
  assert.ok(!routes.include.includes('/*'), 'functions must not run on every page');
  const lb = readFileSync(new URL('../functions/o/[orgSlug]/e/[eventSlug]/index.js', import.meta.url), 'utf8');
  assert.match(lb, /export const onRequestGet/);
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(headers, /\/o\/:org\/e\/:event\/results\n  X-Robots-Tag: noindex, nofollow/);
});

t('share line: match play, stroke play, ties; short names', () => {
  assert.equal(resultLine({ matchPlay: [{ team_name: 'Mike Rogers', points: 7 }, { team_name: 'Dan Kelly', points: 5 }] }), 'Mike R. won the match, 7 holes won');
  assert.equal(resultLine({ matchPlay: [{ team_name: 'A', points: 6 }, { team_name: 'B', points: 6 }] }), 'A and B tied the match');
  assert.equal(resultLine({ strokePlay: [{ team_name: 'Mike Rogers', gross: 78, net: 6, holes: 18 }, { team_name: 'Dan', gross: 82, net: 10, holes: 18 }] }), 'Mike R. won with 78');
  assert.equal(resultLine({ strokePlay: [{ team_name: 'Mike Rogers', gross: 78, net: 6, holes: 18 }], short: false }), 'Mike Rogers shot 78');
  assert.equal(shareText('A won', 'https://x/o/g/e/r/results'), 'A won. Results: https://x/o/g/e/r/results');
});

t('bookings accept the group-board referral', () => {
  assert.deepEqual(cleanReferral('g-abc', 'grp'), { ref: 'g-abc', via: 'grp' });
});
