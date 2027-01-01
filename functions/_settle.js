// FL-21: points tally (settle-up) for paid groups. Pure math, no database.
//
// A group sets a value per point for skins, net skins, nassau and wolf.
// From the game results the scoring engine already makes, each player gets a
// balance, then the balances are netted into the fewest hand-offs. Fairways
// Live never holds, collects or moves money (FL-29); these are the group's
// own numbers, shown only to the scorer and the organizer.
//
// All amounts are whole hundredths of the group's unit (1.50 is 150), so
// every tally adds up to exactly zero.
import { unitLabel } from './_settle_policy.js';

export const TALLY_GAMES = ['skins', 'net_skins', 'nassau', 'wolf'];
// The games a round can keep a tally for. A match gets a value of its own only
// between sides (FAIR-79).
export const tallyGames = (enabled, sided = false) => [...(sided ? ['match_play'] : []), ...TALLY_GAMES].filter((g) => enabled.includes(g));
export const MAX_VALUE = 1000;

export const TALLY_RULES = {
  skins: 'Skins: each skin is worth the value from every other player. Skins still carried at the end pay nobody. A skins press is a second game: its skins count too.',
  net_skins: 'Net skins: same as skins, on net scores.',
  nassau: 'Nassau: front, back and overall are each worth the value, and nine holes are one match. The leader takes it from every other player; a tie for the lead pays nobody. Each press counts as one more.',
  wolf: 'Wolf: the value times each player\'s points, measured against the group average so the tally balances.',
};

// The same for a round with sides. kind: '2v2' or '1v2'.
const SIDE_RULES = {
  match_play: 'Match: ', nassau: 'Nassau: front, back and overall are each a match of their own, and nine holes are one match. ',
  '2v2': 'Each golfer on the side that wins gets the value, each on the other side gives it. A halved match pays nobody. Each press counts as one more.',
  switch: 'Each of the three matches is one value. Each golfer on the side that wins gets it, each on the other side gives it. A halved match pays nobody. Each press counts as one more.',
  '1v2': 'The one alone plays each of the two for the value, so wins or loses it twice. A halved match pays nobody. Each press counts as one more.',
};
const ruleFor = (g, partners) => (partners && (g === 'match_play' || (g === 'nassau' && !partners.turns)) ? SIDE_RULES[g] + SIDE_RULES[partners.kind] : TALLY_RULES[g]);

// Checks a values object from the scorer or organizer. Returns
// { ok: true, values } with only real, non-zero numbers, or { ok: false, error }.
// enabledGames limits the keys to games this round plays.
export function cleanValues(input, enabledGames = TALLY_GAMES, sided = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'values must be an object' };
  }
  const allowed = new Set(tallyGames(enabledGames, sided));
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (!allowed.has(k)) return { ok: false, error: `${k} isn't a tally game in this round` };
    if (v === null || v === '' ) continue;
    const n = typeof v === 'string' ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > MAX_VALUE) {
      return { ok: false, error: `${k} must be a number from 0 to ${MAX_VALUE}` };
    }
    if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
      return { ok: false, error: `${k} can have at most 2 decimal places` };
    }
    if (n > 0) out[k] = Math.round(n * 100) / 100;
  }
  return { ok: true, values: out };
}

// The unit the group typed, or null for plain points. Anything unitLabel
// wouldn't show is refused rather than quietly dropped.
export function cleanUnit(unit) {
  if (unit == null || unit === '') return { ok: true, unit: null };
  if (typeof unit !== 'string') return { ok: false, error: 'unit must be text' };
  const label = unitLabel(unit);
  if (label === 'points') {
    if (unit.trim() === '' || unit.trim().toLowerCase() === 'points') return { ok: true, unit: null };
    return { ok: false, error: 'unit can be up to 3 letters or $ € £' };
  }
  return { ok: true, unit: label };
}

const hundredths = (v) => Math.round(Number(v || 0) * 100);

// Makes a list of signed amounts add to zero by moving the rounding leftover
// onto the biggest amount on the side that has too much.
function balanceToZero(map) {
  const ids = Object.keys(map);
  const sum = ids.reduce((s, id) => s + map[id], 0);
  if (sum === 0 || ids.length === 0) return map;
  let pick = ids[0];
  for (const id of ids) {
    if (sum > 0 ? map[id] > map[pick] : map[id] < map[pick]) pick = id;
  }
  map[pick] -= sum;
  return map;
}

