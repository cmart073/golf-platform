// Game results for one event, loaded from the database. Shared by the admin
// game-results route and the scorer's points tally (FL-21) so both read the
// same numbers. `event` is the whole event row: the games, the strokes switch
// and the status all change what a round comes to.
import { safeJsonObj } from './_game_scoring.js';
import { loadRound, roundResults } from './_round_results.js';

// have: rows the caller already read.
export async function loadGameResults(db, event, have = {}) {
  const round = await loadRound(db, event, have);
  return { ...roundResults(round), betConfig: safeJsonObj(event.bet_config_json, {}), teams: round.teams };
}
