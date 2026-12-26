// FL-83: merge two queued saves of the same group-card hole.
//
// Since FL-81 a shared scorer link sends only the boxes this phone changed.
// The offline queue keeps one entry per scorer link + hole, so a second
// offline save of that hole must add to the first one, not replace it, or
// the first save's other teams are lost. Pure (no IndexedDB) so node tests
// can load it.

// One item per team_id; the newer value wins. Order: teams already queued
// in their order, then teams that are new in this save. Items with no
// team_id are dropped.
export function mergeMatchScores(prev = [], next = []) {
  const byTeam = new Map();
  for (const s of Array.isArray(prev) ? prev : []) {
    if (s && s.team_id != null) byTeam.set(s.team_id, s);
  }
  for (const s of Array.isArray(next) ? next : []) {
    if (s && s.team_id != null) byTeam.set(s.team_id, s);
  }
  return [...byTeam.values()];
}

// Queue payload { scorerToken, hole_number, scores }: keep the new
// payload's fields and merge the scores.
export function mergeMatchPayload(oldPayload, newPayload) {
  return {
    ...(newPayload || {}),
    scores: mergeMatchScores(oldPayload?.scores, newPayload?.scores),
  };
}
