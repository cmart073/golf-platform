// Setup checks shared by the event wizard (browser) and the API (server).
// Pure functions only: roster parsing, shotgun / tee-time assignment,
// course-name matching and the "can this event run?" validator.

import { GAME_SIDES, GAME_GUIDE, guideKeyForGame } from './_game_guide.js';
import { FORMATS } from './_format_registry.js';
import { MAIN_ORDER } from './_round_results.js';

// Games that need one scorer for the whole group (from the format registry).
const GROUP_ONLY = new Set(FORMATS.filter((f) => !f.supports_distributed).map((f) => f.id));

// ── Course names ─────────────────────────────────────────────
const COURSE_SUFFIXES = [
  'golf and country club', 'golf & country club', 'country club', 'golf club',
  'golf course', 'golf links', 'golf resort', 'golf center', 'golf', 'gc', 'cc', 'links',
];

export function normalizeCourseName(name) {
  let s = String(name || '').toLowerCase().replace(/&/g, ' & ').replace(/[^a-z0-9& ]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^the /, '');
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of COURSE_SUFFIXES) {
      if (s.endsWith(' ' + suf) && s.length > suf.length + 1) {
        s = s.slice(0, -suf.length - 1).trim();
        changed = true;
      }
    }
  }
  return s.replace(/ /g, '');
}

// Find an existing course that is the same place as `candidate`.
// Same normalized name, and if both sides have a city, the same city.
export function findMatchingCourse(courses, candidate) {
  const key = normalizeCourseName(candidate.name);
  if (!key) return null;
  const city = String(candidate.city || '').trim().toLowerCase();
  const matches = (courses || []).filter((c) => {
    if (normalizeCourseName(c.name) !== key) return false;
    const cCity = String(c.city || '').trim().toLowerCase();
    return !(city && cCity && city !== cCity);
  });
  if (matches.length === 0) return null;
  // Prefer the course whose pars aren't all 4 (someone already fixed it),
  // then the one with the most events.
  matches.sort((a, b) => (Number(b.pars_checked || 0) - Number(a.pars_checked || 0))
    || (Number(b.event_count || 0) - Number(a.event_count || 0)));
  return matches[0];
}

// ── Pars and hole handicaps ──────────────────────────────────
export function allParsDefault(pars, holes) {
  for (let h = 1; h <= holes; h++) if (Number(pars?.[h]) !== 4) return false;
  return true;
}

export function totalPar(pars, holes) {
  let t = 0;
  for (let h = 1; h <= holes; h++) t += Number(pars?.[h]) || 0;
  return t;
}

// Returns a list of problems with the stroke-index entries (empty = fine).
// Blank entries are allowed (index is optional), but entered values must be
// whole numbers 1-18 with no repeats.
export function strokeIndexProblems(hcpIndex, holes) {
  const problems = [];
  const seen = new Map();
  let filled = 0;
  for (let h = 1; h <= holes; h++) {
    const raw = hcpIndex?.[h];
    if (raw === '' || raw == null) continue;
    const n = Number(raw);
    filled++;
    if (!Number.isInteger(n) || n < 1 || n > 18) {
      problems.push(`Hole ${h}: handicap must be 1 to 18`);
      continue;
    }
    if (seen.has(n)) problems.push(`Holes ${seen.get(n)} and ${h} both have handicap ${n}`);
    else seen.set(n, h);
  }
  if (filled > 0 && filled < holes) problems.push(`Hole handicaps are filled on ${filled} of ${holes} holes`);
  return problems;
}

// ── Roster parsing ───────────────────────────────────────────
const HEADER_ALIASES = {
  team: ['team', 'team name', 'teamname', 'group'],
  name: ['name', 'player', 'player name', 'golfer'],
  handicap: ['hcp', 'handicap', 'hdcp', 'hc', 'strokes', 'index'],
  flight: ['flight', 'division', 'div', 'class'],
  hole: ['hole', 'start', 'starting hole', 'start hole'],
  tee_time: ['tee time', 'teetime', 'time', 'tee'],
};

// What a heading says its column is. A number doesn't matter: "HCP 1" is a
// handicap, "Name 2" a player, "Hole #1" a hole.
function headerRole(cell) {
  const c = cell.toLowerCase().replace(/[^a-z ]/g, '').replace(/ +/g, ' ').trim();
  if (c === 'p' && /\d/.test(cell)) return 'player';
  for (const [role, names] of Object.entries(HEADER_ALIASES)) {
    if (names.includes(c)) return role;
  }
  return null;
}
const ALSO_HEADING = /^(phone|mobile|cell|e-?mail|company|sponsor|paid|notes?|shirt)\b/i;

