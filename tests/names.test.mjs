// Player names on public pages (FL-30): shortening, mode rules, season
// view rekeying, noindex headers and the Terms/Privacy lines.
// Run: node tests/names.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { shortName, nameMode, applyName, cleanNameDisplay, shortenSeasonView } from '../functions/_names.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

t('shortName: two and three words', () => {
  assert.equal(shortName('Chris Martin'), 'Chris M.');
  assert.equal(shortName('Mary Ann Smith'), 'Mary S.');
  assert.equal(shortName('john smith'), 'john S.');
});
t('shortName: single words, blanks and spaces', () => {
  assert.equal(shortName('Bob'), 'Bob');
  assert.equal(shortName(''), '');
  assert.equal(shortName(null), '');
  assert.equal(shortName('   Pat    Lee  '), 'Pat L.');
});
t('shortName: pairs and lists keep their joiners', () => {
  assert.equal(shortName('Mike Jones & Dave Smith'), 'Mike J. & Dave S.');
  assert.equal(shortName('Smith/Jones'), 'Smith/Jones');
  assert.equal(shortName('Al Bee, Cy Dee'), 'Al B., Cy D.');
  assert.equal(shortName('Al Bee and Cy Dee'), 'Al B. and Cy D.');
  assert.equal(shortName('Andrew Fox'), 'Andrew F.');
});
t('shortName: suffixes and punctuation', () => {
  assert.equal(shortName('John Smith Jr.'), 'John S.');
  assert.equal(shortName("Ana O'Neil"), 'Ana O.');
  assert.ok(shortName('x '.repeat(200)).length <= 80);
});
t('nameMode: Free always short, paid by setting, default full', () => {
  assert.equal(nameMode('group_free', 'full'), 'short');
  assert.equal(nameMode('group_free', undefined), 'short');
  assert.equal(nameMode('full', undefined), 'full');
  assert.equal(nameMode('foursome', 'full'), 'full');
  assert.equal(nameMode('crew', 'short'), 'short');
  assert.equal(nameMode(null, 'bogus'), 'full');
  assert.equal(applyName('full', 'Chris Martin'), 'Chris Martin');
  assert.equal(applyName('short', 'Chris Martin'), 'Chris M.');
});
t('cleanNameDisplay whitelists values', () => {
  assert.equal(cleanNameDisplay('full'), 'full');
  assert.equal(cleanNameDisplay('short'), 'short');
  for (const v of ['Short', '', null, 1, 'none', "short'; --"]) assert.equal(cleanNameDisplay(v), null);
});
t('shortenSeasonView: no full name or name-based key is left', () => {
  const view = {
    rounds: [{ event_id: 'e1', entries: [{ team_name: 'Chris Martin', players: [{ key: 'chris martin', name: 'Chris Martin' }, { key: 'dave smith', name: 'Dave Smith' }] }] }],
    standings: [{
      key: 'chris martin', name: 'Chris Martin',
      history: [{ team_name: 'Chris Martin', partners: ['Dave Smith'] }],
      rivals: [{ key: 'pat lee', name: 'Pat Lee', w: 1 }],
      partners: [{ key: 'dave smith', name: 'Dave Smith', rounds: 1 }],
    }],
  };
  const out = shortenSeasonView(view);
  const txt = JSON.stringify(out);
  for (const bad of ['Martin', 'Smith', 'Lee', 'chris martin', 'dave smith', 'pat lee']) assert.ok(!txt.includes(bad), bad);
  assert.equal(out.standings[0].name, 'Chris M.');
  assert.equal(out.standings[0].key, out.rounds[0].entries[0].players[0].key);
  assert.equal(out.standings[0].partners[0].key, out.rounds[0].entries[0].players[1].key);
  assert.notEqual(out.standings[0].key, out.standings[0].rivals[0].key);
});

t('public APIs shorten on the server', () => {
  const lb = read('functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js');
  assert.match(lb, /nameMode\(org\.group_plan, event\.name_display\)/);
  assert.match(lb, /group_plan FROM organizations/);
  const se = read('functions/api/public/org/[orgSlug]/season.js');
  assert.match(se, /shortenSeasonView/);
  assert.ok(existsSync(new URL('../functions/api/admin/events/[eventId]/name-display.js', import.meta.url)));
  assert.ok(existsSync(new URL('../migrations/0027_name_display.sql', import.meta.url)));
  assert.match(read('migrations/0027_name_display.sql'), /ADD COLUMN name_display TEXT NOT NULL DEFAULT 'full'/);
  assert.doesNotMatch(read('migrations/0027_name_display.sql'), /DROP|DELETE|RENAME|UPDATE/i);
});

t('noindex headers on season, results and Free pages only', () => {
  const h = read('public/_headers');
  for (const p of ['/o/:org/season', '/o/:org/e/:event/results', '/o/g-*']) {
    const re = new RegExp(`^${p.replace(/[*.]/g, (c) => '\\' + c)}\\n\\s+X-Robots-Tag: noindex, nofollow`, 'm');
    assert.match(h, re, p);
  }
  assert.doesNotMatch(h, /^\/o\/\*\n/m);
  assert.doesNotMatch(h, /^\/o\/:org\/e\/:event\n/m);
});

t('Terms and Privacy carry the organizer promise and removal line', () => {
  const l = read('src/pages/Legal.jsx');
  assert.match(l, /you confirm that each player has agreed to appear by name on a public leaderboard/);
  assert.match(l, /By creating an event, starting a round or using a scorecard, you agree to these terms\./);
  assert.match(l, /A player or parent can ask us to shorten or remove a name by emailing <a href=\{CONTACT_MAILTO\}>\{CONTACT_EMAIL\}<\/a>/);
  assert.doesNotMatch(l, /LAST_UPDATED = 'December 16, 2026'/);
});

t('agree line under Free start, booking form and wizard', () => {
  assert.match(read('src/components/AgreeLine.jsx'), /By continuing you agree to the <Link to="\/terms">Terms<\/Link> and <Link to="\/privacy">Privacy policy<\/Link>\./);
  assert.match(read('src/components/FreeStart.jsx'), /<AgreeLine \/>/);
  assert.match(read('src/pages/Landing.jsx'), /<AgreeLine \/>/);
  assert.match(read('src/pages/EventWizard.jsx'), /<AgreeLine /);
  assert.doesNotMatch(read('src/components/AgreeLine.jsx'), /type="checkbox"/);
});

console.log('names tests done');
