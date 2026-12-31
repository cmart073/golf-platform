// One rule for hole stroke counts, shared by the team and match score routes.
// Strokes must be a whole number from 1 to 20, sent as a number or a string of
// digits only ("4abc", "4.5", "" and 0 are refused, not quietly dropped).

const STROKES_RE = /^\d{1,2}$/;

export function parseStrokes(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) return null;
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!STROKES_RE.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 20 ? n : null;
}

// scores: [{ team_id, strokes }], teams: [{ id, team_name }].
// All or nothing: the first bad entry fails the whole hole. strokes null with
// a typed time beside it clears that player's box (FL-93).
export function validateHoleScores(scores, teams) {
  if (!Array.isArray(scores) || scores.length === 0) {
    return { ok: false, error: 'Enter at least one score' };
  }
  const list = Array.isArray(teams) ? teams : [];
  if (scores.length > list.length) {
    return { ok: false, error: 'More scores than players' };
  }
  const names = new Map(list.map(t => [t.id, t.team_name || 'A player']));
  const seen = new Set();
  const out = [];
  for (const s of scores) {
    if (!s || typeof s !== 'object') return { ok: false, error: 'Bad score entry' };
    if (!names.has(s.team_id)) return { ok: false, error: 'Unknown player for this match' };
    if (seen.has(s.team_id)) return { ok: false, error: `${names.get(s.team_id)} has two scores` };
    seen.add(s.team_id);
    const clears = s.strokes === null && s.typed_at != null;
    const strokes = clears ? null : parseStrokes(s.strokes);
    if (!clears && strokes == null) {
      const shown = String(s.strokes ?? '').slice(0, 10) || 'blank';
      return { ok: false, error: `Strokes must be 1 to 20 (${names.get(s.team_id)}: ${shown})` };
    }
    out.push({ team_id: s.team_id, strokes });
  }
  return { ok: true, scores: out };
}
