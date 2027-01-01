// Game results for one event, loaded from the database. Shared by the admin
// game-results route and the scorer's points tally (FL-21) so both read the
// same numbers. `event` is the whole event row: the games, the strokes switch
// and the status all change what a round comes to.
import { safeJsonObj } from './_game_scoring.js';
import { loadRound, roundResults } from './_round_results.js';

export async function loadGameResults(db, event) {
  const round = await loadRound(db, event);
  return { ...roundResults(round), betConfig: safeJsonObj(event.bet_config_json, {}), teams: round.teams };
}
