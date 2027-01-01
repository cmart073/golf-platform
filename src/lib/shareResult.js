// FL-66: "Share the result" on a finished group scorecard. Builds one line
// from the standings the scorecard already shows, then the results link.
// Names go out in their public short form, as on the results page.
import { shortName } from '../../functions/_names.js';

function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

// matchPlay: [{ team_name, points }] sorted high first (holes won).
// strokePlay: [{ team_name, gross, net, holes }] sorted best first.
export function resultLine({ matchPlay = null, strokePlay = null, short = true } = {}) {
  const nm = (n) => (short ? shortName(n) : String(n || ''));
  if (Array.isArray(matchPlay) && matchPlay.length >= 2) {
    const [a, b] = matchPlay;
    if (a.points === b.points) return `${nm(a.team_name)} and ${nm(b.team_name)} tied the match`;
    const won = Number.isInteger(a.points) ? a.points : a.points.toFixed(1);
    return `${nm(a.team_name)} won the match, ${plural(won, 'hole', 'holes')} won`;
  }
  const played = (strokePlay || []).filter((r) => r.holes > 0);
  if (played.length >= 2) {
    const [a, b] = played;
    if (a.net === b.net) return `${nm(a.team_name)} and ${nm(b.team_name)} tied`;
    return `${nm(a.team_name)} won with ${a.gross}`;
  }
  if (played.length === 1) return `${nm(played[0].team_name)} shot ${played[0].gross}`;
  return 'Our round is in the books';
}

export function shareText(line, resultsUrl) {
  return `${line}. Results: ${resultsUrl}`;
}
