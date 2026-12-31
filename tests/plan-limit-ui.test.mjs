// Plan limit notes on the Teams card and Sponsors (FL-61).
// A refused add (player cap, sponsor gate) shows PlanLimitNote with
// "Ask to move up" / "Book an Outing" instead of a toast or alert().
// File checks plus a server render of PlanLimitNote (esbuild, no browser).
// Run: node tests/plan-limit-ui.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const DIR = 'src/components/event';

const teams = read(`${DIR}/TeamsCard.jsx`);
const card = read(`${DIR}/TeamScorecard.jsx`);
const sponsors = read(`${DIR}/SponsorSection.jsx`);
const handicap = read(`${DIR}/HandicapEditor.jsx`);
const roster = read('src/components/RosterLinks.jsx');
const page = read('src/pages/EventDetail.jsx');
const css = read('src/index.css');

t('no alert() left in the event cards', () => {
  for (const f of readdirSync(new URL(`../${DIR}/`, import.meta.url)).filter((x) => /\.jsx?$/.test(x))) {
    assert.doesNotMatch(read(`${DIR}/${f}`), /(^|[^.\w])alert\(/m, `${f} still calls alert()`);
  }
});

t('every catch in TeamsCard goes through onFail', () => {
  const catches = teams.match(/catch \(e\) \{[^}]*\}/g) || [];
  assert.ok(catches.length >= 3, 'expected add, import and delete catches');
  for (const c of catches) assert.match(c, /onFail\(e\)/, `catch not routed: ${c}`);
  assert.match(teams, /e && e\.planLimit\) setLimitError\(e\)/);
});

t('TeamsCard shows PlanLimitNote above the add form, closable', () => {
  const note = teams.indexOf('<PlanLimitNote');
  const add = teams.indexOf('{/* Add single team */}');
  assert.ok(note > 0 && add > note, 'note should sit above the add form');
  assert.match(teams, /className="plan-limit-close"[^>]*onClick=\{\(\) => setLimitError\(null\)\}/);
  assert.equal((teams.match(/<PlanLimitNote/g) || []).length, 1, 'one note slot for the card');
});

t('TeamsCard hands onFail to the scorecard, handicap and roster editors', () => {
  assert.match(teams, /<TeamScorecard[^>]*onFail=\{onFail\}/);
  assert.match(teams, /<HandicapEditor[\s\S]*?onFail=\{onFail\}/);
  assert.match(teams, /<RosterLinks[^>]*onFail=\{onFail\}/);
});

t('TeamScorecard and HandicapEditor fall back to the toast without onFail', () => {
  assert.match(card, /onFail\) onFail\(e\); else showToast\('Error: ' \+ e\.message\)/);
  assert.doesNotMatch(card, /catch \(e\) \{ showToast\(/);
  assert.match(handicap, /if \(onFail\) onFail\(e\); else showToast/);
  assert.match(roster, /e\?\.planLimit && onFail\) onFail\(e\)/);
});

t('SponsorSection uses PlanLimitNote for plan limits and a red line otherwise', () => {
  assert.match(sponsors, /import PlanLimitNote from '\.\.\/PlanLimitNote\.jsx'/);
  assert.match(sponsors, /e && e\.planLimit\) \{ setLimitError\(e\)/);
  assert.match(sponsors, /className="sponsor-error" role="alert"/);
  assert.match(sponsors, /Sponsor logos come with the Outing plan/, 'locked block stays');
});

t('EventDetail passes the org id and name down', () => {
  assert.match(page, /<SponsorSection[\s\S]*?orgId=\{event\.org_id \|\| null\} orgName=\{org\?\.name \|\| ''\}/);
  assert.match(page, /<TeamsCard [^>]*orgName=\{org\?\.name \|\| ''\}/);
  assert.match(page, /<EventControlsCard [^>]*orgName=\{org\?\.name \|\| ''\}/);
});

t('one CSS class carries the red box (no inline copies)', () => {
  assert.match(css, /\.plan-limit-note \{[^}]*background: var\(--red-50/);
  for (const f of ['TeamsCard.jsx', 'EventControlsCard.jsx', 'SponsorSection.jsx']) {
    assert.doesNotMatch(read(`${DIR}/${f}`), /plan-limit-note" style=/, `${f} keeps an inline style`);
  }
});

// Render PlanLimitNote on the server: esbuild bundles our code into
// node_modules/.cache (packages stay external, so react resolves normally).
let notePromise = null;
async function loadNote() {
  const entry = fileURLToPath(new URL('../src/components/PlanLimitNote.jsx', import.meta.url));
  const outDir = new URL('../node_modules/.cache/plan-limit-ui/', import.meta.url);
  mkdirSync(outDir, { recursive: true });
  const outfile = fileURLToPath(new URL('note.mjs', outDir));
  await build({
    entryPoints: [entry], bundle: true, outfile, format: 'esm', platform: 'node',
    jsx: 'automatic', loader: { '.js': 'jsx' }, packages: 'external', logLevel: 'silent',
  });
  return import(pathToFileURL(outfile).href + '?t=' + Date.now());
}
async function renderNote(error, props = {}) {
  notePromise ||= loadNote();
  const mod = await notePromise;
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  return renderToStaticMarkup(React.createElement(mod.default, { error, ...props }));
}

t('render: Crew player cap with an org shows the "Ask to move up" button', async () => {
  const html = await renderNote(
    { message: 'Your Crew plan covers up to 16 players in an event.', planLimit: true, upgradePlan: 'league', currentPlan: 'group_crew' },
    { orgId: 'org_1', orgName: 'Tuesday Crew', className: 'plan-limit-note' },
  );
  assert.match(html, /class="plan-limit-note"/);
  assert.match(html, /16 players/);
  assert.match(html, /<button[^>]*plan-up-btn[^>]*>Ask to move up<\/button>/);
});

t('render: sponsor gate on a group plan shows "Book an Outing"', async () => {
  const html = await renderNote({ message: 'Sponsor logos come with the Outing plan.', planLimit: true, bookPlan: 'outing', groupPlan: true }, { orgId: 'org_1' });
  assert.match(html, /href="\/\?plan=outing#book"[^>]*>Book an Outing</);
});

t('render: no org means an email link, not the button', async () => {
  const html = await renderNote({ message: 'Cap reached.', planLimit: true, upgradePlan: 'crew' });
  assert.match(html, /href="mailto:[^"]+"[^>]*>Ask to move up</);
  assert.doesNotMatch(html, /<button/);
});

for (const [name, fn] of tests) { await fn(); console.log('PASS', name); }
