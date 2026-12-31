// FL-94: what the start form checks before it sends, and what it sends. Plain
// functions, so tests can run them beside the server's own rules
// (cleanStart in functions/_free_start.js), which always have the last word.
import { normalizeName } from '../../functions/_season.js';

export const STANDARD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
export const MAX_STROKES = 36;

export const BLANK = {
  players: ['', ''], teams: '1', game: 'match_play', skins: false, skins_carryover: true,
  holes: '18', strokes_count: 0, strokes_to: '', course: '', group: '', website: '',
};

// A name the way the server reads it: no control characters, no < or >.
// eslint-disable-next-line no-control-regex
const plain = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();

// The boxes with a name in them, as [{ box, name }].
export const named = (players) => players.map((v, box) => ({ box, name: plain(v) })).filter((p) => p.name);

// How the round will be scored, from what's picked so far. More than four
// scorecards (players, or teams) play stroke play.
export function shapeOf(form, { isTrip = false } = {}) {
  const count = named(form.players).length;
  const teamSize = isTrip ? Number(form.teams) || 1 : 1;
  const teams = teamSize > 1;
  const matchOk = !teams && count <= 4;
  return { count, teams, teamSize, matchOk, game: matchOk ? form.game : 'stroke_play' };
}

// Everything wrong with the form, by box: p0, p1 ... for the names, then
// strokes and teams. Empty when it can go.
export function checkStart(form, { cap = 4, planName = 'Free', isTrip = false } = {}) {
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
  } else if (Number(form.strokes_count) > 0 && !named(form.players).some((p) => String(p.box) === form.strokes_to)) {
    err.strokes = 'Pick who gets the strokes.';
  }
  return err;
}

// What goes to the server.
export function startBody(form, { isTrip = false, heldToken = null, course = null, pars = null } = {}) {
  const { teams, teamSize, game } = shapeOf(form, { isTrip });
  const holes = Number(form.holes) === 9 ? 9 : 18;
  const strokes = teams ? 0 : Number(form.strokes_count) || 0;
  return {
    ...(heldToken ? { held_token: heldToken } : {}),
    players: form.players.map((v) => v.slice(0, 40)),
    holes, game, skins: form.skins,
    ...(form.skins && !form.skins_carryover ? { skins_carryover: false } : {}),
    ...(teams ? { team_size: teamSize } : {}),
    course: form.course, group: form.group, website: form.website,
    ...(course ? { course_id: course.id } : pars ? { pars: pars.slice(0, holes) } : {}),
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
