// FL-107 and FL-108: every screen says the same about a round. Random made-up
// rounds go through the real routes on an in-memory database built from every
// migration, and the scorecard's own numbers (the phone's code) are held
// against the leaderboard, the organizer's page, the season and the download.
// Run: node tests/games-screens.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cardRound, skinsRiding } from '../src/lib/cardRound.js';
import { gameSections } from '../src/lib/gameView.js';
import { standings, gameWinners } from '../src/lib/recap.js';
import { resultLine } from '../src/lib/shareResult.js';
import { embedScore } from '../src/lib/embed.js';
import { loadCompletedRounds, scoreRound } from '../functions/_season.js';
import { createGroupRound } from '../functions/_free_start.js';
import { mainBoard, gamePoints } from '../functions/_round_results.js';
import { blankWords, finishWords } from '../src/lib/blankWords.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const M = '../functions/api/score/match/[scorerToken]/';
const context = await import(`${M}context.js`);
const press = await import(`${M}press.js`);
const order = await import(`${M}stroke-order.js`);
const round = await import(`${M}round.js`);
const team = await import('../functions/api/score/[accessToken]/context.js');
const board = await import('../functions/api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js');
const organizer = await import('../functions/manage/api/events/[eventId]/game-results.js');
const download = await import('../functions/manage/api/events/[eventId]/export.js');
const clone = await import('../functions/manage/api/events/[eventId]/clone.js');

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed += 1; console.log('PASS', name); } catch (e) { console.error(`FAIL ${name}`); throw e; } };

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind(...a) { return stmt(sql, a); },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: db.prepare(sql).run(...args) }; },
    _go() { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : { results: [], meta: s.run(...args) }; },
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { db.exec('BEGIN'); try { const out = list.map((s) => s._go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

// The same numbers every run.
let seed = 20261231;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const some = (p) => rnd() < p;

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
const DB = d1();
const run = (sql, ...a) => DB.raw.prepare(sql).run(...a);
run("INSERT INTO organizations (id, slug, name, group_plan, season_tracking) VALUES ('o1', 'dozen', 'Dozen', 'full', 1)");
run("INSERT INTO courses (id, org_id, name) VALUES ('c1', 'o1', 'Made-up course')");
PARS.forEach((p, i) => run("INSERT INTO course_holes (id, course_id, hole_number, par, hcp_index) VALUES (?, 'c1', ?, ?, ?)", `ch${i}`, i + 1, p, SI[i]));

let n = 0;
function make({ holes = 18, games, players, strokes = [], on = 1, si = 'full', starts = null, groups = null, bet = {}, status = 'live', mode = 'single', size = 1 }) {
  n += 1; const id = `e${n}`;
  run(`INSERT INTO events (id, org_id, course_id, slug, name, date, holes, status, created_at, scorer_token, scoring_mode, event_type, leaderboard_visible, enabled_games_json, use_handicaps, shotgun_start, bet_config_json)
       VALUES (?, 'o1', 'c1', ?, ?, '2026-11-02', ?, ?, '2026-11-02', ?, ?, ?, 1, ?, ?, ?, ?)`, id, id, `Round ${n}`, holes, status, `SCORER${n}`, mode, mode === 'single' ? 'weekly_match' : 'tournament', JSON.stringify(games), on, starts ? 1 : 0, JSON.stringify(bet));
  for (let h = 1; h <= holes; h++) run('INSERT INTO event_holes (id, event_id, hole_number, par, hcp_index) VALUES (?, ?, ?, ?, ?)', `${id}h${h}`, id, h, PARS[h - 1], si === 'full' ? SI[h - 1] : si === 'half' && h < 6 ? h : null);
  (groups ? [...new Set(groups)] : []).forEach((g, i) => run('INSERT INTO play_groups (id, event_id, label, sort, scorer_token, created_at) VALUES (?, ?, ?, ?, ?, ?)', `${id}${g}`, id, g, i, `GROUP${n}${g}`, 'x'));
  players.forEach((name, i) => run('INSERT INTO teams (id, event_id, team_name, players_json, handicap_strokes, starting_hole, play_group_id, access_token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    `${id}t${i}`, id, name, JSON.stringify(Array.from({ length: size }, (_, k) => `${name} ${k + 1}`)), strokes[i] || 0, starts?.[i] ?? null, groups ? `${id}${groups[i]}` : null, `TEAM${n}${i}`, `2026-11-02T00:00:0${i}`));
  return { id, token: `SCORER${n}`, n, t: (i) => `${id}t${i}` };
}
const score = (e, i, h, v) => run('INSERT INTO hole_scores (id, team_id, hole_number, strokes, updated_at) VALUES (?, ?, ?, ?, ?)', `${e.t(i)}-${h}`, e.t(i), h, v, `2026-11-02T01:${String(h).padStart(2, '0')}:0${i}`);
const req = (body, method = 'POST') => new Request('https://fairwayslive.com/x', { method: body ? method : 'GET', body: body && JSON.stringify(body), headers: { origin: 'https://fairwayslive.com', 'CF-Connecting-IP': '198.51.100.9' } });
const call = async (fn, params, body, method) => { const r = await fn({ env: { DB }, params, data: { role: 'owner' }, waitUntil() {}, request: req(body, method) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const card = (token) => call(context.onRequestGet, { scorerToken: token });
const lb = (e) => call(board.onRequestGet, { orgSlug: 'dozen', eventSlug: e.id });
const say = (sections) => sections.map((s) => `${s.game}: ${s.parts.map((p) => `${p.label.replace(/^Press by .*?: /, 'press ')} ${p.rows.map((r) => `${r.place} ${r.team_name} ${r.text}`).sort().join(', ')}`).sort().join(' | ')}`);
const only = (results) => gameSections(results);

// Who has no place in a finished round of stroke play, worked out here from the
// scores alone and in other words than the code: hole by hole, does the blank
// cost the place? sides: [{ name, start, mates, scores: { hole: n } }], size: golfers in each.
// loose: nobody said who plays together, and more than four aren't one group.
function outOf(sides, holes, { size = 1, loose = false } = {}) {
  const here = sides.filter((x) => Object.keys(x.scores).length);
  const on = here.map((x) => (loose && here.filter((y) => y.mates === x.mates).length * size > 4 ? { ...x, mates: `only ${x.name}` } : x));
  if (on.length < 2) return [];
  const step = (x, h) => (Number(h) - x.start + holes) % holes;
  const far = (x) => Math.max(...Object.keys(x.scores).map((h) => step(x, h)));
  const toTheEnd = on.some((x) => far(x) === holes - 1);
  const costs = (x, h) => {
    if (x.scores[h] != null) return false;
    const beyond = on.filter((y) => far(y) > step(y, h)).length; // played past it
    if (on.every((y) => y.scores[h] == null) && beyond !== 1) return false; // closed, or nobody got there
    return toTheEnd || on.some((y) => y.mates === x.mates && far(y) > step(x, h));
  };
  return on.filter((x) => Array.from({ length: holes }, (_, i) => i + 1).some((h) => costs(x, h))).map((x) => x.name).sort();
}

await t('300 random rounds: the scorecard, the leaderboard, the organizer\'s page, the season and the download agree', async () => {
  const NAMES = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal'];
  let withStrokes = 0, presses = 0, blanks = 0, sides = 0, unplaced = 0, nobody = 0;
  for (let k = 0; k < 300; k++) {
    const count = pick([2, 2, 3, 4, 4, 6, 8]); const holes = pick([9, 18, 18]);
    const games = [...pick([['stroke_play'], ['match_play'], ['stableford'], []]), ...['skins', 'net_skins', 'nassau', 'nine_points', 'wolf'].filter(() => some(0.4)), ...(some(0.2) ? ['bingo', 'bango', 'bongo'] : [])].filter((g) => g !== 'wolf' || count > 2);
    if (!games.length) games.push('skins');
    const shot = some(0.2);
    const e = make({ holes, games, players: NAMES.slice(0, count), strokes: NAMES.slice(0, count).map(() => (some(0.6) ? Math.floor(rnd() * 26) - 2 : 0)), on: some(0.8) ? 1 : 0, si: pick(['full', 'none', 'half']), starts: shot ? NAMES.slice(0, count).map(() => 1 + Math.floor(rnd() * holes)) : null, bet: { ...(some(0.3) ? { skins_carryover: false } : {}), ...(some(0.2) ? { multipliers: { skins: 2, nassau: 2 } } : {}) } });
    const played = some(0.5) ? holes : 1 + Math.floor(rnd() * holes);
    const gap = pick([0, 0.02, 0.12]); const left = NAMES.slice(0, count).map(() => (some(0.08) ? Math.floor(rnd() * played) : holes)); // picked up, or went home
    for (let h = 1; h <= played; h++) {
      for (let i = 0; i < count; i++) if (h <= left[i] && !some(gap)) score(e, i, h, Math.max(1, PARS[h - 1] + pick([-1, 0, 0, 0, 1, 1, 2]))); else blanks += 1;
      if (games.includes('wolf') && some(0.9)) run('INSERT INTO wolf_picks (id, event_id, hole_number, wolf_team_id, partner_team_id) VALUES (?, ?, ?, ?, ?)', `w${e.n}-${h}`, e.id, h, e.t((h - 1) % count), some(0.3) ? null : e.t(h % count));
      for (const g of ['bingo', 'bango', 'bongo']) if (games.includes(g)) run("INSERT INTO game_points (id, event_id, team_id, hole_number, game_type, points) VALUES (?, ?, ?, ?, ?, 1)", `${g}${e.n}-${h}`, e.id, e.t(Math.floor(rnd() * count)), h, g);
      if (some(0.15)) { const g = pick(['nassau_front', 'nassau_back', 'nassau_overall', 'match_play', 'skins']); presses += (await call(press.onRequestPost, { scorerToken: e.token }, { team_id: e.t(0), game_type: g, hole_number: h })).status === 200 ? 1 : 0; }
    }
    if (some(0.5)) run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
    const ctx = await card(e.token); const mine = cardRound(ctx); const theirs = await lb(e); const admin = await call(organizer.onRequestGet, { eventId: e.id });
    if (mine.strokes.length) withStrokes += 1;
    // The organizer's page has the board's own table, worked out at once.
    assert.equal(admin.board.rank_by, theirs.event.rank_by); assert.deepEqual(admin.board.teams.map((x) => [x.id, x.to_par, x.main_points, x.mp_points]), theirs.teams.map((x) => [x.id, x.to_par, x.main_points, x.mp_points]));
    const what = `round ${k}: ${JSON.stringify({ games, count, holes, played, status: ctx.event.status })}`;
    assert.deepEqual(say(only(mine.results)), say(only(admin.results)), `card and organizer, ${what}`);
    assert.deepEqual(say(only(mine.results)), say(only(theirs.game_results)), `card and board, ${what}`);
    // The main table says the same as the game it is about.
    const main = mainBoard(mine.results);
    if (!['strokes', 'match_play', 'stableford'].includes(main)) sides += 1;
    assert.equal(theirs.event.rank_by, main === 'strokes' ? theirs.event.rank_by : main, what);
    const top = Object.fromEntries(theirs.teams.map((x) => [x.id, main === 'stableford' ? x.sf_points : main === 'match_play' ? x.mp_points : main === 'strokes' ? x.net_to_par ?? x.to_par : x.main_points]));
    for (const r of main === 'strokes' ? mine.results.stroke_play : gamePoints(main, mine.results)) assert.equal(top[r.team_id], main === 'strokes' ? r.net_to_par : r.value, `main table, ${what}`);
    // Who has no place, worked out here from the scores alone.
    const on = ctx.teams.filter((x) => Object.keys(x.scores).length);
    const out = ctx.event.status === 'completed' && main === 'strokes' ? outOf(ctx.teams.map((x) => ({ name: x.team_name, start: (shot && x.starting_hole) || 1, mates: shot ? x.starting_hole : 1, scores: x.scores })), holes, { loose: true }) : null;
    if (out) {
      unplaced += out.length; nobody += out.length === on.length ? 1 : 0;
      const none = standings(theirs.teams, { holes, rankBy: theirs.event.rank_by }).filter((r) => r.team.holes_completed && r.place == null).map((r) => r.team.team_name).sort();
      assert.deepEqual(none, out, `no place, ${what}`);
      const words = blankWords(mine, { finished: true }).join(' ');
      assert.equal(/no place in stroke play/.test(words), out.length > 0, `said on the card, ${what}`);
    } else if (ctx.event.status === 'live') assert.ok(theirs.teams.every((x) => !x.missing), `still on, ${what}`);
    if (ctx.event.status === 'completed') {
      const bundle = (await loadCompletedRounds(DB, 'o1')).find((b) => b.event.id === e.id);
      assert.deepEqual(say(only(bundle.results)), say(only(mine.results)), `season, ${what}`);
      const s = scoreRound(bundle, {});
      const first = standings(theirs.teams, { holes, rankBy: theirs.event.rank_by }).filter((r) => r.place != null);
      const best = s.entries.filter((x) => x.pos === 1).map((x) => x.team_name).sort();
      assert.ok(first.length ? best.includes(first[0].team.team_name) : !best.length, `season winner, ${what}`);
      if (out) assert.deepEqual(s.entries.filter((x) => x.no_place).map((x) => x.team_name).sort(), out, `season, no place, ${what}`);
      // Points, holes or skins: the same people on top everywhere, ties too.
      if (main !== 'strokes' && best.length < s.entries.length) assert.deepEqual(first.filter((r) => r.place === 1).map((r) => r.team.team_name).sort(), best, `winners, ${what}`);
    }
    const res = await download.onRequestGet({ env: { DB }, params: { eventId: e.id }, request: new Request('https://x/?format=csv') });
    const [head, ...lines] = (await res.text()).split('\r\n\r\n')[1].split('\r\n').map((l) => l.split(','));
    for (const [col, rows, f] of [['net', mine.results.stroke_play, 'net_strokes'], ['match_play_pts', mine.results.match_play, 'points'], ['skins', mine.results.skins, 'skins_won'], ['nassau_overall', mine.results.nassau?.overall, 'points'], ['nassau_back', mine.results.nassau?.back, 'points'], ['wolf', mine.results.wolf?.standings, 'points'], ['nine_points', mine.results.nine_points, 'points']]) {
      if (!rows) { assert.ok(!head.includes(col), col); continue; }
      for (const r of rows) assert.equal(Number(lines.find((l) => l[0] === r.team_name)[head.indexOf(col)]), r[f], `${col}, ${what}`);
    }
    run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
  }
  assert.ok(withStrokes > 80 && presses > 60 && blanks > 40 && sides > 50 && unplaced > 40 && nobody > 2, `${sides} ${withStrokes} ${presses} ${blanks} ${unplaced} ${nobody}`);
});

await t('400 random rounds of stroke play that end every way: one answer on every screen', async () => {
  const NAMES = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal', 'Ida', 'Jon', 'Kay', 'Lou'];
  const seen = { stopped: 0, out: 0, nobody: 0, whole: 0, split: 0, teams: 0, shotgun: 0, sooner: 0 };
  for (let k = 0; k < 400; k++) {
    const mode = pick(['single', 'single', 'distributed']); const holes = pick([9, 18]); const shot = some(0.3);
    const split = mode === 'single' && some(0.6); const count = split ? pick([4, 6, 8, 12]) : pick([2, 2, 3, 4, 5, 8]); const size = split ? pick([2, 3, 4]) : count; const golfers = pick([1, 1, 2, 4]); const loose = mode === 'single' && !split;
    const groupNo = (i) => Math.floor(i / size); const begin = {};
    // A group starts together. On one card in a shotgun some start elsewhere.
    const starts = NAMES.slice(0, count).map((_, i) => (split ? begin[groupNo(i)] ||= 1 + Math.floor(rnd() * holes) : pick([1, 1 + Math.floor(rnd() * holes)])));
    const e = make({ mode, size: golfers, holes, games: pick([['stroke_play'], ['stroke_play', 'skins']]), players: NAMES.slice(0, count), strokes: NAMES.slice(0, count).map(() => (some(0.5) ? Math.floor(rnd() * 20) : 0)), on: some(0.5) ? 1 : 0, starts: shot ? starts : null, groups: split ? NAMES.slice(0, count).map((_, i) => `G${groupNo(i)}`) : null });
    const mates = (i) => `${split ? groupNo(i) : mode === 'distributed' ? i : ''}/${shot ? starts[i] : ''}`; const start = (i) => (shot ? starts[i] : 1);
    const full = some(0.3); const end = {}; const gap = pick([0, 0, 0.03, 0.25]); const sides = [];
    for (let i = 0; i < count; i++) {
      if (loose && i % 4 === 0) delete end[mates(i)]; // the next four on the same card
      end[mates(i)] ??= full && some(0.7) ? holes : 1 + Math.floor(rnd() * holes);
      const last = end[mates(i)] - (some(0.25) ? 1 : 0) - (some(0.15) ? Math.floor(rnd() * 4) : 0); const scores = {};
      for (let j = 0; j < last; j++) if (!some(gap)) { const h = (start(i) - 1 + j) % holes + 1; scores[h] = PARS[h - 1] + pick([-1, 0, 0, 1, 1, 2]); score(e, i, h, scores[h]); }
      sides.push({ name: NAMES[i], start: start(i), mates: mates(i), scores });
    }
    const on = sides.filter((x) => Object.keys(x.scores).length); if (on.length < 2) { run('DELETE FROM teams WHERE event_id = ?', e.id); continue; }
    const out = outOf(sides, holes, { size: golfers, loose }); const what = `round ${k}: ${JSON.stringify({ mode, golfers, split, shot, holes, sides })}`;
    const before = finishWords(cardRound(await card(e.token)));
    assert.equal(/no place/.test(before.join(' ')), out.length > 0, `the finish question, ${what}`);
    if (before.length && !/have holes without/.test(before[0]) && !/ more\b/.test(before.join(' '))) for (const x of sides) assert.equal(before.filter((s) => /no place/.test(s)).join(' ').includes(x.name), out.includes(x.name), `${x.name} in the finish question, ${what}`);
    // On a card of more than four who stopped sooner is named, with the hole.
    const got = (x) => Math.max(...Object.keys(x.scores).map((h) => (h - x.start + holes) % holes)) + 1;
    const sooner = loose && !on.some((x) => got(x) === holes) ? on.filter((x) => { const all = on.filter((y) => y.mates === x.mates); return all.length * golfers > 4 && !out.includes(x.name) && got(x) < Math.max(...all.map(got)) - 1; }) : [];
    const told = before.find((l) => l.startsWith('Stopped before the others')) || ''; assert.equal(!!told, sooner.length > 0, `${told} ${what}`); seen.sooner += !!told;
    if (sooner.length === 1) assert.ok(told.includes(`${sooner[0].name} after hole ${(sooner[0].start + got(sooner[0]) - 2) % holes + 1}. `), `${told} ${what}`);
    run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
    const ctx = await card(e.token); const mine = cardRound(ctx), theirs = await lb(e), admin = await call(organizer.onRequestGet, { eventId: e.id });
    assert.deepEqual(say(only(mine.results)), say(only(admin.results)), `card and organizer, ${what}`);
    assert.deepEqual(say(only(mine.results)), say(only(theirs.game_results)), `card and board, ${what}`);
    assert.deepEqual(admin.board.teams.map((x) => [x.id, x.missing]), theirs.teams.map((x) => [x.id, x.missing]), what);
    const rows = standings(theirs.teams, { holes, rankBy: theirs.event.rank_by }).filter((r) => r.team.holes_completed);
    assert.deepEqual(rows.filter((r) => r.place == null).map((r) => r.team.team_name).sort(), out, `no place, ${what}`);
    // First: the best score to par on the holes they played, whoever got further.
    const given = mine.ownStrokes; const par = (x) => Object.entries(x.scores).reduce((a, [h, v]) => a + v - PARS[h - 1] - (given[ctx.teams.find((y) => y.team_name === x.name).id]?.[h] || 0), 0);
    const placed = on.filter((x) => !out.includes(x.name)); const top = placed.filter((x) => par(x) === Math.min(...placed.map(par))).map((x) => x.name).sort();
    const bundle = (await loadCompletedRounds(DB, 'o1')).find((b) => b.event.id === e.id); const s = scoreRound(bundle, {});
    assert.deepEqual(s.entries.filter((x) => x.pos === 1).map((x) => x.team_name).sort(), top, `season winner, ${what}`);
    assert.deepEqual(s.entries.filter((x) => x.no_place).map((x) => x.team_name).sort(), out, `season, no place, ${what}`);
    if (top.length) assert.ok(top.includes(rows[0].team.team_name), `board, ${what}`);
    const line = resultLine({ results: mine.results, short: false });
    assert.ok(!top.length ? /in the books/.test(line) : top.length > 1 ? top.every((x) => line.includes(x)) && /tied/.test(line) : line.startsWith(`${top[0]} won`), `${line}, ${what}`);
    // A group's own card says the same about its players as the whole field's.
    if (split) for (const g of new Set(sides.map((_, i) => groupNo(i)))) {
      const own = cardRound(await card(`GROUP${n}G${g}`));
      assert.deepEqual((own.results.stroke_play || []).filter((r) => r.missing).map((r) => r.team_name).sort(), out.filter((x) => groupNo(NAMES.indexOf(x)) === g), `group ${g}, ${what}`);
    }
    const whole = on.some((x) => x.scores[x.start === 1 ? holes : x.start - 1] != null);
    const early = mine.results.stroke_play.some((r) => r.stopped); assert.equal(early, !whole, what); assert.equal(theirs.teams.some((r) => r.stopped), !whole, what);
    seen.out += out.length; seen.nobody += !top.length; seen.whole += whole; seen.stopped += !whole; seen.split += split; seen.teams += mode === 'distributed'; seen.shotgun += shot;
    run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
  }
  assert.ok(Object.values(seen).every((v) => v > 5) && seen.stopped > 100 && seen.whole > 20, JSON.stringify(seen)); console.log('  ', JSON.stringify(seen));
});

await t('2,000 random rounds: what the card says about skins during play is what the finish pays', () => {
  let rode = 0, gaps = 0;
  for (let k = 0; k < 2000; k++) {
    const count = pick([2, 2, 3, 4]); const holes = pick([9, 18]); const from = some(0.3) ? 1 + Math.floor(rnd() * holes) : 1;
    const play = Array.from({ length: holes }, (_, i) => ((from - 1 + i) % holes) + 1).slice(0, 2 + Math.floor(rnd() * (holes - 2)));
    const cards = Array.from({ length: count }, () => ({}));
    // Everybody has a score on the newest hole, so every blank before it was picked up.
    play.forEach((h, i) => cards.forEach((c) => { if (i === play.length - 1 || !some(0.15)) c[h] = 3 + Math.floor(rnd() * 3); else gaps += 1; }));
    const at = (status, more = {}) => {
      const ctx = { bet_config: {}, event: { status, holes, enabled_games: ['skins', 'net_skins'], use_handicaps: 1, shotgun_start: from > 1 ? 1 : 0 }, presses: [{ game_type: 'skins', team_id: 't0', hole_number: play[1] }], holes: PARS.slice(0, holes).map((par, i) => ({ hole_number: i + 1, par, hcp_index: null })), teams: cards.map((c, i) => ({ id: `t${i}`, team_name: `T${i}`, handicap_strokes: i * 3, starting_hole: from > 1 ? from : null, scores: { ...c, ...more[i] } })) };
      const r = cardRound(ctx).results; return { ctx, r, won: (g) => Object.fromEntries(r[g].map((x) => [x.team_id, x.skins_won])) };
    };
    const now = at('live'), done = at('completed'); const what = JSON.stringify({ from, holes, cards });
    for (const g of ['skins', 'net_skins']) assert.deepEqual(now.won(g), done.won(g), `${g} ${what}`);
    assert.deepEqual(now.r.skins_presses[0].results, done.r.skins_presses[0].results, what);
    // "4 skins on the next hole": whoever wins it gets four.
    if (play.length === holes) continue;
    const next = (play[play.length - 1] % holes) + 1; const pot = skinsRiding(now.ctx, now.r) || 1; rode += pot > 1 ? 1 : 0;
    const after = at('live', Object.fromEntries(cards.map((_, i) => [i, { [next]: i ? 5 : 2 }])));
    assert.equal(after.won('skins').t0 - now.won('skins').t0, pot, `next hole ${what}`);
  }
  assert.ok(rode > 300 && gaps > 1000, `${rode} ${gaps}`);
});

await t('split groups: a group\'s card takes strokes and nines as the board does', async () => {
  const e = make({ games: ['match_play', 'nine_points'], players: ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'Fay'], strokes: [0, 4, 9, 6, 7, 12], groups: ['A', 'A', 'A', 'B', 'B', 'B'] });
  for (let h = 1; h <= 18; h++) for (let i = 0; i < 6; i++) score(e, i, h, PARS[h - 1] + pick([0, 0, 1]));
  const theirs = (await lb(e)).game_results;
  const main = cardRound(await card(e.token));
  for (const g of ['A', 'B']) {
    const mine = cardRound(await card(`GROUP${e.n}${g}`));
    assert.equal(mine.results.nine_points.length, 3);
    for (const r of mine.results.nine_points) assert.deepEqual(r, theirs.nine_points.find((x) => x.team_id === r.team_id));
    for (const [id, by] of Object.entries(mine.strokes[0].by)) assert.deepEqual(by, main.strokes[0].by[id], 'same holes as on the main card');
  }
  assert.equal(theirs.nine_points.reduce((a, r) => a + Math.round(r.points * 100), 0), 2 * 18 * 900);
});

await t('the board of a match: the winner of the match first, and on the results page', async () => {
  const e = make({ games: ['match_play'], players: ['Ben', 'Ann'], status: 'completed' });
  for (let h = 1; h <= 18; h++) { score(e, 0, h, PARS[h - 1]); score(e, 1, h, h < 3 ? PARS[h - 1] - 1 : h === 3 ? 7 : PARS[h - 1]); }
  const b = await lb(e);
  assert.equal(b.event.rank_by, 'match_play');
  const rows = standings(b.teams, { holes: 18, rankBy: b.event.rank_by });
  assert.deepEqual(rows.map((r) => `${r.label} ${r.team.team_name} ${r.team.mp_points} ${r.team.to_par}`), ['1 Ann 9.5 2', '2 Ben 8.5 0']);
  assert.deepEqual(gameWinners(b.game_results, { rankBy: 'match_play' }), []);
  assert.equal(resultLine({ results: cardRound(await card(e.token)).results }), 'Ann won the match, 9.5 holes won');
});

await t('results page: every Nassau match and press has its own winner', () => {
  const rows = (a, b) => [{ team_id: 'a', team_name: 'Ann', points: a }, { team_id: 'b', team_name: 'Ben', points: b }].sort((x, y) => y.points - x.points);
  const w = gameWinners({ nassau: { front: rows(5, 4), back: rows(4, 5), overall: rows(9, 9), presses: [{ game_type: 'nassau_back', pressed_by: 'b', pressed_by_name: 'Ben', from_hole: 12, to_hole: 18, results: rows(3, 4) }] } });
  assert.deepEqual(w.map((x) => `${x.part}: ${x.winners.join(' and ')} ${x.score}`), ['Front 9: Ann 5', 'Back 9: Ben 5', 'Overall: Ann and Ben 9', 'Press by Ben: Back 9, holes 12 to 18: Ben 4']);
});

// Games Guy's G1: nine holes, only Nassau, Dave gets a stroke. Mike takes fewer
// strokes, Dave wins the Nassau.
const NINE = [4, 4, 3, 5, 4, 4, 3, 4, 5]; const DAVE = [3, 3, 2, 5, 4, 4, 9, 4, 5];
async function everywhere(games, { players = ['Mike', 'Dave'], cards = [NINE, DAVE], strokes = [0, 1], more = () => {} } = {}) {
  const e = make({ holes: 9, games, players, strokes });
  cards.forEach((c, i) => c.forEach((v, h) => v && score(e, i, h + 1, v)));
  more(e);
  run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
  const mine = cardRound(await card(e.token)); const b = await lb(e);
  const rows = standings(b.teams, { holes: 9, rankBy: b.event.rank_by });
  const s = scoreRound((await loadCompletedRounds(DB, 'o1')).find((x) => x.event.id === e.id), {});
  run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
  return { by: b.event.rank_by, table: rows.map((r) => `${r.label} ${r.team.team_name} ${embedScore(r.team, b.event.rank_by)}`), season: s.entries.filter((x) => x.pos === 1).map((x) => x.team_name).join(), share: resultLine({ results: mine.results }), sides: gameWinners(b.game_results, { rankBy: b.event.rank_by }) };
}
await t('only Nassau picked: whoever won the Nassau won, on the table, in the season and in the share text', async () => {
  const r = await everywhere(['nassau']);
  assert.deepEqual(r, { by: 'nassau', table: ['1 Dave 3 up', '2 Mike 3 down'], season: 'Dave', share: 'Dave won the Nassau, 3 up', sides: [] });
  const level = await everywhere(['nassau'], { cards: [NINE, NINE], strokes: [0, 0] });
  assert.deepEqual([level.table, level.season, level.share], [['T1 Mike All square', 'T1 Dave All square'], 'Mike,Dave', 'Dave and Mike tied in the Nassau']);
  assert.equal((await everywhere(['stroke_play', 'nassau'])).share, 'Mike won with 36', 'a group that plays for strokes too goes by strokes');
});
await t('only skins, nine points, Wolf or Bingo Bango Bongo: that game decides', async () => {
  assert.deepEqual(await everywhere(['skins']), { by: 'skins', table: ['1 Mike 4 skins', '2 Dave 3 skins'], season: 'Mike', share: 'Mike won with 4 skins', sides: [] });
  const three = { players: ['Ann', 'Ben', 'Cat'], strokes: [0, 0, 0], cards: [[3, 4, 4, 4, 4, 4, 4, 4, 9], [4, 3, 3, 3, 3, 5, 5, 5, 5], [5, 5, 5, 5, 5, 3, 5, 5, 5]] };
  const nines = await everywhere(['nine_points', 'skins'], three);
  assert.equal(nines.by, 'nine_points'); assert.match(nines.table[0], /^1 Ben \d+(\.\d+)? pts$/); assert.equal(nines.season, 'Ben'); assert.match(nines.share, /^Ben won Nine Points with /);
  assert.deepEqual(nines.sides.map((w) => w.game), ['skins']);
  const wolf = await everywhere(['wolf'], { ...three, more: (e) => run('INSERT INTO wolf_picks (id, event_id, hole_number, wolf_team_id) VALUES (?, ?, 1, ?)', `sw${e.n}`, e.id, e.t(2)) });
  assert.deepEqual([wolf.by, wolf.table, wolf.season, wolf.share], ['wolf', ['T1 Ben 2 pts', 'T1 Ann 2 pts', '3 Cat 0 pts'], 'Ann,Ben', 'Ann and Ben tied in Wolf']);
  const bbb = await everywhere(['bingo', 'bango', 'bongo'], { ...three, more: (e) => run("INSERT INTO game_points (id, event_id, team_id, hole_number, game_type, points) VALUES (?, ?, ?, 1, 'bingo', 1)", `sb${e.n}`, e.id, e.t(2)) });
  assert.deepEqual([bbb.by, bbb.table[0], bbb.season, bbb.share], ['bingo_bango_bongo', '1 Cat 1 pts', 'Cat', 'Cat won Bingo Bango Bongo with 1 point']);
  const none = await everywhere(['skins'], { cards: [NINE, NINE], strokes: [0, 0] });
  assert.equal(none.share, 'Nobody won a skin');
});
await t('a trip: a match on day one and stroke play on day two, both days count (Test Guy\'s 2)', async () => {
  const one = make({ holes: 9, games: ['match_play'], players: ['Ann', 'Ben'], on: 0 }); const two = make({ holes: 9, games: ['stroke_play'], players: ['Ann', 'Ben'], on: 0 });
  run('UPDATE events SET parent_event_id = ?, round_number = 2 WHERE id = ?', one.id, two.id);
  // Day 1: Ann wins more holes with more strokes. Day 2: Ben two better.
  NINE.forEach((p, h) => { score(one, 0, h + 1, h < 3 ? p - 1 : h === 5 ? p + 5 : p); score(one, 1, h + 1, p); score(two, 0, h + 1, p + (h < 2 ? 1 : 0)); score(two, 1, h + 1, p); });
  for (const e of [one, two]) { const b = await lb(e); assert.deepEqual([b.combined.rank_by, b.combined.rows.map((r) => [r.team_name, r.by_round, r.total, r.position])], ['gross', [['Ben', { 1: 0, 2: 0 }, 0, 1], ['Ann', { 1: 2, 2: 2 }, 4, 2]]]); }
  for (const e of [two, one]) run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
});
await t('stroke play: a ball picked up on 5 doesn\'t win, on every screen and in a trip\'s total', async () => {
  const MIKE = NINE.map((p, i) => p + (i === 0 ? 1 : 0)); const gap = NINE.map((p, i) => (i === 4 ? null : p));
  const r = await everywhere(['stroke_play'], { cards: [MIKE, gap], strokes: [0, 0] });
  assert.deepEqual([r.table, r.season, r.share], [['1 Mike +1', '– Dave E'], 'Mike', 'Mike won with 37']);
  const home = NINE.map((p, i) => (i < 5 ? p : null));
  assert.deepEqual((await everywhere(['stroke_play'], { cards: [MIKE, home], strokes: [0, 1] })).season, 'Mike');
  const one = make({ holes: 9, games: ['stroke_play'], players: ['Ann', 'Ben'], on: 0, status: 'completed' }); const two = make({ holes: 9, games: ['stroke_play'], players: ['Ann', 'Ben'], on: 0 });
  run('UPDATE events SET parent_event_id = ?, round_number = 2 WHERE id = ?', one.id, two.id);
  NINE.forEach((p, h) => { score(one, 0, h + 1, p + (h < 2 ? 1 : 0)); score(one, 1, h + 1, p + (h < 2 ? 1 : 0)); score(two, 0, h + 1, p + (h < 2 ? 1 : 0)); if (h < 5) score(two, 1, h + 1, p - (h === 0 ? 1 : 0)); });
  const total = async () => (await lb(two)).combined.rows.map((x) => [x.team_name, x.position, x.total]);
  assert.deepEqual(await total(), [['Ben', 1, 1], ['Ann', 2, 4]], 'day 2 is still on');
  run("UPDATE events SET status = 'completed' WHERE id = ?", two.id);
  assert.deepEqual(await total(), [['Ann', 1, 4], ['Ben', null, 1]]);
  for (const e of [two, one]) run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
});
await t('a split round: a group\'s card goes by the holes the whole field has a score on', async () => {
  const e = make({ holes: 9, games: ['stroke_play'], players: ['Ann', 'Ben', 'Cat', 'Dan'], groups: ['A', 'A', 'B', 'B'], on: 0 });
  NINE.forEach((p, h) => [0, 1, 2, 3].forEach((i) => { if (i < 2 || h < 5) score(e, i, h + 1, p + i); }));
  const places = async (key) => gameSections(cardRound(await card(key)).results)[0].parts[0].rows.map((x) => `${x.place} ${x.team_name}`);
  assert.deepEqual(await places(`GROUP${e.n}B`), ['1 Cat', '2 Dan'], 'still on');
  run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
  assert.deepEqual(await places(`GROUP${e.n}B`), ['– Cat', '– Dan']); assert.deepEqual(await places(`GROUP${e.n}A`), ['1 Ann', '2 Ben']);
  assert.deepEqual(await places(e.token), ['1 Ann', '2 Ben', '– Cat', '– Dan']);
  run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
});
await t('results page: a halved press says halved', () => {
  const rows = (a, b) => [{ team_id: 'a', team_name: 'Ann', points: a }, { team_id: 'b', team_name: 'Ben', points: b }];
  const w = gameWinners({ nassau: { front: rows(5, 4), back: rows(4.5, 4.5), overall: rows(9.5, 8.5) } }, { rankBy: 'nassau' });
  assert.deepEqual(w.map((x) => `${x.part} ${x.text}`), ['Front 9 1 up', 'Back 9 halved'], 'the overall is the main table');
});

await t('nothing private reaches the public leaderboard', async () => {
  const e = make({ games: ['stroke_play', 'skins', 'net_skins', 'wolf'], players: ['Ann', 'Ben', 'Cat'], strokes: [0, 3, 5] });
  for (let i = 0; i < 3; i++) score(e, i, 1, 4 + i);
  run('INSERT INTO wolf_picks (id, event_id, hole_number, wolf_team_id) VALUES (?, ?, 1, ?)', `pw${e.n}`, e.id, e.t(0));
  const b = await lb(e);
  assert.deepEqual(Object.keys(b.game_results).sort(), ['net_skins', 'skins', 'stroke_play', 'wolf']);
  assert.deepEqual(Object.keys(b.game_results.wolf), ['standings']);
  assert.doesNotMatch(JSON.stringify(b), /TEAM|SCORER|GROUP|play_group|access_token/);
});

await t('a press past its bet is refused in plain words, and not saved', async () => {
  const e = make({ games: ['nassau'], players: ['Ann', 'Ben'] });
  const p = (game_type, hole_number) => call(press.onRequestPost, { scorerToken: e.token }, { team_id: e.t(0), game_type, hole_number });
  assert.equal((await p('nassau_front', 12)).error, 'The front nine is holes 1 to 9. Press the back nine or the overall.');
  assert.equal((await p('nassau_back', 3)).status, 400);
  assert.equal((await p('skins', 3)).status, 400);
  assert.equal((await p('nassau_back', 12)).status, 200);
  assert.equal((await card(e.token)).presses.length, 1);
});

await t('the group puts the strokes where its club\'s card has them', async () => {
  const e = make({ games: ['match_play'], players: ['Ann', 'Ben'], strokes: [0, 1], si: 'none' });
  const where = async () => Object.keys(cardRound(await card(e.token)).strokes[0].by[e.t(1)]);
  assert.deepEqual(await where(), ['4']);
  const list = (f) => ({ order: PARS.map((_, i) => ({ hole_number: i + 1, hcp_index: f(i + 1) })) });
  const put = (body, token = e.token) => call(order.onRequestPut, { scorerToken: token }, body, 'PUT');
  for (const bad of [list(() => 1), list((h) => h + 1), { order: list((h) => h).order.slice(1) }, { order: 'x' }, {}]) assert.equal((await put(bad)).status, 400);
  assert.deepEqual(await where(), ['4'], 'nothing changed');
  assert.equal((await put(list((h) => 19 - h))).status, 200);
  assert.deepEqual(await where(), ['18']);
  assert.deepEqual((await call(team.onRequestGet, { accessToken: `TEAM${e.n}1` })).strokes, [{ games: ['match_play'], by: { 18: 1 } }]);
  assert.deepEqual((await call(team.onRequestGet, { accessToken: `TEAM${e.n}0` })).strokes, []);
  assert.equal((await put(list((h) => h), 'nope')).status, 404);
  run("UPDATE events SET status = 'completed' WHERE id = ?", e.id);
  assert.equal((await put(list((h) => h))).status, 403, 'a finished round keeps its strokes');
  const g = make({ games: ['match_play'], players: ['Ann', 'Ben'], groups: ['A', 'B'] });
  assert.equal((await put(list((h) => h), `GROUP${g.n}A`)).status, 403, 'main link only');
  run("UPDATE events SET status = 'archived' WHERE id = ?", e.id);
});

await t('a rematch and a copy keep the strokes on the same holes; a plus handicap turns them on', async () => {
  run("UPDATE organizations SET group_plan = 'crew' WHERE id = 'o1'");
  const si = (id) => DB.raw.prepare('SELECT hcp_index FROM event_holes WHERE event_id = ? ORDER BY hole_number').all(id).map((h) => h.hcp_index);
  const e = make({ games: ['match_play'], players: ['Ann', 'Ben'], strokes: [0, 2], status: 'completed' });
  const r = await call(round.onRequestPost, { scorerToken: e.token }, { action: 'rematch' });
  assert.equal(r.status, 201, JSON.stringify(r));
  const next = DB.raw.prepare('SELECT * FROM events WHERE scorer_token = ?').get(r.scorer_url.split('/').pop());
  assert.deepEqual(si(next.id), SI); assert.equal(next.use_handicaps, 1);
  const c = await call(clone.onRequestPost, { eventId: e.id }, { slug: 'copied', name: 'Copied', copy_teams: true });
  assert.ok(c.id, JSON.stringify(c));
  assert.deepEqual(si(c.id), SI);
  assert.equal(DB.raw.prepare('SELECT use_handicaps AS u FROM events WHERE id = ?').get(c.id).u, 1);
  const plus = await createGroupRound(DB, { orgId: 'o1', courseId: 'c1', holes: 9, pars: PARS.slice(0, 9), games: ['match_play'], entries: [{ team_name: 'Ann', players: ['Ann'], handicap_strokes: -2 }, { team_name: 'Ben', players: ['Ben'], handicap_strokes: 0 }] });
  assert.equal(DB.raw.prepare('SELECT use_handicaps AS u FROM events WHERE id = ?').get(plus.eventId).u, 1);
});

console.log(`\n${passed} passed`);
