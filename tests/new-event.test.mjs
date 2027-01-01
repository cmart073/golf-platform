// FL-103: a new event in three questions. What the answers set, what a list
// means, and that one press makes one event, whatever the signal does.
// Run with: node tests/new-event.test.mjs
import assert from 'node:assert/strict';
import { fitHoles, noCourse, pickHoles } from '../src/newevent/courseHoles.js';
import { kinds, applyKind, setupWords, tidyList, rosterRows, slugOf, freeSlug, makeEvent, nextSaturday, today } from '../src/newevent/helpers.js';
import { planInfo, formatReasons, OUTING_PRESETS } from '../functions/_plan_limits.js';
import { validateSetup } from '../functions/_setup_checks.js';
import { PRESETS } from '../functions/_game_guide.js';

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n  ', e.message); }
}
const blank = { date: '', typed: [], teamsRaw: '', way: 'list' };
const outing = planInfo('outing'); const crew = planInfo('crew');

await test('an outing starts with its four most common days, a golf group with its own', () => {
  assert.deepEqual(kinds(outing).few.map((p) => p.title), ['Scramble', 'Best ball', 'Everyone for themselves', 'Stableford']);
  assert.deepEqual(kinds(crew).few.map((p) => p.id), ['friends_match', 'skins_game', 'individual_stroke', 'stableford']);
  assert.match(kinds(crew).few[0].note, /2 v 2/); assert.doesNotMatch(kinds(planInfo('group_free')).few[0].note, /2 v 2/, 'not on Free');
});
await test('every format is still there, except the private one', () => {
  for (const plan of [outing, crew]) {
    const { few, more } = kinds(plan);
    assert.deepEqual([...few, ...more].map((p) => p.id).sort(), PRESETS.map((p) => p.id).filter((id) => id !== 'jeff_martin').sort());
  }
});
await test('every kind of day gives a setup that can run, and that its plan allows', () => {
  for (const plan of [outing, crew]) {
    const { few, more } = kinds(plan);
    for (const p of [...few, ...more]) {
      if (plan.group && OUTING_PRESETS.includes(p.id)) continue; // shown locked
      const d = applyKind(blank, p, plan);
      const { errors } = validateSetup({ name: 'x', slug: 'x', courseId: 'c', holes: 18, games: d.enabled_games, scoringMode: d.scoring_mode, teamSize: d.team_size, ballsCounted: d.balls_counted, useHandicaps: d.use_handicaps, startType: d.start_type, firstTeeTime: '08:00' });
      assert.deepEqual(errors, [], p.id);
      assert.deepEqual(formatReasons(plan, { format_preset: p.id, team_size: d.team_size, start_type: d.start_type, games: d.enabled_games }), [], `${plan.id} ${p.id}`);
    }
  }
});
await test('changing the kind of day clears what the last one set', () => {
  let d = applyKind(blank, kinds(outing).few[1], outing);
  assert.equal(d.balls_counted, 1);
  d = applyKind(d, kinds(outing).few[0], outing);
  assert.equal(d.balls_counted, null); assert.equal(d.start_type, 'shotgun'); assert.equal(d.team_size, 4);
});
await test('the date: Saturday for an outing, today for friends, theirs once picked', () => {
  assert.equal(applyKind(blank, kinds(outing).few[0], outing).date, nextSaturday());
  assert.equal(applyKind(blank, kinds(crew).few[0], crew).date, today());
  assert.equal(applyKind({ ...blank, date: '2027-05-15', datePicked: true }, kinds(crew).few[0], crew).date, '2027-05-15');
  assert.equal(nextSaturday(new Date(2027, 0, 2, 23, 30)), '2027-01-09', 'a Saturday means the next one');
});
await test('the setup in a sentence', () => {
  const say = (i, plan = outing) => setupWords(applyKind(blank, [...kinds(plan).few, ...kinds(plan).more][i], plan));
  assert.equal(say(0), 'Teams of 4, shotgun start, each team scores on its own phone. No handicaps.');
  assert.equal(say(1), 'Teams of 2, the best score on each hole counts, everyone off hole 1, each team scores on its own phone. No handicaps.');
  assert.equal(say(2), 'Everyone on their own, tee times, each player scores on their own phone. With handicaps.');
  assert.equal(say(0, crew), 'Everyone on their own, everyone off hole 1, one phone keeps score for the group. Games: Match play, Skins and Bingo Bango Bongo. With handicaps.');
});
await test('a list with colons, commas or tabs is the same list', () => {
  const rows = (teamsRaw, more = {}) => rosterRows({ ...blank, team_size: 4, teamsRaw, ...more }).rows.map((r) => [r.team_name, r.players.join('/'), r.starting_hole]);
  const want = [['Magnolia', 'Mike/Dave', null], ['Redbud', '', null]];
  assert.deepEqual(rows('Magnolia: Mike, Dave\nRedbud'), want);
  assert.deepEqual(rows('Magnolia, Mike, Dave\n\nRedbud:'), want);
  assert.deepEqual(rows('Magnolia\tMike\tDave\r\nRedbud'), want);
  assert.deepEqual(rows('Magnolia, Mike, Dave, 3'), [['Magnolia', 'Mike/Dave', 3]]);
  // Semicolons, and a dash after the team on every line. One dash is a name.
  assert.deepEqual(rows('Oak; Ann; Ben\nElm: Cal; Dee'), [['Oak', 'Ann/Ben', null], ['Elm', 'Cal/Dee', null]]);
  assert.deepEqual(rows('Oak - Ann, Ben\nElm \u2013 Cal, Dee'), [['Oak', 'Ann/Ben', null], ['Elm', 'Cal/Dee', null]]);
  assert.deepEqual(rows('Smith - Jones, Ann, Ben\nElm, Cal'), [['Smith - Jones', 'Ann/Ben', null], ['Elm', 'Cal', null]]);
  assert.deepEqual(rows('Team 1: Ann, Ben\nTeam 2: Cal, Dee').map((r) => r[0]), ['Team 1', 'Team 2']);
  // A list of teams, then "everyone for themselves": said, not turned into players.
  const alone = (teamsRaw) => rosterRows({ ...blank, team_size: 1, teamsRaw }).bad.map((b) => b.line);
  assert.deepEqual(alone('Oak: Ann, Ben\nElm: Cal, Dee'), [1, 2]); assert.deepEqual(alone('Oak, Ann, Ben\nMike'), [1]); assert.deepEqual(alone('Mike, 12\nDave, A, 8, 8:10 am\nTom\n\nJoe, +2'), []);
  assert.equal(tidyList('Oak, Ann, 8:10'), 'Oak, Ann, 8:10', 'a tee time keeps its colon');
  assert.equal(tidyList('8:10 group, Ann'), '8:10 group, Ann');
});
await test('players with no team name are pointed at, by line', () => {
  const r = rosterRows({ ...blank, team_size: 4, teamsRaw: 'Oak: Ann\n: Ben, Cal\n' });
  assert.deepEqual(r.bad.map((b) => b.why), ['Line 2 has players but no team name.']);
  const t = rosterRows({ ...blank, way: 'type', team_size: 4, typed: [{ name: 'Oak', players: 'Ann, Ben', hcp: '6' }, { name: '', players: '', hcp: '' }, { name: ' ', players: 'Cal', hcp: '' }], use_handicaps: true });
  assert.deepEqual(t.rows.map((x) => [x.team_name, x.players.length, x.handicap_strokes]), [['Oak', 2, 6]]);
  assert.deepEqual(t.bad.map((b) => b.why), ['Team 3 has players but no team name.']);
});
await test('later means none, and the list is kept', () => {
  assert.deepEqual(rosterRows({ ...blank, way: 'later', team_size: 4, teamsRaw: 'Oak' }), { rows: [], bad: [] });
});
await test('the web address: from the name, and free', () => {
  assert.equal(slugOf("  St. Mary's Día de Golf! "), 'st-mary-s-dia-de-golf');
  assert.equal(slugOf('高尔夫'), 'event');
  assert.equal(freeSlug('Thursday League', new Set(['thursday-league', 'thursday-league-2'])), 'thursday-league-3');
});

