// FL-78: play-now wording on the booking form and the held-group welcome
// email; match play among 3 or 4 doesn't read like a 1v1 match.
// Run: node tests/play-now-wording.test.mjs
import { PLAN_IDS, playsNow } from '../src/lib/booking.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { welcomeEmail } from '../functions/_welcome.js';
import { guideFor, matchPlayTitle, GAME_GUIDE } from '../functions/_game_guide.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

t('held group welcome: keep using the scorecard link or group code', () => {
  const m = welcomeEmail({ name: 'Mike Jones', email: 'm@x.com', orgName: 'Tuesday Crew', plan: 'crew', held: true });
  assert.equal(m.subject, 'Your Fairways Live group is approved');
  assert.match(m.text, /Your Crew group Tuesday Crew is approved/);
  assert.match(m.text, /scorecard link or group code/);
  assert.doesNotMatch(m.text, /start your first round/);
  assert.match(m.text, /https:\/\/fairwayslive\.com\/manage/);
});

t('held trip welcome', () => {
  const m = welcomeEmail({ name: 'Al', email: 'a@x.com', orgName: 'Vegas 2027', plan: 'trip', held: true });
  assert.match(m.text, /Your Trip pass for Vegas 2027 is approved/);
  assert.match(m.text, /up to 4 days within one week/);
  assert.equal(m.subject, 'Your Fairways Live group is approved');
});

t('other welcomes unchanged', () => {
  const g = welcomeEmail({ name: 'Al', email: 'a@x.com', orgName: 'X', plan: 'crew' });
  assert.equal(g.subject, 'Your Fairways Live account is ready');
  assert.match(g.text, /start your first round/);
  const o = welcomeEmail({ name: 'Al', email: 'a@x.com', orgName: 'X', plan: 'full', held: true });
  assert.equal(o.subject, 'Your Fairways Live account is ready');
  assert.match(read('functions/owner/api/leads/[leadId]/approve.js'), /plan, held: true \}\)/);
});

t('booking fine print: play-now plans say play now, one invoice', () => {
  const src = read('src/pages/Book.jsx');
  assert.match(src, /No payment now\. You can start playing right after this/);
  assert.match(src, /I send one invoice for the \$\{id === 'trip' \? 'trip' : 'season'\}\./);
  assert.deepEqual(PLAN_IDS.filter(playsNow), ['foursome', 'crew', 'trip']);
  assert.doesNotMatch(src, /Peoria/);
});

t('match play with more than two sides says "most holes won"', () => {
  assert.equal(matchPlayTitle(4), 'Match play (most holes won, all 4 players)');
  assert.equal(matchPlayTitle(2), 'Match Play');
  assert.ok(guideFor('match_play', { entries: 4 }).scoring.some((l) => l.includes('all 4 players')));
  assert.deepEqual(guideFor('match_play', { entries: 2 }).scoring, GAME_GUIDE.match_play.scoring);
  assert.deepEqual(guideFor('match_play').scoring, GAME_GUIDE.match_play.scoring);
  assert.match(read('src/components/FreeStart.jsx'), /With 3 or 4 players, match play counts who wins the most holes outright\./);
  assert.match(read('src/scorecard/Standings.jsx'), /matchPlayTitle\(parts\[0\]\.rows\.length\)/);
});
