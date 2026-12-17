import { listFormatsForUI, inferScoringMode, canUseDistributed } from '../../_format_registry.js';
import { PRESETS } from '../../_game_guide.js';
import { json } from '../../_shared.js';

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const games = url.searchParams.get('games');
  const selected = games ? games.split(',').filter(Boolean) : null;

  const payload = { formats: listFormatsForUI(), presets: PRESETS };
  if (selected) {
    payload.selected = selected;
    payload.inferred_scoring_mode = inferScoringMode(selected);
    payload.can_use_distributed = canUseDistributed(selected);
  }
  return json(payload);
}