await test('a nine-hole course picked by mistake: the next course gets its holes back, a choice of nine stays', async () => {
  const pick = (d, n) => fitHoles({ ...d, courseId: 'c', courseHoleCount: n });
  assert.equal(pick({ holes: 18 }, 9).holes, 9);
  assert.equal(pick(noCourse(pick({ holes: 18 }, 9)), 18).holes, 18);
  assert.equal(pick(noCourse(pick(noCourse(pick({ holes: 18 }, 9)), 9)), 18).holes, 18, 'two mistakes');
  assert.equal(pick(noCourse(pick({ holes: 9 }, 18)), 18).holes, 9, 'they wanted nine');
  assert.equal(pick(noCourse(pickHoles(pick({ holes: 18 }, 9), 9)), 18).holes, 9, 'picked nine themselves on that course');
  const none = noCourse({ courseId: 'c', coursePars: {}, parsConfirmed: true, holes: 18 }); assert.deepEqual([none.courseId, none.coursePars, none.parsConfirmed, none.holes], ['', null, false, 18]);
});
// ── One press, one event ─────────────────────────────────────
const NO = () => new TypeError('Failed to fetch');
const said = (m) => Object.assign(new Error(m), { fromServer: true, status: 400 });
// fail: { call: ['before' (never got there) | 'after' (answer lost) | Error, ...] }, one a call.
function server(fail = {}) {
  const s = { late: [], land: () => { while (s.late.length) try { s.late.shift()(); } catch { /* the server said no */ } }, events: [{ id: 'old', slug: 'fall-day', name: 'Fall Day' }], teams: {} };
  const run = (name, f) => async (...a) => {
    const how = fail[name]?.shift();
    if (how === 'before') throw NO();
    if (how === 'late') { s.late.push(() => f(...a)); throw NO(); } // gets there after the page has looked
    if (how instanceof Error) throw how;
    const r = f(...a);
    if (how === 'after') throw NO();
    return structuredClone(r);
  };
  return Object.assign(s, { api: {
    getEvents: run('list', () => s.events),
    createEvent: run('create', (org, b) => { if (s.events.some((e) => e.slug === b.slug)) throw said('taken'); if (s.one && s.events.length > 1) throw said('Your plan covers one event'); const e = { id: `e${s.events.length}`, ...b }; s.events.push(e); s.teams[e.id] = []; return e; }),
    getEvent: run('event', (id) => ({ teams: s.teams[id] })),
    importTeams: run('teams', (id, t) => { s.teams[id].push(...t); return { count: t.length }; }),
  } });
}
const press = (s, tried, roster = [{ team_name: 'Oak' }, { team_name: 'Elm' }], more = {}) => makeEvent({ api: s.api, orgId: 'o', body: { name: 'Fall Day', date: '2027-05-01', holes: 18, ...more }, roster, tried });
const made = (s) => [s.events.length - 1, ...s.events.slice(1).map((e) => s.teams[e.id].length)];

