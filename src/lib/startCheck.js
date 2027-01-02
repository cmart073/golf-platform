// FL-94: what the start form checks before it sends, and what it sends. Plain
// functions, so tests can run them beside the server's own rules
// (cleanStart in functions/_free_start.js), which always have the last word.
import { normalizeName } from '../../functions/_season.js';
import { canHaveSides, canSwitch, keepSides, mustPick, pickWords } from './sides.js';
import { samePairing } from '../../functions/_partners.js';
import { sidesDenyBody } from '../../functions/_plan_limits.js';

export const STANDARD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
export const MAX_STROKES = 36;

export const BLANK = {
  players: ['', ''], teams: '1', game: 'match_play', skins: false, skins_carryover: true,
  holes: '18', strokes_count: 0, strokes_to: '', course: '', group: '', website: '',
  // picked: the saved course they chose. pars: typed by hand. Both live in the
  // form, so whatever keeps the form keeps them too.
  picked: null, pars: null,
  // FAIR-79. sides: who plays with whom, as two lists of name boxes (so a typo
  // put right changes nothing). each: { box: strokes }, used with sides.
  // switching: the partners switch, and sides start together.
  sides: null, switching: false, each: {},
};

// What picking a saved course (or null: not that one) changes. Nine holes
// that came with a course leave with it.
export function withCourse(form, c) {
  const own = form.picked?.holes === 9 ? form.ownHoles || '18' : form.holes;
  return { picked: c, ...(c ? { course: c.name } : {}), ownHoles: own, holes: c?.holes === 9 ? '9' : own };
}

// Is anything in the closed part of the form filled in?
export const usesMore = (form) => !!(form.course || form.pars || form.group || form.holes !== BLANK.holes || Number(form.strokes_count));

// Why a start didn't go through, in words. offline: the phone knew it had no
// signal when the button was tapped. Without an answer nobody here can tell
// whether the round was made, so it doesn't say either way.
export function startTrouble(ex, { offline = false, held = false } = {}) {
  if (ex?.fromServer) return ex.message;
  if (ex?.status) return 'Something went wrong on our side. Give it a minute and try again.';
  if (ex?.name !== 'TypeError') return ex?.message || 'Something went wrong. Please try again.';
  if (offline) return 'No signal, so nothing was sent. Try again when you have a bar.';
  return held ? 'The signal dropped before we heard back, so your round may be started already. Press start again when you have a bar. You get that same round, not a second one.'
    : 'The signal dropped before we heard back, so your round may be started already. Press start again when you have a bar. It won\u2019t be made twice.';
}

// A name the way the server reads it: no control characters, no < or >.
// eslint-disable-next-line no-control-regex
const plain = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();

// The boxes with a name in them, as [{ box, name }].
export const named = (players) => players.map((v, box) => ({ box, name: plain(v) })).filter((p) => p.name);

// FL-102: does the round that was there already have other names than the form?
export const otherNames = (typed, saved) => named(typed).map((p) => normalizeName(p.name)).join('|') !== (saved || []).map(normalizeName).join('|');

// FAIR-79: or other partners? Both as names, none for everyone for themselves.
const pairs = (sides) => (sides ? sides.map((s) => s.map(normalizeName)) : null);
export const otherSides = (sent, saved) => !samePairing(pairs(sent.sides), pairs(saved.sides)) || !!sent.switching !== !!saved.switching;

// How the round will be scored, from what's picked so far. More than four
// scorecards (players, or teams) play stroke play.
export function shapeOf(form, { isTrip = false } = {}) {
  const count = named(form.players).length;
  const teamSize = isTrip ? Number(form.teams) || 1 : 1;
  const teams = teamSize > 1;
  const matchOk = !teams && count <= 4;
  return { count, teams, teamSize, matchOk, game: matchOk ? form.game : 'stroke_play' };
}

