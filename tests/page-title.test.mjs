// Tab titles per page (FL-45).
// Run with: node tests/page-title.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyTitle, pageTitle, DEFAULT_TITLE } from '../src/lib/usePageTitle.js';

let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('default title matches index.html', () => {
  const m = /<title>([^<]*)<\/title>/.exec(read('index.html'));
  assert.equal(m[1], DEFAULT_TITLE);
});

test('sets the page title and puts the default back on leave', () => {
  const doc = { title: DEFAULT_TITLE };
  const restore = applyTitle(doc, 'Log in');
  assert.equal(doc.title, 'Log in · Fairways Live');
  restore();
  assert.equal(doc.title, DEFAULT_TITLE);
  assert.equal(pageTitle(''), DEFAULT_TITLE);
  assert.equal(pageTitle(undefined), DEFAULT_TITLE);
  assert.doesNotThrow(() => applyTitle(null, 'x')());
});

test('leaving an admin sub-page puts "Admin" back, not the site default', () => {
  const doc = { title: DEFAULT_TITLE };
  const leaveAdmin = applyTitle(doc, 'Admin');
  const leaveQr = applyTitle(doc, 'QR signs');
  assert.equal(doc.title, 'QR signs · Fairways Live');
  leaveQr();
  assert.equal(doc.title, 'Admin · Fairways Live');
  leaveAdmin();
  assert.equal(doc.title, DEFAULT_TITLE);
});

const PAGES = [
  'src/pages/Legal.jsx', 'src/pages/NotFound.jsx', 'src/pages/Courses.jsx', 'src/pages/Pricing.jsx', 'src/pages/Sample.jsx', 'src/pages/Login.jsx', 'src/pages/Leaderboard.jsx', 'src/pages/TVMode.jsx',
  'src/pages/ResultsRecap.jsx', 'src/pages/SeasonStandings.jsx', 'src/pages/EmbedLeaderboard.jsx',
  'src/pages/ScoreEntry.jsx', 'src/pages/MatchScorer.jsx', 'src/pages/RosterFill.jsx',
  'src/pages/QRPack.jsx', 'src/pages/PrintResults.jsx', 'src/pages/SponsorReport.jsx', 'src/AreaRoutes.jsx',
];

test('every listed page sets its title with usePageTitle', () => {
  for (const p of PAGES) {
    const s = read(p);
    assert.match(s, /import \{ usePageTitle \} from '\.{1,2}\/(lib\/)?(\.\.\/lib\/)?usePageTitle\.js'|import \{ usePageTitle \} from '\.\/lib\/usePageTitle\.js'/, `${p} imports usePageTitle`);
    assert.match(s, /usePageTitle\(/, `${p} calls usePageTitle`);
    assert.doesNotMatch(s, /document\.title\s*=/, `${p} sets document.title directly`);
  }
  const legal = read('src/pages/Legal.jsx');
  for (const t of ['Privacy Policy', 'Terms of Service']) assert.ok(legal.includes(`usePageTitle('${t}')`), t);
  assert.ok(read('src/pages/NotFound.jsx').includes("usePageTitle('Page not found')"));
});

test('scorer and roster titles carry no team or player names', () => {
  for (const [p, t] of [['src/pages/ScoreEntry.jsx', 'Scorecard'], ['src/pages/MatchScorer.jsx', 'Scorecard'], ['src/pages/RosterFill.jsx', 'Team roster']]) {
    const calls = read(p).match(/usePageTitle\([^)]*\)/g) || [];
    assert.deepEqual(calls, [`usePageTitle('${t}')`], `${p} uses a fixed title`);
  }
});

test('headers carry no Permissions-Policy feature that Chrome logs as a console error', () => {
  const h = read('public/_headers');
  // interest-cohort (FLoC) was dropped by Chrome; naming it logs
  // "Error with Permissions-Policy header" on every page.
  assert.doesNotMatch(h, /interest-cohort|browsing-topics|document-domain/);
  assert.match(h, /Permissions-Policy: geolocation=\(self\)/);
});

for (const [name, fn] of queue) {
  try { await fn(); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nAll page title tests passed');
