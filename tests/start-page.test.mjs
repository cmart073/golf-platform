// FL-94: the start page's rules, run beside the server's own. The form may
// never send something the server refuses for a reason the form knows, and
// never refuse something the server takes.
// Run: node tests/start-page.test.mjs
import assert from 'node:assert/strict';
import { startFromOldLink, START_PATH, START_AGAIN } from '../src/lib/startLinks.js';
import { BLANK, STANDARD_PARS, checkStart, named, sameAgain, shapeOf, startBody, startTrouble, usesMore, withCourse } from '../src/lib/startCheck.js';
import { roundToReturnTo, saveFreeRound, savedFreeRound } from '../src/lib/freeRound.js';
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

t('a picked course goes with the form, and nine holes that came with it leave with it', () => {
  const nine = { id: 'c9', name: 'Nine', holes: 9, par: 36 }; const full = { id: 'c18', name: 'Full', holes: 18, par: 72 };
  const pick = (f, c) => ({ ...f, ...withCourse(f, c) });
  const f = { ...BLANK, players: ['Mike', 'Dave'] };
  assert.deepEqual([startBody(pick(f, nine)).course_id, startBody(pick(f, nine)).holes], ['c9', 9]);
  for (const g of [pick(pick(f, nine), full), pick(pick(pick(f, nine), null), full)]) assert.deepEqual([startBody(g).course_id, startBody(g).holes], ['c18', 18]);
  assert.equal(pick(pick(f, nine), null).holes, '18');
  // Nine holes they chose themselves stay.
  assert.equal(pick(pick({ ...f, holes: '9' }, full), null).holes, '9');
  assert.equal(pick(pick({ ...f, holes: '9' }, nine), full).holes, '9');
  // A course beats pars typed before it, and they come back without it.
  const typed = { ...f, pars: STANDARD_PARS.map(() => 5) };
  assert.equal(startBody(pick(typed, full)).pars, undefined);
  assert.equal(startBody(pick(pick(typed, full), null)).pars.length, 18);
  assert.equal(startBody({ ...typed, holes: '9' }).pars.length, 9);
  assert.equal(usesMore(BLANK), false);
  for (const g of [typed, pick(f, nine), { ...f, holes: '9' }, { ...f, group: 'x' }, { ...f, strokes_count: 1 }]) assert.equal(usesMore(g), true);
});

t('what went wrong, in words that are true', () => {
  const lost = new TypeError('Failed to fetch');
  assert.match(startTrouble(lost, { offline: true }), /nothing was sent/);
  for (const held of [false, true]) assert.doesNotMatch(startTrouble(lost, { held }), /nothing was sent/);
  assert.match(startTrouble(lost, { held: true }), /may be started already.*same round, not a second one/);
  const bad = Object.assign(new Error('Request failed: 502 . Expected JSON but received text/html.'), { status: 502 });
  assert.doesNotMatch(startTrouble(bad), /JSON|502|html/);
  assert.equal(startTrouble(Object.assign(new Error('Too many new rounds.'), { status: 429, fromServer: true })), 'Too many new rounds.');
});

t('this phone\u2019s round: added to for one group, clean for another, gone after 72 hours', () => {
  const kept = {}; globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); } };
  const tok = (c) => `/match/${c.repeat(32)}`;
  saveFreeRound({ group: 'zz trip', plan: 'trip', held_until: '2026-12-01', teams: [{ name: 'Team 1' }], group_code: 'a-b-c-11', scorer_url: tok('A'), season_url: '/o/g-trip/season', leaderboard_url: '/o/g-trip/e/d1' });
  // The trip's next day: only the card and the board are new.
  saveFreeRound({ scorer_url: tok('B'), leaderboard_url: '/o/g-trip/e/d2' });
  assert.deepEqual([savedFreeRound().plan, savedFreeRound().group_code, savedFreeRound().scorer_url], ['trip', 'a-b-c-11', tok('B')]);
  saveFreeRound({ scorer_url: tok('B') });
  assert.equal(savedFreeRound().group_code, 'a-b-c-11');
  // A Free round of another group.
  saveFreeRound({ players: ['Mike', 'Dave'], group_code: 'd-e-f-22', scorer_url: tok('C'), season_url: '/o/g-free/season', leaderboard_url: '/o/g-free/e/x' });
  const now = savedFreeRound();
  for (const k of ['plan', 'held_until', 'teams', 'group']) assert.equal(now[k], undefined, k);
  // Its rematch keeps the code.
  saveFreeRound({ players: ['Mike', 'Dave'], scorer_url: tok('D'), season_url: '/o/g-free/season' });
  assert.equal(savedFreeRound().group_code, 'd-e-f-22');
  assert.ok(roundToReturnTo(savedFreeRound()));
  assert.equal(roundToReturnTo(savedFreeRound(), Date.now() + 73 * 3600000), null);
  assert.ok(roundToReturnTo({ plan: 'trip', saved_at: 0 }));
  assert.equal(roundToReturnTo(null), null);
  delete globalThis.localStorage;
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
      pars: rnd(4) ? null : STANDARD_PARS, holes: rnd(2) ? '18' : '9', strokes_count: rnd(3) ? 0 : 1 + rnd(36), strokes_to: String(rnd(boxes)),
    };
    const err = checkStart(f, plan);
    const s = cleanStart(startBody(f, { isTrip: plan.isTrip }), plan.server);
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