// Segment bet: highest points takes `amount` from each other player; a tie
// for the lead pays nobody.
function segment(rows, amount, out) {
  if (!Array.isArray(rows) || rows.length < 2 || !amount) return;
  const top = Math.max(...rows.map((r) => Number(r.points) || 0));
  const leaders = rows.filter((r) => (Number(r.points) || 0) === top);
  if (leaders.length !== 1) return;
  const winner = leaders[0].team_id;
  for (const r of rows) {
    if (!(r.team_id in out)) continue;
    if (r.team_id === winner) out[r.team_id] += amount * (rows.length - 1);
    else out[r.team_id] -= amount;
  }
}

// A match between sides: the side that is ahead takes the value, and the one
// alone plays both of the others for it. Presses the same. Zero in total.
function sidesMoney(partners, game, amount, pressAmount, out) {
  for (const m of partners.matches) {
    const first = m.over ? m.winner : m.up > 0 ? 0 : m.up < 0 ? 1 : null;
    if (m.game !== game || first == null) continue;
    const sides = m.sides || partners.sides; // partners who switch: each match has its own
    const win = sides[first].ids, lose = sides[1 - first].ids;
    const each = m.press ? pressAmount : amount;
    for (const id of win) out[id] += each * (win.length === 1 ? lose.length : 1);
    for (const id of lose) out[id] -= each * (lose.length === 1 ? win.length : 1);
  }
}

// Per-game balances in hundredths: { game: { team_id: amount } }.
// results is computeGameResults output; teams is [{ id }].
export function moneyByGame(results, values, teams, multipliers = {}) {
  const ids = (teams || []).map((t) => t.id);
  const n = ids.length;
  const byGame = {};
  if (n < 2 || !results) return byGame;
  const zero = () => Object.fromEntries(ids.map((id) => [id, 0]));

  for (const g of ['skins', 'net_skins']) {
    const v = hundredths(values?.[g]);
    const rows = results[g];
    if (!v || !Array.isArray(rows)) continue;
    const won = zero();
    const pressed = g === 'skins' ? (results.skins_presses || []).flatMap((p) => p.results) : [];
    [...rows, ...pressed].forEach((r) => { if (r.team_id in won) won[r.team_id] += Number(r.skins_won) || 0; });
    const total = ids.reduce((s, id) => s + won[id], 0);
    const m = zero();
    ids.forEach((id) => { m[id] = Math.round(v * (n * won[id] - total)); });
    byGame[g] = balanceToZero(m);
  }

  // Somebody taken off the round still wins and loses with their side.
  const sides = results.partners;
  for (const g of sides ? ['match_play', 'nassau'] : []) {
    const v = hundredths(values?.[g]);
    if (!v || !sides.matches.some((m) => m.game === g)) continue;
    const m = { ...zero(), ...Object.fromEntries(sides.gone.map((x) => [x.id, 0])) };
    sidesMoney(sides, g, Math.round(v * (Number(multipliers?.[g]) > 1 ? Number(multipliers[g]) : 1)), v, m);
    byGame[g] = m;
  }

  if (!sides || sides.turns) {
    const v = hundredths(values?.nassau);
    const ns = results.nassau;
    if (v && ns) {
      const mult = Number(multipliers?.nassau) > 1 ? Number(multipliers.nassau) : 1;
      const amount = Math.round(v * mult);
      const m = zero();
      segment(ns.front, amount, m);
      if (ns.back) segment(ns.back, amount, m);
      segment(ns.overall, amount, m);
      (ns.presses || []).forEach((p) => segment(p.results, v, m));
      byGame.nassau = balanceToZero(m);
    }
  }

  {
    const v = hundredths(values?.wolf);
    const rows = results.wolf?.standings;
    if (v && Array.isArray(rows)) {
      const pts = zero();
      rows.forEach((r) => { if (r.team_id in pts) pts[r.team_id] = Number(r.points) || 0; });
      const avg = ids.reduce((s, id) => s + pts[id], 0) / n;
      const m = zero();
      ids.forEach((id) => { m[id] = Math.round(v * (pts[id] - avg)); });
      byGame.wolf = balanceToZero(m);
    }
  }
  return byGame;
}

