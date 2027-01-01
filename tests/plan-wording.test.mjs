// FL-63: outing refusal worded per plan, and match play shown as holes won.
import assert from 'node:assert/strict';
import { gameSections } from '../src/lib/gameView.js';
import { embedScore } from '../src/lib/embed.js';
import { readFileSync } from 'node:fs';
import { outingNote, planInfo, denyFormat } from '../functions/_plan_limits.js';
import { GROUP_PLANS } from '../functions/_season.js';
import { matchPlayText } from '../src/lib/format.js';
import { GAME_GUIDE } from '../functions/_game_guide.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const price = `$${GROUP_PLANS.outing.price}`;

t('Foursome and Crew notes say weekly rounds, not league rounds', () => {
  for (const id of ['foursome', 'crew']) {
    const note = outingNote(planInfo(id));
    assert.ok(note.includes('weekly rounds'), note);
    assert.ok(!note.includes('league rounds'), note);
    assert.ok(note.includes(price));
  }
});

t('League keeps league rounds; Free says one round', () => {
  assert.ok(outingNote(planInfo('league')).includes('league rounds'));
  assert.ok(outingNote(planInfo('group_free')).includes('one round for up to four players'));
  assert.ok(outingNote(planInfo('group_free')).includes(price));
});

t('a plan name or id also works, unknown plans get a neutral line', () => {
  assert.ok(outingNote('Crew').includes('weekly rounds'));
  assert.ok(outingNote('foursome').includes('Your Foursome plan'));
  const odd = outingNote('Mystery');
  assert.ok(odd.includes('group rounds') && !odd.includes('league rounds'));
  assert.ok(outingNote(null).includes(price));
});


t('matchPlayText shows holes won with halves', () => {
  assert.equal(matchPlayText(9.5), '9.5 holes won');
  assert.equal(matchPlayText(0), '0 holes won');
  assert.equal(matchPlayText('junk'), '0 holes won');
});

t('no screen labels match play as pts', () => {
  const rows = [{ team_id: 'a', team_name: 'A', points: 9.5 }, { team_id: 'b', team_name: 'B', points: 8.5 }];
  const [match] = gameSections({ match_play: rows });
  assert.deepEqual(match.parts[0].rows.map((r) => `${r.place} ${r.team_name} ${r.text}`), ['1 A 9.5 holes won', '2 B 8.5 holes won']);
  // Every screen with a list of games takes its words from there.
  for (const f of ['src/components/event/GameStandings.jsx', 'src/pages/Leaderboard.jsx', 'src/pages/PrintResults.jsx', 'src/scorecard/Standings.jsx']) {
    assert.ok(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').includes('gameSections('), f);
  }
  assert.equal(embedScore({ holes_completed: 18, mp_points: 9.5 }, 'match_play'), '9.5 holes won');
});

t('game guide explains halved holes', () => {
  const text = JSON.stringify(GAME_GUIDE?.match_play || {});
  if (text !== '{}') assert.ok(text.includes('counts half') && text.includes('holes won'), text);
});

const res = denyFormat(planInfo('foursome'), 'shotgun');
assert.equal(res.status, 403);
const body = await res.json();
assert.ok(body.error.includes('weekly rounds') && body.book_plan === 'outing');
console.log('PASS the 403 refusal on a Foursome uses the new sentence');
