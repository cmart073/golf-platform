// FL-66: "Share the result" on a finished group scorecard. Builds one line
// from the standings the scorecard already shows, then the results link.
// Names go out in their public short form, as on the results page.
import { shortName } from '../../functions/_names.js';
import { gamePoints, mainBoard } from '../../functions/_round_results.js';
import { gameName } from './gameView.js';
import { dayWords, sideName } from '../../functions/_partners.js';
import { fmtToPar, upText } from './format.js';

function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

// results: what the card's own round comes to (src/lib/cardRound.js). The
// match is the headline when there is one, then Stableford, then strokes. A
// round of only side games has the one it is about, like the leaderboard.
export function resultLine({ results = {}, short = true } = {}) {
  const nm = (n) => (short ? shortName(n) : String(n || ''));
  const top = (rows, score) => rows.filter((r) => score(r) === score(rows[0]));
  const tied = (rows, what = '') => `${rows.length === 2 ? `${nm(rows[0].team_name)} and ${nm(rows[1].team_name)}` : `${rows.slice(0, -1).map((r) => nm(r.team_name)).join(', ')} and ${nm(rows[rows.length - 1].team_name)}`} tied${what}`;
  const won = (rows, score, line, what) => { const first = top(rows, score); return first.length > 1 ? tied(first, what) : `${nm(rows[0].team_name)} won ${line(rows[0])}`; };
  const first = mainBoard(results);
  const day = first === 'match_play' ? dayWords(results.partners, nm) : ''; // partners who switched
  if (day) return day;
  const between = results.partners?.matches.find((m) => m.key === (first === 'match_play' ? 'match' : first === 'nassau' ? 'overall' : ''));
  if (between?.played) {
    const names = results.partners.sides.map((s) => sideName(s.names.map(nm)));
    const what = first === 'nassau' ? 'the Nassau' : 'the match';
    return between.winner == null ? `${names.join(' and ')} halved ${what}${between.text.replace(/^halved/, '')}` : `${names[between.winner]} won ${what}, ${between.text}`;
  }
  const match = results.match_play;
  if (match?.length >= 2) return won(match, (r) => r.points, (r) => `the match, ${plural(Number(r.points), 'hole', 'holes')} won`, ' the match');
  const points = (results.stableford || []).filter((r) => r.holes_scored > 0);
  if (points.length >= 2) return won(points, (r) => r.points, (r) => `with ${plural(r.points, 'Stableford point', 'Stableford points')}`);
  const played = (results.stroke_play || []).filter((r) => r.holes_scored > 0);
  const placed = played.filter((r) => !r.missing); // a hole without a score: no place
  // A round that stopped at different holes: strokes say nothing side by side.
  const even = placed.every((r) => r.holes_scored === placed[0].holes_scored);
  const strokes = (r) => `with ${r.gross_strokes}${r.net_strokes !== r.gross_strokes ? `, net ${r.net_strokes}` : ''}`;
  const par = (r) => `at ${r.net_to_par ? fmtToPar(r.net_to_par) : 'even par'}${r.net_strokes !== r.gross_strokes ? ' net' : ''} after ${plural(r.holes_scored, 'hole', 'holes')}`;
  if (played.length >= 2 && placed.length) return won(placed, (r) => r.net_to_par, even ? strokes : par);
  if (played.length === 1) return `${nm(played[0].team_name)} shot ${played[0].gross_strokes}`;
  const game = first;
  const side = game === 'strokes' || game === 'jeff_martin' ? null : gamePoints(game, results);
  if (side?.length >= 2) {
    const names = Object.fromEntries((game === 'nassau' ? results.nassau.overall : game === 'wolf' ? results.wolf.standings : results[game]).map((r) => [r.team_id, r.team_name]));
    const rows = side.map((r) => ({ ...r, team_name: names[r.team_id] })).sort((a, b) => b.value - a.value);
    const skins = game === 'skins' || game === 'net_skins';
    if (skins && !rows[0].value) return 'Nobody won a skin';
    const how = (r) => (skins ? `with ${plural(r.value, 'skin', 'skins')}`
      : game === 'nassau' ? `the Nassau, ${rows.length === 2 ? upText(r.value - rows[1].value) : `${plural(r.value, 'hole', 'holes')} won`}`
        : `${gameName(game)} with ${plural(r.value, 'point', 'points')}`);
    return won(rows, (r) => r.value, how, skins ? '' : ` in ${game === 'nassau' ? 'the ' : ''}${gameName(game)}`);
  }
  return 'Our round is in the books';
}

export function shareText(line, resultsUrl) {
  return `${line}. Results: ${resultsUrl}`;
}
