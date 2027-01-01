// Stroke-play ordering for the public leaderboard.
//
// Rows need: to_par, holes_completed, last_updated, _card_off (array of
// matching-card totals: last 9, 6, 3, 1). Lower to_par wins; more holes
// played ranks first on the same score; finished teams on the same score are
// split by matching cards; otherwise whoever posted first stays ahead.
// Sets card_off_tied on a finished row whose cards match the row above
// exactly, so the page can still show a shared place. Removes _card_off.
// A row with `missing` (holes it has no score on, in a finished round) has no
// place and goes below everyone who has one (Rule 3.3c).
export function cardOffTotals(byHole, holes) {
  const lastN = (n) => {
    let sum = 0;
    for (let h = holes - n + 1; h <= holes; h++) sum += byHole[h] ?? 99;
    return sum;
  };
  return holes >= 9 ? [lastN(9), lastN(6), lastN(3), lastN(1)] : [lastN(1)];
}

// key picks the score field to rank on: 'to_par' (gross) or 'net_to_par'.
export function rankStrokePlay(rows, holes, key = 'to_par') {
  const bothDone = (a, b) => a.holes_completed >= holes && b.holes_completed >= holes;
  const compareCardOff = (a, b) => {
    if (!bothDone(a, b)) return 0;
    for (let i = 0; i < a._card_off.length; i++) {
      if (a._card_off[i] !== b._card_off[i]) return a._card_off[i] - b._card_off[i];
    }
    return 0;
  };

  rows.sort((a, b) => {
    // Teams that haven't posted a hole yet go below everyone who has.
    const aStarted = a.holes_completed > 0, bStarted = b.holes_completed > 0;
    if (aStarted !== bStarted) return aStarted ? -1 : 1;
    if (!a.missing !== !b.missing) return a.missing ? 1 : -1;
    if (a[key] !== b[key]) return a[key] - b[key];
    if (a.holes_completed !== b.holes_completed) return b.holes_completed - a.holes_completed;
    const co = compareCardOff(a, b);
    if (co !== 0) return co;
    if (!a.last_updated) return 1;
    if (!b.last_updated) return -1;
    return a.last_updated < b.last_updated ? -1 : 1;
  });

  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    if (prev && prev[key] === row[key] && bothDone(prev, row) && compareCardOff(prev, row) === 0) {
      row.card_off_tied = true;
    }
  });
  rows.forEach(row => { delete row._card_off; });
  return rows;
}
