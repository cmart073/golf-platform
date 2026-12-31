// FL-94: the start page's rules, run beside the server's own. The form may
// never send something the server refuses for a reason the form knows, and
// never refuse something the server takes.
// Run: node tests/start-page.test.mjs
import assert from 'node:assert/strict';
import { startFromOldLink, START_PATH, START_AGAIN } from '../src/lib/startLinks.js';
import { BLANK, STANDARD_PARS, checkStart, named, sameAgain, shapeOf, startBody } from '../src/lib/startCheck.js';
import { cleanStart, STANDARD_PARS as SERVER_PARS, MAX_STROKES as SERVER_STROKES } from '../functions/_free_start.js';
import { MAX_STROKES } from '../src/lib/startCheck.js';
import { GROUP_PLANS } from '../functions/_season.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('old links: free goes to /start with the rest kept, everything else stays', () => {
  assert.equal(startFromOldLink('?plan=free'), '/start');
  assert.equal(startFromOldLink('?plan=free&again=1'), START_AGAIN);
  assert.equal(startFromOldLink('?utm_source=ig&plan=free&utm_medium=bio'), '/start?utm_source=ig&utm_medium=bio');
  for (const s of ['', '?', '?plan=foursome', '?plan=FREE', '?plan=freebie', '?again=1', '?x=plan%3Dfree', undefined]) assert.equal(startFromOldLink(s), null, String(s));
  // Whatever is in the link, it can only ever lead to our own start page.
  for (const s of ['?plan=free&next=//evil.example', '?plan=free&//evil.example', '?plan=free&%0d%0aX=1']) assert.ok(startFromOldLink(s).startsWith(`${START_PATH}?`), s);
});

t('the same card and the same most strokes as the server', () => {
  assert.deepEqual(STANDARD_PARS, SERVER_PARS);
  assert.equal(MAX_STROKES, SERVER_STROKES);
});

t('messages by box', () => {
  assert.deepEqual(Object.keys(checkStart(BLANK)), ['p0', 'p1']);
  assert.deepEqual(checkStart({ ...BLANK, players: ['Mike', 'Dave'] }), {});
  assert.deepEqual(Object.keys(checkStart({ ...BLANK, players: ['Mike', '', 'Tom'] })), ['p1']);
  assert.deepEqual(Object.keys(checkStart({ ...BLANK, players: ['Mike', 'Dave', '', ' mike '] })), ['p3']);
  assert.deepEqual(Object.keys(checkStart({ ...BLANK, players: ['A', 'B', 'C', 'D', 'E'] })), ['p4']);
  const gone = { ...BLANK, players: ['Mike', 'Dave', ''], strokes_count: 2, strokes_to: '2' };
  assert.deepEqual(Object.keys(checkStart(gone)), ['strokes']);
});

t('blank boxes in between: strokes still reach the right player', () => {
  const f = { ...BLANK, players: ['Mike', 'Dave', '', 'Joe'], strokes_count: 4, strokes_to: '3' };
  const b = startBody(f);
  assert.equal(b.strokes_to, 3);
  const s = cleanStart(b);
  assert.deepEqual(Object.fromEntries(s.players.map((p, i) => [p, s.handicaps[i]])), { Mike: 0, Dave: 0, Joe: 4 });
});

t('the names from this phone, or nothing', () => {
  assert.deepEqual(sameAgain({ players: ['A', 'B', 'C'] }), ['A', 'B', 'C']);
  for (const bad of [null, {}, { players: 'A,B' }, { players: ['A'] }, { players: ['A', 'B', 'C', 'D', 'E'] }]) assert.equal(sameAgain(bad), null);
});

// 20,000 made-up forms, filled in every which way.
t('the form and the server agree on what can start', () => {
  let seed = 94;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const NAMES = ['Mike', 'Dave', ' dave', 'Tom', 'Joe', 'Al', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', '', '', ' ', '<>', 'Jo<b>', '\u0007', 'José', 'x'.repeat(40)];
  const PLANS = [
    { cap: 4, isTrip: false, server: {} },
    { cap: GROUP_PLANS.crew.players, planName: 'Your Crew', isTrip: false, server: { maxPlayers: GROUP_PLANS.crew.players, planName: 'Crew' } },
    { cap: GROUP_PLANS.trip.players, planName: 'Your Trip pass', isTrip: true, server: { maxPlayers: GROUP_PLANS.trip.players, planName: 'Trip pass', allowTeams: true } },
  ];
  let ok = 0; let no = 0;
  for (let i = 0; i < 20000; i++) {
    const plan = PLANS[rnd(3)];
    const boxes = 2 + rnd(Math.min(plan.cap, 9) - 1);
    const unique = rnd(2);
    const f = {
      ...BLANK,
      players: Array.from({ length: boxes }, (_, k) => (unique ? (k > 1 && !rnd(4) ? '' : `P${k}`) : NAMES[rnd(NAMES.length)])),
      teams: String(1 + rnd(4)), game: rnd(2) ? 'match_play' : 'stroke_play', skins: !!rnd(2), skins_carryover: !!rnd(2),
      holes: rnd(2) ? '18' : '9', strokes_count: rnd(3) ? 0 : 1 + rnd(36), strokes_to: String(rnd(boxes)),
    };
    const err = checkStart(f, plan);
    const s = cleanStart(startBody(f, { isTrip: plan.isTrip, pars: rnd(4) ? null : STANDARD_PARS }), plan.server);
    assert.equal(Object.keys(err).length > 0, !!s.error, `${JSON.stringify(f)} form: ${JSON.stringify(err)} server: ${s.error}`);
    if (s.error) { no += 1; continue; }
    ok += 1;
    const shape = shapeOf(f, plan);
    assert.deepEqual(s.players, named(f.players).map((p) => p.name));
    assert.equal(s.games[0], shape.game);
    assert.equal(s.games.includes('skins'), f.skins);
    assert.equal(s.skinsCarryover, !f.skins || f.skins_carryover);
    assert.equal(s.holes, Number(f.holes));
    assert.equal(s.teamSize, shape.teamSize);
    if (!shape.teams && f.strokes_count) assert.equal(s.handicaps[s.players.indexOf(named(f.players).find((p) => String(p.box) === f.strokes_to).name)], f.strokes_count);
    else assert.ok(s.handicaps.every((h) => h === 0));
  }
  assert.ok(ok > 3000 && no > 3000, `${ok} started, ${no} refused`);
});
