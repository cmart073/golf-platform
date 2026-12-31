// FL-100: what the event page works out about teams. Pure, so tests can load it.
import { missingNames, hasScores } from '../lib/roster.js';

// How far a team is: { entered, done, submitted, toPar }.
export function progress(team, holes) {
  const par = new Map(holes.map((h) => [h.hole_number, h.par]));
  const list = Object.entries(team.scores || {});
  const strokes = list.reduce((n, [, s]) => n + (s.strokes ?? s), 0);
  const parDone = list.reduce((n, [h]) => n + (par.get(Number(h)) || 0), 0);
  return { entered: list.length, done: holes.length > 0 && list.length >= holes.length, submitted: !!team.locked_at, toPar: list.length ? strokes - parDone : null };
}

export const parText = (v) => (v == null ? '' : v === 0 ? 'E' : v > 0 ? `+${v}` : `${v}`);

export const isShotgun = (event) => event.start_type === 'shotgun' || Number(event.shotgun_start) === 1;

// What a team still lacks before play: ['hole', 'names'].
export function needs(event, team) {
  if (event.status === 'completed') return [];
  const out = [];
  if (isShotgun(event) && team.starting_hole == null) out.push('hole');
  if (missingNames(event, team) && !hasScores(team)) out.push('names');
  return out;
}

// Open starting holes for the teams that have none: free holes first, then a
// second team on the emptiest holes. Answers [{ team, hole }].
export function openHoles(teams, holeCount) {
  const on = new Map(Array.from({ length: holeCount }, (_, i) => [i + 1, 0]));
  for (const t of teams) if (on.has(Number(t.starting_hole))) on.set(Number(t.starting_hole), on.get(Number(t.starting_hole)) + 1);
  return teams.filter((t) => t.starting_hole == null).map((team) => {
    const least = Math.min(...on.values());
    const hole = [...on.keys()].find((h) => on.get(h) === least);
    on.set(hole, least + 1);
    return { team, hole };
  });
}

// A pasted list, one team a line: which lines can go in, and what's wrong with
// the rest. A copy from a spreadsheet has tabs; those count as commas.
export function readList(text) {
  const good = []; const bad = [];
  String(text || '').split('\n').forEach((raw, i) => {
    const line = raw.includes('\t') ? raw.split('\t').map((c) => c.trim().replace(/,/g, ' ')).join(', ') : raw;
    if (!line.trim()) return;
    const cells = line.split(',').map((c) => c.trim());
    if (cells[0]) good.push(line.trim());
    else if (cells.some(Boolean)) bad.push({ line: i + 1, text: raw.trim(), why: `Line ${i + 1} has players but no team name.` });
  });
  return { good, bad };
}

// Every scoring link, one a line, to paste in an email or text.
export const scoringLinks = (teams, origin) => teams.map((t) => `${t.team_name}: ${origin}/score/${t.access_token}`).join('\n');

export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listNames = (names, most = 4) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more`
  : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');
