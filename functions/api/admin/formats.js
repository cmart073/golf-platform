import { listFormatsForUI, inferScoringMode, canUseDistributed } from '../../_format_registry.js';
import { presetsFor } from '../../_game_guide.js';
import { isOwner } from '../../_plan_limits.js';
import { json } from '../../_shared.js';

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const games = url.searchParams.get('games');
  const selected = games ? games.split(',').filter(Boolean) : null;

  // Private games (Jeff Martin) are listed for the owner only.
  const showPrivate = isOwner(context);
  const payload = { formats: listFormatsForUI({ showPrivate }), presets: presetsFor(showPrivate) };
  if (selected) {
    payload.selected = selected;
    payload.inferred_scoring_mode = inferScoringMode(selected);
    payload.can_use_distributed = canUseDistributed(selected);
  }
  return json(payload);
}
