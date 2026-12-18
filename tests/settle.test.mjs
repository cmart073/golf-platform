// FL-21: points tally math. Run: node tests/settle.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  moneyByGame, settle, buildTally, cleanValues, cleanUnit, formatAmount, signedAmount, tallyText, TALLY_GAMES,
} from '../functions/_settle.js';
import { computeGameResults } from '../functions/_game_scoring.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const sum = (o) => Object.values(o).reduce((s, v) => s + v, 0);
const teams = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, team_name: `P${i}` }));

t('skins are zero-sum with 2, 3 and 4 players', () => {
  for (const n of [2, 3, 4]) {
    const ts = teams(n);
    const res = { skins: ts.map((x, i) => ({ team_id: x.id, skins_won: i })) };
    const m = moneyByGame(res, { skins: 1 }, ts).skins;
    assert.equal(sum(m), 0, `n=${n}`);
    // Player 0 won 0 skins, everyone else's skins cost them 1 each.
    const total = (n * (n - 1)) / 2;
    assert.equal(m.t0, -100 * total);
  }
});

t('a skin is paid by every other player; carry-over left at the end pays nobody', () => {
  const ts = teams(3);
  const m = moneyByGame({ skins: [{ team_id: 't0', skins_won: 1 }, { team_id: 't1', skins_won: 0 }, { team_id: 't2', skins_won: 0 }] }, { skins: 2 }, ts).skins;
  assert.deepEqual(m, { t0: 400, t1: -200, t2: -200 });
  const none = moneyByGame({ skins: ts.map((x) => ({ team_id: x.id, skins_won: 0 })) }, { skins: 2 }, ts).skins;
  assert.deepEqual(none, { t0: 0, t1: 0, t2: 0 });
});

t('nassau: segment leader takes it, tie for the lead is a push, press adds a bet', () => {
  const ts = teams(3);
  const rows = (a, b, c) => [{ team_id: 't0', points: a }, { team_id: 't1', points: b }, { team_id: 't2', points: c }];
  const res = { nassau: { front: rows(3, 1, 1), back: rows(2, 2, 0), overall: rows(5, 3, 1) } };
  const m = moneyByGame(res, { nassau: 5 }, ts).nassau;
  assert.deepEqual(m, { t0: 2000, t1: -1000, t2: -1000 });
  res.nassau.presses = [{ results: rows(0, 0, 4) }];
  const p = moneyByGame(res, { nassau: 5 }, ts).nassau;
  assert.deepEqual(p, { t0: 1500, t1: -1500, t2: 0 });
  assert.equal(sum(p), 0);
});

t('wolf: value times points against the group average', () => {
  const ts = teams(4);
  const res = { wolf: { standings: [{ team_id: 't0', points: 12 }, { team_id: 't1', points: -4 }, { team_id: 't2', points: -4 }, { team_id: 't3', points: 0 }] } };
  const m = moneyByGame(res, { wolf: 1 }, ts).wolf;
  assert.equal(sum(m), 0);
  assert.equal(m.t0, 1100);
  assert.equal(m.t3, -100);
});

t('settle: at most n-1 payments and everyone ends at zero', () => {
  const cases = [
    { a: 500, b: -300, c: -200 },
    { a: 1, b: 1, c: 1, d: -3 },
    { a: 700, b: -100, c: -100, d: -100, e: -400 },
    { a: 0, b: 0 },
  ];
  for (const bal of cases) {
    const pays = settle(bal);
    const n = Object.keys(bal).length;
    assert.ok(pays.length <= n - 1, JSON.stringify(bal));
    const left = { ...bal };
    pays.forEach((p) => { left[p.from] += p.amount; left[p.to] -= p.amount; assert.ok(p.amount > 0); });
    Object.values(left).forEach((v) => assert.equal(v, 0));
  }
  assert.deepEqual(settle({}), []);
});

t('cents rounding still adds to zero', () => {
  const ts = teams(3);
  const res = { wolf: { standings: [{ team_id: 't0', points: 1 }, { team_id: 't1', points: 0 }, { team_id: 't2', points: 0 }] } };
  const m = moneyByGame(res, { wolf: 0.01 }, ts).wolf;
  assert.equal(sum(m), 0);
});

