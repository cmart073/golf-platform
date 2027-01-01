// The scorecard's own round, worked out on the phone with the same code the
// server uses, so the card and the leaderboard can't disagree (FL-107). Works
// with no signal. Plain JS, tested in Node.
import { roundResults, shotgunOrder } from '../../functions/_round_results.js';
import { getHoleOrder, pastHoles } from '../../functions/_game_scoring.js';

// ctx: what api/score/match/<token>/context sends, with this phone's own
// unsent scores already in it. Returns roundResults' answer.
export function cardRound(ctx) {
  const e = ctx.event || {};
  const teams = (ctx.teams || []).map((t) => ({
    id: t.id, team_name: t.team_name, handicap_strokes: t.handicap_strokes || 0, play_group_id: t.play_group || null, starting_hole: t.starting_hole || null,
    players: t.players || [],
  }));
  const here = new Set(teams.map((t) => t.id));
  const scores = [];
  for (const t of ctx.teams || []) {
    for (const [h, strokes] of Object.entries(t.scores || {})) {
      if (strokes != null) scores.push({ team_id: t.id, hole_number: Number(h), strokes });
    }
  }
  const manualPoints = [];
  for (const [h, hole] of Object.entries(ctx.bbb || {})) {
    for (const g of ['bingo', 'bango', 'bongo']) {
      if (hole?.[g]) manualPoints.push({ team_id: hole[g], hole_number: Number(h), game_type: g, points: 1 });
    }
  }
  return roundResults({
    event: { ...e, enabled_games_json: JSON.stringify(e.enabled_games || ['stroke_play']), bet_config_json: JSON.stringify(ctx.bet_config || {}) },
    teams, scores, manualPoints,
    presses: (ctx.presses || []).filter((p) => here.has(p.team_id)),
    wolfPicks: ctx.wolf_picks || [],
    eventHoles: ctx.holes || [],
  });
}

// Skins a tie has carried to the next hole, for the line under the scores.
// null when skins isn't on or nothing is riding. While somebody who scored
// the hole before is still missing on the newest hole, that hole isn't over:
// the pot before it is what rides. Somebody who stopped playing doesn't hold
// it up, and neither does a ball picked up once that player has played on
// (FL-108).
export function skinsRiding(ctx, results) {
  return ride(ctx, results)?.skins ?? null;
}

// True when they ride on the last hole there is: "the next hole" would be
// wrong once somebody has scored it.
export function ridesOnLast(ctx, results) {
  return Boolean(ride(ctx, results)?.last);
}

function ride(ctx, results) {
  const detail = results?.skins_detail;
  if (!detail || ctx.bet_config?.skins_carryover === false) return null;
  const teams = ctx.teams || [];
  const order = shotgunOrder(ctx.event || {}, teams);
  const start = (id) => order && teams.find((t) => t.id === id)?.starting_hole;
  const past = pastHoles(Object.fromEntries(teams.map((t) => [t.id, t.scores || {}])), (id) => (start(id) ? getHoleOrder(start(id), detail.length) : order));
  const on = (h) => teams.filter((t) => t.scores?.[h] != null || past(t.id, h)).map((t) => t.id);
  const played = detail.filter((d) => d.status !== 'pending');
  const last = played[played.length - 1];
  if (!last) return null;
  const before = played[played.length - 2];
  const open = before ? on(before.hole_number).some((id) => !on(last.hole_number).includes(id))
    : on(last.hole_number).length < teams.length;
  const newest = open ? before : last;
  const at = detail.indexOf(newest);
  return newest?.status === 'tied' && at < detail.length - 1 ? { skins: newest.carry_pot + 1, last: at === detail.length - 2 } : null;
}

// Skins nobody won: tied on the last hole there is, so there is no next hole
// for them to go to. null while there is one, or when somebody won them.
export function skinsLeft(ctx, results) {
  const detail = results?.skins_detail;
  const last = detail?.[detail.length - 1];
  if (last?.status !== 'tied' || ctx.bet_config?.skins_carryover === false) return null;
  return (ctx.teams || []).some((t) => t.scores?.[last.hole_number] == null && Object.values(t.scores || {}).some((v) => v != null)) ? null : last.carry_pot;
}
