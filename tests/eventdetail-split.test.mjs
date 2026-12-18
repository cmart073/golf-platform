// EventDetail split (FL-11): the organizer event screen stays split into
// small card files under src/components/event/, so later changes stay small.
// Plain file reads; no JSX is run here (npm run build checks the imports).
// Run: node tests/eventdetail-split.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lines = (s) => s.split('\n').length;

const DIR = 'src/components/event';
const EXPECTED = [
  'format.jsx', 'HandicapEditor.jsx', 'StartingHoleEditor.jsx', 'SponsorSection.jsx',
  'TeamScorecard.jsx', 'JeffMartinAdminPanel.jsx', 'EventControlsCard.jsx',
  'GameSettingsCard.jsx', 'GameStandings.jsx', 'HoleSetupCard.jsx', 'TeamsCard.jsx', 'DangerZone.jsx',
];
const files = readdirSync(new URL(`../${DIR}/`, import.meta.url)).filter((f) => /\.jsx?$/.test(f));
const page = read('src/pages/EventDetail.jsx');

t('EventDetail.jsx stays under 400 lines', () => {
  assert.ok(lines(page) < 400, `EventDetail.jsx has ${lines(page)} lines`);
});

t('every card file exists and exports something', () => {
  for (const f of EXPECTED) {
    assert.ok(files.includes(f), `${DIR}/${f} is missing`);
    assert.match(read(`${DIR}/${f}`), /export (default )?function/, `${f} has no export`);
  }
});

t('no card file over 600 lines', () => {
  for (const f of files) {
    const n = lines(read(`${DIR}/${f}`));
    assert.ok(n <= 600, `${f} has ${n} lines`);
  }
});

t('card files never import from pages/', () => {
  for (const f of files) assert.doesNotMatch(read(`${DIR}/${f}`), /from ['"][^'"]*\/pages\//, `${f} imports a page`);
});

t('EventDetail.jsx uses the cards instead of local copies', () => {
  for (const name of ['TeamScorecard', 'JeffMartinAdminPanel', 'SponsorSection', 'HandicapEditor', 'StartingHoleEditor', 'StatusBadge', 'gameLabel']) {
    assert.doesNotMatch(page, new RegExp(`function ${name}\\b`), `EventDetail.jsx defines ${name} again`);
  }
  for (const card of ['EventControlsCard', 'GameSettingsCard', 'HoleSetupCard', 'TeamsCard', 'DangerZone', 'SponsorSection', 'JeffMartinAdminPanel']) {
    assert.match(page, new RegExp(`<${card}\\b`), `EventDetail.jsx no longer shows ${card}`);
  }
});

t('card order on the screen is unchanged', () => {
  const order = ['<AnnouncementSection', '<ShareResults', '<RematchCard', '<EmbedCard', '<EventControlsCard',
    '<RoundsCard', '<GameSettingsCard', '<EventRules', '<HoleSetupCard', '<JeffMartinAdminPanel',
    '<SponsorSection', '<TeamsCard', '<DangerZone'];
  let at = -1;
  for (const tag of order) {
    const i = page.indexOf(tag);
    assert.ok(i > at, `${tag} is out of order`);
    at = i;
  }
});

t('teams card keeps roster links, QR signs and the per-team editors', () => {
  const teams = read(`${DIR}/TeamsCard.jsx`);
  for (const s of ['<RosterLinks', 'qr-pack', '<HandicapEditor', '<StartingHoleEditor', '<TeamScorecard', "plan?.id !== 'group_free'"]) {
    assert.ok(teams.includes(s), `TeamsCard.jsx lost ${s}`);
  }
});
