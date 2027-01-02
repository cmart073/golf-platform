// FL-103: a new event in three questions. What the page works out, apart from
// the screen, so tests can load it.
import { PUBLIC_PRESETS, GAME_GUIDE, guideKeyForGame } from '../../functions/_game_guide.js';
import { parseRoster } from '../../functions/_setup_checks.js';
import { sidesDenyBody, teamCapFor } from '../../functions/_plan_limits.js';
import { readList } from '../eventpage/helpers.js';

export const nextSaturday = (now = new Date()) => {
  const d = new Date(now);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  return today(d);
};
export const today = (now = new Date()) => new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ── What kind of day ─────────────────────────────────────────
// The four most days are, then the rest behind one tap. A golf group's days
// are other days than an outing's.
const FEW = ['charity_scramble', 'best_ball', 'individual_stroke', 'stableford'];
const FEW_GROUP = ['friends_match', 'skins_game', 'individual_stroke', 'stableford'];
const WORDS = {
  charity_scramble: ['Scramble', 'Teams of 4, best shot each time, one score'],
  best_ball: ['Best ball', 'Pairs. Everyone plays their own, the best counts'],
  individual_stroke: ['Everyone for themselves', 'Regular stroke play'],
  stableford: ['Stableford', 'Points for each hole'],
  friends_match: ['Match with friends', 'Each for themselves, or 2 v 2. Skins on the side'],
  custom: ['Something else', 'Pick the games yourself'],
};
export function kinds(plan) {
  const all = PUBLIC_PRESETS.map((p) => ({ ...p, title: WORDS[p.id]?.[0] || p.label, note: (p.id === 'friends_match' && sidesDenyBody(plan, p.games) ? '' : WORDS[p.id]?.[1]) || p.blurb }));
  const ids = plan?.group ? FEW_GROUP : FEW;
  return { few: ids.map((id) => all.find((p) => p.id === id)), more: all.filter((p) => !ids.includes(p.id)) };
}

// What a kind of day sets. The rest of the answers stay.
export function applyKind(data, p, plan) {
  const most = plan ? teamCapFor(plan, { format_preset: p.id, games: p.games }) : null;
  const cap = most != null && (p.team_size || 0) > most ? most : null; // "something else" is teams of 4, a group plan stops at 2, a Trip pass at 4
  return {
    ...data, preset: p.id, rules_key: p.rules_key || '', enabled_games: [...p.games],
    scoring_mode: p.scoring_mode, team_size: cap || p.team_size, balls_counted: p.balls_counted || null,
    use_handicaps: !!p.use_handicaps, start_type: p.start_type || 'standard', skins_carryover: true,
    // A round with friends is today, an outing is on a Saturday, until they say otherwise.
    date: data.datePicked ? data.date : p.group === 'friends' ? today() : nextSaturday(),
    way: data.wayPicked ? data.way : p.group === 'friends' ? 'type' : 'list',
  };
}

const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0] || '');

// "Teams of 4, shotgun start, each team scores on its own phone. No handicaps."
export function setupWords(d) {
  const solo = Number(d.team_size) === 1;
  const names = (games) => [...new Set(games.map((g) => GAME_GUIDE[guideKeyForGame(g)]?.title || g))];
  const main = d.enabled_games.filter((g) => ['stroke_play', 'match_play', 'stableford'].includes(g));
  const side = names(d.enabled_games.filter((g) => !main.includes(g)));
  const bits = [
    solo ? 'Everyone on their own' : `Teams of ${d.team_size}`,
    !solo && d.balls_counted ? (Number(d.balls_counted) === 1 ? 'the best score on each hole counts' : `the best ${d.balls_counted} scores on each hole count`) : null,
    { shotgun: 'shotgun start', tee_times: 'tee times', standard: 'everyone off hole 1' }[d.start_type],
    d.scoring_mode === 'single' ? 'one phone keeps score for the group' : `each ${solo ? 'player' : 'team'} scores on ${solo ? 'their' : 'its'} own phone`,
  ].filter(Boolean);
  return `${bits.join(', ')}. ${side.length ? `Games: ${list([...names(main), ...side])}. ` : ''}${d.use_handicaps ? 'With handicaps.' : 'No handicaps.'}`;
}

// ── Who's playing ────────────────────────────────────────────
// People write "Magnolia: Mike, Dave" as often as "Magnolia, Mike, Dave", and
// some put semicolons between, or a dash after the team. A time (8:10) is not
// a team name, and a dash only counts when every line has one.
const DASH = /^([^,:]+?)\s+[-\u2013\u2014]\s+([^,]+,.*)$/;
export const tidyList = (text) => {
  const lines = String(text || '').split('\n').map((l) => (l.includes('\t') || l.includes(',') ? l : l.replace(/;/g, ',')));
  const full = lines.filter((l) => l.trim());
  const dashed = full.length > 0 && full.every((l) => !l.includes('\t') && DASH.test(l));
  return lines.map((l) => {
    if (dashed && l.trim()) return l.replace(DASH, '$1, $2');
    const m = l.includes('\t') ? null : l.match(TEAM_LINE);
    return m ? `${m[1]}${m[2].trim() ? `, ${m[2]}` : ''}` : l;
  }).join('\n');
};
const TEAM_LINE = /^([^,:]*):(?!\d)\s*(.*)$/;

