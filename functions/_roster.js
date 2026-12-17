// Roster fill-in links (FL-6). An organizer makes a link for a team that is
// missing player names and sends it however they like; the captain types the
// names. Pure helpers here, so they can be tested without a database.

export const MAX_SLOTS = 8;
export const MAX_NAME = 60;

export function parseNames(playersJson) {
  try {
    const v = JSON.parse(playersJson || '[]');
    return Array.isArray(v) ? v.map((p) => String(p ?? '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

// How many name boxes the captain sees: the planned team size, or the
// current count plus two when the organizer set none. Never fewer than the
// names already there.
export function slotsFor(event, names) {
  const have = (names || []).length;
  const size = Number(event?.team_size);
  const base = Number.isInteger(size) && size >= 1 ? size : have + 2;
  return Math.max(have, Math.min(MAX_SLOTS, Math.max(1, base)));
}

// A team is missing names when it has fewer than the planned team size, or
// no names at all when the organizer set no team size.
export function isIncomplete(event, names) {
  const have = (names || []).length;
  const size = Number(event?.team_size);
  if (Number.isInteger(size) && size >= 1) return have < Math.min(size, MAX_SLOTS);
  return have === 0;
}

// The link works until the event is finished or the team has a score, so a
// leaked link can never rename players in the middle of a round.
export function rosterOpen(event, team, hasScores) {
  return !!team?.roster_token && event?.status !== 'completed' && !hasScores;
}

function cleanOne(v) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Names the captain sent, merged over the names already saved. A name that
// is already there keeps its slot (some games refer to players by position);
// a blank box over an existing name keeps that name. New names fill in after.
// Returns { names } or { error }.
export function cleanNames(input, existing, slots) {
  if (!Array.isArray(input)) return { error: 'Send the player names as a list.' };
  if (input.length > slots) return { error: `This team has room for ${slots} players.` };
  const out = [...(existing || [])];
  const added = [];
  for (let i = 0; i < input.length; i++) {
    const name = cleanOne(input[i]);
    if (name.length > MAX_NAME) return { error: `Names can be up to ${MAX_NAME} characters.` };
    if (i < out.length) {
      if (name) out[i] = name;
    } else if (name) {
      added.push(name);
    }
  }
  const names = [...out, ...added];
  if (names.length > slots) return { error: `This team has room for ${slots} players.` };
  if (names.length === 0) return { error: 'Type at least one player name.' };
  return { names };
}

export async function teamHasScores(db, teamId) {
  const a = await db.prepare('SELECT 1 AS x FROM hole_scores WHERE team_id = ? LIMIT 1').bind(teamId).first();
  if (a) return true;
  try {
    const b = await db.prepare('SELECT 1 AS x FROM player_hole_scores WHERE team_id = ? LIMIT 1').bind(teamId).first();
    return !!b;
  } catch {
    return false;
  }
}
