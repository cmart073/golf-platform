// FL-60: on a group plan a team's own starting hole is a shotgun start
// (Outing plans). The box shows only when the event is a shotgun, the round
// is split into play groups, or a team already has a hole (so it can be
// cleared). A Trip pass has shotgun starts, so it always has the box (FL-88).
// The server is the gate; this only keeps the screen honest.
export function showStartingHoles({ plan, owner, event, teams }) {
  if (owner || !plan || !plan.group || plan.trip) return true;
  if (event && (event.start_type === 'shotgun' || Number(event.shotgun_start) === 1)) return true;
  const list = teams || [];
  if (plan.features?.play_groups && list.some((t) => t.play_group_id)) return true;
  return list.some((t) => t.starting_hole != null && Number(t.starting_hole) !== 1);
}
