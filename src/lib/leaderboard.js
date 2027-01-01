// Display helpers for the public leaderboard. Kept free of React so they
// can be unit-tested in plain Node.

// Position labels in golf style: teams on the same score share a place and
// show "T" (T2, T2, 4). The server has already sorted the rows. When both
// teams have finished, matching cards decided their order, so they get
// separate places unless their cards also match exactly (flagged by the
// server as card_off_tied).
export function positionLabels(teams, { holes, scoreOf, cardOff = true }) {
  const labels = [];
  let place = 0;
  for (let i = 0; i < teams.length; i++) {
    const t = teams[i];
    // A team that hasn't posted a hole has no place yet, and one with a hole
    // missing in a finished round of stroke play has none at all.
    if (t.holes_completed === 0 || t.missing) { labels.push({ place: null, tied: false, none: true }); continue; }
    const prev = teams[i - 1];
    const sameAsPrev = prev && isTied(prev, t, holes, scoreOf, cardOff);
    if (!sameAsPrev) place = i + 1;
    labels.push({ place, tied: false });
    if (sameAsPrev) {
      labels[i].tied = true;
      labels[i - 1].tied = true;
    }
  }
  return labels.map(l => ({ place: l.place, label: l.none ? '–' : l.tied ? `T${l.place}` : String(l.place) }));
}

function isTied(a, b, holes, scoreOf, cardOff) {
  if (scoreOf(a) !== scoreOf(b)) return false;
  if (!cardOff) return true;
  const aDone = a.holes_completed >= holes;
  const bDone = b.holes_completed >= holes;
  if (aDone && bDone) return !!b.card_off_tied;
  return true;
}

// "2026-07-03" -> "Jul 3, 2026". Parsed as a calendar date so the day never
// shifts with the viewer's time zone. Anything else is returned unchanged.
export function formatEventDate(value) {
  if (!value || typeof value !== 'string') return value || '';
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return value;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