// Everyone for themselves, but the line holds a team or several names.
const notOne = (text) => String(text || '').split('\n').map((l, i) => {
  const cells = l.split(l.includes('\t') ? '\t' : /[,;]/).map((c) => c.trim()).filter((c) => c && !/^[+\-\d.: apm]+$/i.test(c));
  const team = !l.includes('\t') && TEAM_LINE.exec(l);
  return (team && team[2].trim()) || cells.length > 2 ? { line: i + 1, why: `Line ${i + 1} has more than one name. Put each player on a line of their own.` } : null;
}).filter(Boolean);

// The rows this event starts with, before starting holes: { rows, bad }.
export function rosterRows(d) {
  const solo = Number(d.team_size) === 1;
  if (d.way === 'later') return { rows: [], bad: [] };
  if (d.way === 'type') {
    const rows = []; const bad = [];
    d.typed.forEach((r, i) => {
      const name = r.name.trim();
      const players = solo ? [] : r.players.split(',').map((x) => x.trim()).filter(Boolean);
      if (!name && !players.length) return;
      if (!name) { bad.push({ line: i + 1, why: `Team ${i + 1} has players but no team name.` }); return; }
      rows.push({ team_name: name, players: solo ? [name] : players, handicap_strokes: d.use_handicaps ? Number(r.hcp) || 0 : 0, flight: null, starting_hole: null, tee_time: null });
    });
    return { rows, bad };
  }
  const text = tidyList(d.teamsRaw);
  const { rows, hasHeader } = parseRoster(text, { teamSize: d.team_size, useHandicaps: d.use_handicaps });
  return { rows, bad: hasHeader ? [] : solo ? notOne(d.teamsRaw) : readList(text).bad };
}

// ── Making it ────────────────────────────────────────────────
export const slugOf = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 60).replace(/-$/, '') || 'event';

// Last week's round has the same name often enough: the address gets a number.
export function freeSlug(name, taken) {
  const base = slugOf(name);
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

// Makes the event, then puts the teams in. `tried` belongs to this one new
// event and is kept between tries, so a second press after a lost answer
// finds what the first one made instead of making another. The first press can
// also get there a moment after the page looked (a phone moving from wifi to
// mobile), so its address is kept: the next press looks for it, and uses the
// same one, which the server takes only once.
// Throws the server's own words, { unsure } when nobody can tell, or { stands }
// when an earlier press got through with other answers than these.
const SAME = ['name', 'date', 'start_time', 'holes', 'course_id', 'team_size', 'start_type'];
const differs = (e, body) => SAME.some((k) => e[k] !== undefined && String(e[k] ?? '') !== String(body[k] ?? ''));
// sides (FAIR-79): who plays with whom, two lists of names, set once the golfers are in.
export async function makeEvent({ api, orgId, body, roster, tried, sides = null, switching = false }) {
  const lost = (e) => !e.fromServer;
  const unsure = () => Object.assign(new Error('no answer'), { unsure: true });
  const sent = JSON.stringify(body);
  const look = async () => {
    const mine = (await api.getEvents(orgId)).find((e) => tried.slugs[e.slug] && !tried.had.includes(e.id));
    if (!mine) return;
    tried.event = { id: mine.id, name: mine.name };
    if (tried.sent.some((x) => x !== sent) && differs(mine, body)) throw Object.assign(new Error('made with other answers'), { stands: true });
  };
  const again = !!tried.slugs && Object.keys(tried.slugs).length > 0;
  if (!tried.event && again) { try { await look(); } catch (e) { throw !e.stands && lost(e) ? unsure() : e; } }
  if (!tried.event) {
    const before = await api.getEvents(orgId);
    if (!again) { tried.had = before.map((e) => e.id); tried.slugs = {}; tried.sent = []; }
    const slug = Object.keys(tried.slugs).find((x) => tried.slugs[x] === body.name) || freeSlug(body.name, new Set([...before.map((e) => e.slug), ...Object.keys(tried.slugs)]));
    tried.slugs[slug] = body.name;
    if (!tried.sent.includes(sent)) tried.sent.push(sent);
    try { tried.event = await api.createEvent(orgId, { ...body, slug }); } catch (e) {
      // A no to the first press is a no. To a later one it can mean that the
      // first just got there: the address is taken, or the plan is full.
      if (!lost(e) && !again) { tried.slugs = {}; throw e; }
      try { await look(); } catch (x) { throw x.stands ? x : unsure(); }
      if (!tried.event) throw lost(e) ? unsure() : e;
    }
  }
  if (!roster.length) return tried.event;
  const inAlready = async () => (await api.getEvent(tried.event.id)).teams.length > 0;
  const together = async () => {
    if (!sides) return tried.event;
    try {
      const { teams } = await api.getEvent(tried.event.id);
      const ids = sides.map((s) => s.map((n) => teams.find((t) => t.team_name === n)?.id || ''));
      await api.setEventSides(tried.event.id, ids, switching);
    } catch (e) { throw lost(e) ? unsure() : e; }
    return tried.event;
  };
  if (tried.teams) { try { if (await inAlready()) return await together(); } catch (e) { throw !e.unsure && lost(e) ? unsure() : e; } }
  tried.teams = true;
  try { await api.importTeams(tried.event.id, roster); } catch (e) {
    if (!lost(e)) throw e;
    let ok; try { ok = await inAlready(); } catch { throw unsure(); }
    if (!ok) throw e;
  }
  return together();
}