// Can this round be played between sides? Free has none (SIDE_GAMES), so the
// form for a Free round is as it always was.
export function sidesOffered(form, { isTrip = false, planId = 'group_free' } = {}) {
  const { game, count } = shapeOf(form, { isTrip });
  return canHaveSides([game], count) && !sidesDenyBody(planId, [game]);
}

// The sides of this round as it stands, or null: everyone for themselves.
export function sidesOf(form, opts = {}) {
  return sidesOffered(form, opts) ? keepSides(form.sides, named(form.players).map((p) => String(p.box))) : null;
}

// Did they ask for sides in a game that has them? Picked or not.
export function sidesWanted(form, opts = {}) {
  return !!form.sides && sidesOffered(form, opts);
}

// Everything wrong with the form, by box: p0, p1 ... for the names, then
// strokes and teams. Empty when it can go.
export function checkStart(form, { cap = 4, planName = 'Free', planId = 'group_free', isTrip = false } = {}) {
  const err = {};
  if (!plain(form.players[0])) err.p0 = 'Add your name.';
  if (!plain(form.players[1])) err.p1 = 'Add your buddy\u2019s name. Two names start a round.';
  const seen = new Set();
  named(form.players).forEach(({ box, name }, i) => {
    const key = normalizeName(name);
    if (seen.has(key)) err[`p${box}`] = 'Each player needs a different name.';
    else if (i >= cap) err[`p${box}`] = `${planName} covers up to ${cap} players.`;
    seen.add(key);
  });
  const { count, teams, teamSize } = shapeOf(form, { isTrip });
  if (teams) {
    if (count < teamSize * 2) err.teams = `Teams of ${teamSize} need at least ${teamSize * 2} players.`;
    else if (count % teamSize === 1) err.teams = `With teams of ${teamSize}, the last team would have one player. Add a player or pick another team size.`;
  } else if (!sidesWanted(form, { isTrip, planId }) && Number(form.strokes_count) > 0 && !named(form.players).some((p) => String(p.box) === form.strokes_to)) {
    err.strokes = 'Pick who gets the strokes.';
  }
  // FAIR-79: sides were asked for, so they say which before it starts.
  if (sidesWanted(form, { isTrip, planId }) && mustPick(form.sides, sidesOf(form, { isTrip, planId }))) err.sides = `${pickWords(count, form.switching && canSwitch([shapeOf(form, { isTrip }).game], count))}.`;
  return err;
}

// What goes to the server.
export function startBody(form, { isTrip = false, heldToken = null, planId = 'group_free' } = {}) {
  const { teams, teamSize, game } = shapeOf(form, { isTrip });
  const holes = Number(form.holes) === 9 ? 9 : 18;
  const sides = sidesOf(form, { isTrip, planId });
  const strokes = teams || sides ? 0 : Number(form.strokes_count) || 0;
  const nameIn = (box) => plain(form.players[box]);
  return {
    ...(heldToken ? { held_token: heldToken } : {}),
    players: form.players.map((v) => v.slice(0, 40)),
    holes, game, skins: form.skins,
    ...(form.skins && !form.skins_carryover ? { skins_carryover: false } : {}),
    ...(teams ? { team_size: teamSize } : {}),
    course: form.course, group: form.group, website: form.website,
    ...(form.picked ? { course_id: form.picked.id } : form.pars ? { pars: form.pars.slice(0, holes) } : {}),
    ...(sides && form.switching && canSwitch([game], named(form.players).length) ? { switching: true } : {}),
    ...(sides ? { sides: sides.map((s) => s.map(nameIn)), strokes: form.players.map((_, i) => Number(form.each?.[i]) || 0) } : {}),
    // Blank boxes are skipped on the server, so send the place among the names.
    ...(strokes ? { strokes_count: strokes, strokes_to: named(form.players).findIndex((p) => String(p.box) === form.strokes_to) + 1 } : {}),
  };
}

// The names from this phone's last Free round, for "same players again".
export function sameAgain(saved) {
  const names = saved?.players;
  if (!Array.isArray(names) || names.length < 2 || names.length > 4) return null;
  return names.map((n) => String(n).slice(0, 40));
}