await test('made in one press, with its own address', async () => {
  const s = server(); const e = await press(s, {});
  assert.equal(e.id, 'e1'); assert.equal(s.events[1].slug, 'fall-day-2'); assert.deepEqual(made(s), [1, 2]);
});
await test('no teams yet: no list is sent', async () => {
  const s = server(); await press(s, {}, []); assert.deepEqual(made(s), [1, 0]);
});
await test('any one or two lost calls, before or after they got there: press again, one event, one set of teams', async () => {
  const calls = ['list', 'create', 'event', 'teams'];
  const cases = [];
  for (const a of calls) for (const h of ['before', 'after']) { cases.push({ [a]: [h] }); for (const b of calls) for (const g of ['before', 'after']) cases.push(a === b ? { [a]: [h, g] } : { [a]: [h], [b]: [g] }); }
  for (const c of cases) for (const skip of [0, 1]) {
    const fail = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, [...Array(skip).fill('ok'), ...v]]));
    const s = server(structuredClone(fail)); const tried = {}; let presses = 0; let e;
    while (!e && presses < 6) { presses += 1; try { e = await press(s, tried); } catch (x) { if (x.fromServer) throw new Error(`${JSON.stringify(c)}: ${x.message}`); } }
    assert.deepEqual(made(s), [1, 2], `${JSON.stringify(c)} after ${skip}`);
    assert.equal(e.id, 'e1');
  }
});
await test('the first press gets there after the page looked: at once, between two looks, on a plan with one event; pressing again makes no second one', async () => {
  for (const one of [false, true]) for (const when of ['before the next press', 'after its first look', 'never']) for (const more of [[], ['late'], ['before'], ['after']]) {
    const s = server({ create: ['late', ...more] }); s.one = one; const tried = {}; let e; let presses = 0;
    while (!e && presses < 6) {
      presses += 1; if (when === 'before the next press') s.land();
      if (when === 'after its first look' && presses === 2) { const list = s.api.getEvents; let looks = 0; s.api.getEvents = async () => { const x = await list(); looks += 1; if (looks === 2) s.land(); return x; }; }
      try { e = await press(s, tried); } catch (x) { assert.ok(x.unsure, `${one} ${when} ${more}: ${x.message}`); }
    }
    s.land(); assert.deepEqual(made(s), [1, 2], `${one} ${when} ${more}`); assert.equal(e.id, 'e1');
  }
});
await test('answers changed after a lost press that did get there: it says so instead of making a second one', async () => {
  for (const more of [{ name: 'Autumn Day' }, { date: '2027-05-08' }, { holes: 9 }]) {
    const s = server({ create: ['late'] }); const tried = {}; await assert.rejects(press(s, tried), (e) => e.unsure); s.land();
    await assert.rejects(press(s, tried, undefined, more), (e) => e.stands); assert.equal(tried.event.name, 'Fall Day'); await press(s, tried, undefined, more); assert.deepEqual(made(s), [1, 2]);
    const x = server({ create: ['before'] }); const t2 = {}; await assert.rejects(press(x, t2), (e) => e.unsure); await press(x, t2, undefined, more); assert.deepEqual(made(x), [1, 2]); assert.equal(x.events[1][Object.keys(more)[0]], Object.values(more)[0]); // it never got there: made as it is now
  }
});
await test("the server's no is passed on, and the next press starts clean", async () => {
  const s = server({ create: [said('Your plan covers one event')] }); const tried = {};
  await assert.rejects(press(s, tried), /plan covers/);
  await press(s, tried); assert.deepEqual(made(s), [1, 2]);
});
await test('a refused list keeps the event, and only the teams are sent again', async () => {
  const s = server({ teams: [said('Oak: handicap must be -10 to 54')] }); const tried = {};
  await assert.rejects(press(s, tried), /handicap/);
  assert.equal(tried.event.id, 'e1');
  await press(s, tried); assert.deepEqual(made(s), [1, 2]);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('All new event tests passed');
