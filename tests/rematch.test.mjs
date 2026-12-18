// FL-18 Rematch: plan flag, entries copied from a finished round, admin
// rematch defaults. Run: node tests/rematch.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLAN_FEATURES, featureNote, planInfo } from '../functions/_plan_limits.js';
import { rematchEntries } from '../functions/_free_start.js';
import { rematchDefaults, todayCentral } from '../src/lib/rematch.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('rematch is paid: Foursome and up, never Free', () => {
  assert.equal(PLAN_FEATURES.group_free.rematch, false);
  for (const id of ['foursome', 'crew', 'league', 'full']) assert.equal(PLAN_FEATURES[id].rematch, true, id);
  assert.equal(planInfo('group_free').features.rematch, false);
  assert.match(featureNote('Group Free', 'rematch'), /Rematches come with the Foursome plan/);
});

t('entries keep names, players and handicap strokes', () => {
  const e = rematchEntries([
    { team_name: 'Mike', players_json: '["Mike"]', handicap_strokes: 0 },
    { team_name: 'The Pros', players_json: '[{"name":"Ann"},"Bo"]', handicap_strokes: 3 },
    { team_name: 'Solo', players_json: null, handicap_strokes: null },
  ]);
  assert.deepEqual(e, [
    { team_name: 'Mike', players: ['Mike'], handicap_strokes: 0 },
    { team_name: 'The Pros', players: ['Ann', 'Bo'], handicap_strokes: 3 },
    { team_name: 'Solo', players: ['Solo'], handicap_strokes: 0 },
  ]);
});

t('entries are plain text, and broken rows are skipped', () => {
  const e = rematchEntries([
    { team_name: '<b>x</b>', players_json: '["<img src=x>", "  "]' },
    { team_name: '', players_json: 'not json' },
    { team_name: 'Ok', players_json: '{"a":1}' },
  ]);
  assert.equal(e.length, 2);
  assert.ok(!JSON.stringify(e).includes('<'));
  assert.deepEqual(e[1], { team_name: 'Ok', players: ['Ok'], handicap_strokes: 0 });
  assert.deepEqual(rematchEntries(null), []);
});

t('admin rematch is dated today (Central) with its own slug', () => {
  const at = new Date('2026-12-18T03:00:00Z'); // 9 PM Dec 17 in Chicago
  assert.equal(todayCentral(at), '2026-12-17');
  const d = rematchDefaults({ slug: 'thursday-skins', name: 'Thursday skins' }, at);
  assert.deepEqual(d, { date: '2026-12-17', slug: 'thursday-skins-2026-12-17', name: 'Thursday skins (rematch 12/17)' });
  const again = rematchDefaults({ slug: d.slug, name: d.name }, new Date('2026-12-25T15:00:00Z'));
  assert.equal(again.slug, 'thursday-skins-2026-12-25');
  assert.equal(again.name, 'Thursday skins (rematch 12/25)');
  assert.match(rematchDefaults({}, at).slug, /^event-2026-12-17$/);
});

t('round route: Free is told to upgrade, paid groups run their rounds', () => {
  const src = readFileSync(new URL('../functions/api/score/match/[scorerToken]/round.js', import.meta.url), 'utf8');
  assert.match(src, /plan\.features\.rematch/);
  assert.match(src, /upgrade: true/);
  assert.match(src, /org_id = \? AND slug = \?/); // source round must be in the same group
  assert.ok(!src.includes("group_plan !== 'group_free'"));
});