// Fewest hand-offs: the one owed the most is paid by the one who owes the
// most, until everyone is at zero. n players need at most n - 1 payments.
// balances: { team_id: hundredths }. Returns [{ from, to, amount }].
export function settle(balances) {
  const owe = [];
  const due = [];
  for (const [id, raw] of Object.entries(balances || {})) {
    const a = Math.round(Number(raw) || 0);
    if (a < 0) owe.push({ id, a: -a });
    else if (a > 0) due.push({ id, a });
  }
  const payments = [];
  const byBig = (x, y) => y.a - x.a || (x.id < y.id ? -1 : 1);
  while (owe.length && due.length) {
    owe.sort(byBig); due.sort(byBig);
    const p = owe[0]; const r = due[0];
    const amt = Math.min(p.a, r.a);
    payments.push({ from: p.id, to: r.id, amount: amt });
    p.a -= amt; r.a -= amt;
    if (p.a === 0) owe.shift();
    if (r.a === 0) due.shift();
  }
  return payments;
}

// The whole tally for one round, or null when nothing has a value.
// betConfig: parsed bet_config_json. teams: [{ id, team_name }].
export function buildTally(results, betConfig, teams) {
  const values = betConfig?.values && typeof betConfig.values === 'object' ? betConfig.values : {};
  const sides = results?.partners;
  const set = (sides ? ['match_play', ...TALLY_GAMES] : TALLY_GAMES).filter((g) => Number(values[g]) > 0);
  if (!set.length || !teams || teams.length < 2) return null;
  const byGame = moneyByGame(results, values, teams, betConfig?.multipliers || {});
  if (sides?.gone.length) teams = [...teams, ...sides.gone];
  const total = Object.fromEntries(teams.map((t) => [t.id, 0]));
  for (const g of Object.keys(byGame)) {
    for (const [id, a] of Object.entries(byGame[g])) total[id] += a;
  }
  const name = Object.fromEntries(teams.map((t) => [t.id, t.team_name]));
  return {
    unit: unitLabel(betConfig?.unit),
    values: Object.fromEntries(set.map((g) => [g, Number(values[g])])),
    rules: set.map((g) => ruleFor(g, sides)),
    balances: teams.map((t) => ({
      team_id: t.id, team_name: t.team_name, amount: total[t.id],
      by_game: Object.fromEntries(Object.keys(byGame).map((g) => [g, byGame[g][t.id] || 0])),
    })).sort((a, b) => b.amount - a.amount),
    payments: settle(total).map((p) => ({ ...p, from_name: name[p.from], to_name: name[p.to] })),
  };
}

// "1.50" style text for an amount in hundredths, with the unit.
export function formatAmount(hundredthsAmount, unit = 'points') {
  const a = Math.abs(Math.round(hundredthsAmount));
  const num = a % 100 === 0 ? String(a / 100) : (a / 100).toFixed(2);
  if (['$', '€', '£'].includes(unit)) return `${unit}${num}`;
  return `${num} ${unit}`;
}

// Signed text: "+$4", "-2.50 points", "even".
export function signedAmount(hundredthsAmount, unit = 'points') {
  if (!hundredthsAmount) return 'even';
  return (hundredthsAmount > 0 ? '+' : '-') + formatAmount(hundredthsAmount, unit);
}

// Plain text for the group chat: totals, then who settles with whom. No
// links, handles or codes, ever (FL-29).
export function tallyText(tally, eventName = '') {
  if (!tally) return '';
  const unit = tally.unit || 'points';
  const lines = [`${eventName ? eventName + ': ' : ''}points tally`];
  tally.balances.forEach((b) => lines.push(`${b.team_name}: ${signedAmount(b.amount, unit)}`));
  if (tally.payments.length) {
    lines.push('');
    tally.payments.forEach((p) => lines.push(`${p.from_name} to ${p.to_name}: ${formatAmount(p.amount, unit)}`));
  } else {
    lines.push('', 'All square.');
  }
  lines.push('', "Our group's own record. Fairways Live doesn't hold, collect or pay out money.");
  return lines.join('\n');
}