// Is the first line a row of headings? The first cell decides. With a number in
// it, it can also be a team: "Team 1, Ann, Ben" (FL-105). Then the line is only
// headings when the rest of it is too, and the next line doesn't start the same
// way: people do list "Player 1", "Player 2" until they have the names.
function isHeader(cells, next) {
  const [first, ...rest] = cells.map(headerRole);
  if (!first || cells.some((c) => asNumber(c) !== null)) return false;
  if (!/\d/.test(cells[0])) return true;
  if (next && headerRole(next[0])) return false;
  const more = rest.map((r, i) => !!r || ALSO_HEADING.test(cells[i + 1]));
  if (first === 'name' || first === 'player') return next ? more.some(Boolean) : more.length > 0 && more.every(Boolean);
  return !!next && more.length > 0 && more.every(Boolean) && !rest.includes('team');
}

function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : ',';
  return line.split(sep).map((p) => p.trim().replace(/^"(.*)"$/, '$1').trim());
}

function asNumber(s) {
  if (s == null || s === '') return null;
  const n = Number(String(s).replace(/^\+/, ''));
  return Number.isFinite(n) ? n : null;
}

function asTeeTime(s) {
  const m = String(s || '').trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = (m[3] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// Parse pasted rows into team objects.
// opts.teamSize: 1 = individual (each row is one player), >1 = teams.
// opts.useHandicaps: without a header row, a trailing number is a handicap
//   when true, and a starting hole (1-18) when false (legacy CSV rule).
export function parseRoster(raw, opts = {}) {
  const teamSize = Number(opts.teamSize) || 4;
  const individual = teamSize === 1;
  const lines = String(raw || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { rows: [], hasHeader: false };

  const first = splitLine(lines[0]);
  const roles = first.map(headerRole);
  const hasHeader = isHeader(first, lines[1] && splitLine(lines[1]));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const rows = dataLines.map((line) => {
    const cells = splitLine(line).filter((c, i, arr) => c !== '' || i < arr.length);
    const row = { team_name: '', players: [], handicap_strokes: 0, flight: null, starting_hole: null, tee_time: null };

    if (hasHeader) {
      cells.forEach((cell, i) => {
        if (cell === '') return;
        const role = roles[i];
        if (role === 'team') row.team_name = cell;
        else if (role === 'name' || role === 'player' || role === null) row.players.push(cell);
        else if (role === 'handicap') row.handicap_strokes = asNumber(cell) ?? 0;
        else if (role === 'flight') row.flight = cell;
        else if (role === 'hole') row.starting_hole = asNumber(cell);
        else if (role === 'tee_time') row.tee_time = asTeeTime(cell);
      });
      if (!row.team_name) row.team_name = row.players[0] || '';
    } else {
      const parts = cells.filter(Boolean);
      // Trailing tee time (e.g. 8:10)
      if (parts.length > 1 && asTeeTime(parts[parts.length - 1])) row.tee_time = asTeeTime(parts.pop());
      // Trailing number: handicap or starting hole
      if (parts.length > 1 && asNumber(parts[parts.length - 1]) !== null) {
        const n = asNumber(parts.pop());
        if (opts.useHandicaps || individual) row.handicap_strokes = n;
        else if (Number.isInteger(n) && n >= 1 && n <= 18) row.starting_hole = n;
        else row.handicap_strokes = n;
      }
      row.team_name = parts[0] || '';
      row.players = individual ? (parts[0] ? [parts[0]] : []) : parts.slice(1);
      if (individual && parts.length > 1) row.flight = parts[1];
    }
    if (individual && row.players.length === 0 && row.team_name) row.players = [row.team_name];
    return row;
  }).filter((r) => r.team_name);

  return { rows, hasHeader };
}

// ── Start assignment ─────────────────────────────────────────
// Shotgun: one group per hole, spread across the course. When there are
// more groups than holes, the extra groups double up on the longest holes
// (par 5s, then par 4s), the usual "A/B" groups.
export function assignShotgun(count, holes, pars = {}) {
  const out = [];
  if (count <= 0) return out;
  if (count <= holes) {
    for (let i = 0; i < count; i++) {
      out.push({ hole: Math.floor((i * holes) / count) + 1, group: 'A' });
    }
    return out;
  }
  for (let h = 1; h <= holes; h++) out.push({ hole: h, group: 'A' });
  const byLength = [];
  for (let h = 1; h <= holes; h++) byLength.push({ h, par: Number(pars[h]) || 4 });
  byLength.sort((a, b) => b.par - a.par || a.h - b.h);
  const extra = count - holes;
  for (let i = 0; i < extra; i++) {
    out.push({ hole: byLength[i % byLength.length].h, group: i < holes ? 'B' : 'C' });
  }
  return out;
}

export function assignTeeTimes(count, firstTime = '08:00', intervalMin = 10) {
  const t = asTeeTime(firstTime);
  if (!t) return [];
  let [h, m] = t.split(':').map(Number);
  let mins = h * 60 + m;
  const out = [];
  for (let i = 0; i < count; i++) {
    const hh = Math.floor((mins % 1440) / 60);
    const mm = mins % 60;
    out.push(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    mins += Number(intervalMin) || 10;
  }
  return out;
}

export function formatTeeTime(hhmm) {
  const t = asTeeTime(hhmm);
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
}

// True when every hole has a hole handicap.
export function fullStrokeIndex(hcpIndex, holes) {
  if (!hcpIndex) return false;
  for (let h = 1; h <= holes; h++) {
    const n = Number(hcpIndex[h]);
    if (!Number.isInteger(n) || n < 1) return false;
  }
  return true;
}

// Team handicap for a scramble from the players' own handicaps. These are
// the common allowances: 2 players 35% + 15%, 3 players 20/15/10%,
// 4 players 25/20/15/10%, lowest handicap first. Returns a whole number.
export const SCRAMBLE_ALLOWANCE = { 2: [0.35, 0.15], 3: [0.2, 0.15, 0.1], 4: [0.25, 0.2, 0.15, 0.1] };
export function scrambleHandicap(playerHcps) {
  const list = (playerHcps || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const pct = SCRAMBLE_ALLOWANCE[list.length];
  if (!pct) return null;
  return Math.round(list.reduce((sum, h, i) => sum + h * pct[i], 0));
}

// Best ball / shamble: the team score on a hole is the sum of the lowest
// `count` player scores. Null until enough players have a score.
export function teamScoreFromPlayers(strokes, count) {
  const list = (strokes || []).map(Number).filter((s) => Number.isInteger(s) && s > 0).sort((a, b) => a - b);
  if (!count || list.length < count) return null;
  return list.slice(0, count).reduce((a, b) => a + b, 0);
}

// ── Validator ────────────────────────────────────────────────
// input: {
//   name, slug, date, today, holes, courseId,
//   pars: {1:4,...}, parsConfirmed, hcpIndex: {1:7,...},
//   games: [...], scoringMode, teamSize, useHandicaps,
//   startType: 'standard'|'shotgun'|'tee_times', firstTeeTime,
//   roster: [{ team_name, players, handicap_strokes }]
// }
// Returns { errors: [{ step, message }], warnings: [{ step, message }] }.
// Errors block launch. Warnings need a look but are allowed.
export function validateSetup(input = {}) {
  const errors = [];
  const warnings = [];
  const err = (step, message) => errors.push({ step, message });
  const warn = (step, message) => warnings.push({ step, message });

  const holes = Number(input.holes) === 9 ? 9 : 18;
  const games = Array.isArray(input.games) ? input.games : [];
  const roster = Array.isArray(input.roster) ? input.roster : [];
  const sides = roster.length;
  const teamSize = Number(input.teamSize) || 1;

  // Basics
  if (!String(input.name || '').trim()) err('basics', 'Give the event a name.');
  const slug = String(input.slug || '');
  if (!slug) err('basics', 'The event needs a web address.');
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) err('basics', 'The web address can use only lowercase letters, numbers and dashes.');
  if (!input.courseId) err('basics', 'Pick or add a course.');
  if (input.date && input.today && input.date < input.today) warn('basics', 'The date is in the past.');

  // Course card
  if (input.courseId && input.pars) {
    if (allParsDefault(input.pars, holes) && !input.parsConfirmed) {
      err('basics', 'Every hole is par 4. Fix the pars from the scorecard, or confirm they are right.');
    }
    const tp = totalPar(input.pars, holes);
    const [lo, hi] = holes === 18 ? [54, 80] : [27, 40];
    if (tp && (tp < lo || tp > hi)) warn('basics', `Total par is ${tp}. Check the scorecard.`);
    for (const p of strokeIndexProblems(input.hcpIndex, holes)) err('basics', p);
  }

  // Games
  const primaries = games.filter((g) => ['stroke_play', 'match_play', 'jeff_martin', 'stableford'].includes(g));
  if (games.length === 0) err('games', 'Pick at least one game.');
  else if (primaries.length === 0) warn('games', `Only side games are picked, so ${GAME_GUIDE[guideKeyForGame(MAIN_ORDER.find((g) => games.includes(g) || (g === 'bingo_bango_bongo' && games.includes('bingo'))) || games[0])]?.title || 'the game'} ranks the leaderboard.`);
  if (games.includes('stroke_play') && games.includes('match_play')) err('games', 'Pick stroke play or match play, not both.');
  if (games.includes('stableford') && primaries.length > 1) err('games', 'Stableford ranks the leaderboard by points. Do not pick it with another main game.');
  if (games.includes('net_skins') && !input.useHandicaps) warn('games', 'Net skins uses handicaps. Turn on handicaps, or every net score matches gross.');
  const strokesByHole = input.useHandicaps && games.some((g) => ['net_skins', 'stableford', 'match_play', 'nassau', 'nine_points', 'wolf'].includes(g));
  if (strokesByHole && input.courseId && !fullStrokeIndex(input.hcpIndex, holes)) {
    warn('basics', 'Enter the hole handicaps from the scorecard. Without them, strokes go on the longest holes first, and the group can change that on its scorecard.');
  }
  const groupOnly = games.filter((g) => GROUP_ONLY.has(g));
  if (input.scoringMode === 'distributed' && groupOnly.length > 0) {
    const names = [...new Set(groupOnly.map((g) => GAME_GUIDE[guideKeyForGame(g)]?.title || g))];
    err('games', `${names.join(', ')} ${names.length > 1 ? 'need' : 'needs'} one scorer for the group. Switch to "One scorer for the group".`);
  }

  // Player counts per game
  const sideWord = teamSize === 1 ? 'players' : 'teams';
  for (const g of games) {
    const rule = GAME_SIDES[g];
    if (!rule || ['bango', 'bongo'].includes(g)) continue;
    const title = GAME_GUIDE[guideKeyForGame(g)]?.title || g;
    if (sides === 0) {
      if (rule.min > 1) warn('roster', `${title} needs at least ${rule.min} ${sideWord}. Add them before you go live.`);
      continue;
    }
    if (sides < rule.min) err('roster', `${title} needs at least ${rule.min} ${sideWord} to score. You have ${sides}.`);
    else if (rule.max && sides > rule.max) warn('roster', `${title} is usually played with up to ${rule.max} ${sideWord}. You have ${sides}, which still scores.`);
    else if (rule.ideal && sides !== rule.ideal) warn('roster', `${title} is usually played with ${rule.ideal} ${sideWord}. You have ${sides}, which still scores.`);
  }

  // Roster
  if (sides === 0) warn('roster', `No ${sideWord} yet. You can add them later from the event page.`);
  const seen = new Set();
  const dupes = new Set();
  for (const r of roster) {
    const k = String(r.team_name || '').trim().toLowerCase();
    if (seen.has(k)) dupes.add(r.team_name);
    seen.add(k);
    const hcp = Number(r.handicap_strokes || 0);
    if (!Number.isFinite(hcp) || hcp < -10 || hcp > 54) err('roster', `${r.team_name}: handicap ${r.handicap_strokes} looks wrong. Use -10 to 54.`);
  }
  if (dupes.size > 0) err('roster', `Two rows share a name: ${[...dupes].join(', ')}. Make each name different.`);
  if (teamSize > 1) {
    const big = roster.filter((r) => (r.players || []).length > teamSize);
    if (big.length) warn('roster', `${big.length} team${big.length > 1 ? 's have' : ' has'} more than ${teamSize} players.`);
  }
  if (input.useHandicaps && sides > 0 && roster.every((r) => !Number(r.handicap_strokes))) {
    warn('roster', 'Handicaps are on, but every handicap is 0. Net scores will match gross.');
  }
  const balls = Number(input.ballsCounted) || 0;
  if (balls && teamSize > 1 && balls >= teamSize) err('games', `Teams of ${teamSize} can count at most ${teamSize - 1} score${teamSize - 1 > 1 ? 's' : ''} on each hole.`);
  if (balls && teamSize === 1) warn('games', 'Best ball needs teams. With 1 player on each team, each player posts their own score.');
  if (balls && teamSize > 1 && sides > 0 && roster.some((r) => (r.players || []).length < balls)) {
    err('roster', `Each team needs player names for best ball. Some teams have fewer than ${balls} player${balls > 1 ? 's' : ''}.`);
  }
  if (input.scoringMode === 'single' && sides > 8) {
    warn('games', `One scorer for ${sides} ${sideWord} is a lot. Use one link per team for big fields.`);
  }

  // Start
  if (input.startType === 'shotgun' && sides > 0) {
    if (sides > holes * 2) err('start', `A shotgun fits up to ${holes * 2} groups on ${holes} holes. You have ${sides}.`);
    else if (sides > holes) warn('start', `${sides - holes} holes will have two groups (A and B).`);
  }
  if (input.startType === 'tee_times' && !asTeeTime(input.firstTeeTime)) {
    err('start', 'Enter the first tee time, like 8:00.');
  }

  return { errors, warnings };
}