t('buildTally: nothing set means no tally; totals add to zero', () => {
  const ts = teams(3);
  const res = { skins: [{ team_id: 't0', skins_won: 2 }, { team_id: 't1', skins_won: 1 }, { team_id: 't2', skins_won: 0 }] };
  assert.equal(buildTally(res, {}, ts), null);
  assert.equal(buildTally(res, { values: { skins: 0 } }, ts), null);
  assert.equal(buildTally(res, { values: { skins: 1 } }, ts.slice(0, 1)), null);
  const tally = buildTally(res, { values: { skins: 1.5 }, unit: '$' }, ts);
  assert.equal(tally.unit, '$');
  assert.equal(tally.balances.reduce((s, b) => s + b.amount, 0), 0);
  assert.equal(tally.balances[0].team_name, 'P0');
  assert.ok(tally.payments.length <= 2);
  assert.ok(tally.rules.length === 1);
});

t('buildTally works on real scoring output', () => {
  const ts = [{ id: 'a', team_name: 'Mike', handicap_strokes: 0 }, { id: 'b', team_name: 'Dave', handicap_strokes: 0 }, { id: 'c', team_name: 'Sam', handicap_strokes: 0 }];
  const scores = [];
  [[4, 4, 5], [3, 5, 5], [5, 4, 3]].forEach((row, h) => row.forEach((s, i) => scores.push({ team_id: ts[i].id, hole_number: h + 1, strokes: s })));
  const event = { holes: 3, enabled_games_json: JSON.stringify(['skins', 'nassau']), bet_config_json: '{}' };
  const results = computeGameResults({ event, teams: ts, scores, manualPoints: [] });
  const tally = buildTally(results, { values: { skins: 1, nassau: 5 } }, ts);
  assert.equal(tally.balances.reduce((s, b) => s + b.amount, 0), 0);
  assert.ok(tally.payments.length <= 2);
});

t('cleanValues: games in the round only, 0 to 1000, 2 decimals', () => {
  assert.deepEqual(cleanValues({ skins: 1, nassau: '2.5', wolf: 0 }, TALLY_GAMES), { ok: true, values: { skins: 1, nassau: 2.5 } });
  assert.equal(cleanValues({ skins: 1 }, ['nassau']).ok, false);
  assert.equal(cleanValues({ stroke_play: 1 }, ['stroke_play']).ok, false);
  assert.equal(cleanValues({ skins: 5000 }, TALLY_GAMES).ok, false);
  assert.equal(cleanValues({ skins: -1 }, TALLY_GAMES).ok, false);
  assert.equal(cleanValues({ skins: 1.234 }, TALLY_GAMES).ok, false);
  assert.equal(cleanValues({ skins: 'abc' }, TALLY_GAMES).ok, false);
  assert.equal(cleanValues([1], TALLY_GAMES).ok, false);
  assert.equal(cleanValues(null, TALLY_GAMES).ok, false);
  assert.deepEqual(cleanValues({}, TALLY_GAMES), { ok: true, values: {} });
});

t('cleanUnit and amounts', () => {
  assert.deepEqual(cleanUnit('$'), { ok: true, unit: '$' });
  assert.deepEqual(cleanUnit(''), { ok: true, unit: null });
  assert.deepEqual(cleanUnit('points'), { ok: true, unit: null });
  assert.equal(cleanUnit('<b>').ok, false);
  assert.equal(cleanUnit('dollars').ok, false);
  assert.equal(formatAmount(600, '$'), '$6');
  assert.equal(formatAmount(-250, 'pts'), '2.50 pts');
  assert.equal(signedAmount(-400, '$'), '-$4');
  assert.equal(signedAmount(0, '$'), 'even');
});

t('copy text has totals and hand-offs and no links', () => {
  const ts = teams(2);
  const tally = buildTally({ skins: [{ team_id: 't0', skins_won: 3 }, { team_id: 't1', skins_won: 1 }] }, { values: { skins: 1 }, unit: '$' }, ts);
  const text = tallyText(tally, 'Saturday');
  assert.match(text, /P0: \+\$2/);
  assert.match(text, /P1 to P0: \$2/);
  assert.doesNotMatch(text, /https?:|venmo|paypal|cash ?app|zelle|@/i);
  assert.doesNotMatch(text, /money games?|side ?bets?|\bwager|gambl|\bbetting\b/i);
});

t('stakes route and tally never reach public pages', () => {
  const route = readFileSync(new URL('../functions/api/score/match/[scorerToken]/stakes.js', import.meta.url), 'utf8');
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(route, /hit\(db, `stakes:\$\{token\}`/);
  assert.match(route, /settleAllowed\(/);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = [...walk(join(root, 'functions/api/public')), join(root, 'src/pages/Leaderboard.jsx'), join(root, 'src/pages/TVMode.jsx')];
  assert.ok(files.length > 3);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /_settle\.js|_event_results|PointsTally|buildTally/, f);
});

console.log('settle tests passed');
