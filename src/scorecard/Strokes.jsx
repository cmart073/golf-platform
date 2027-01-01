// FL-107: who gets a stroke on which hole, said before anyone asks. Open until
// the first score is in, then behind its heading. The group can put the
// strokes where its club's card has them.
import React, { useState } from 'react';
import { Sheet } from './ScorePad';
import { holeList, strokeSentence } from '../../functions/_strokes.js';
import { gameName } from '../lib/gameView.js';

// plan: [{ games, by: { team: { hole: strokes } } }], from roundResults.
// onSave(order): sends the card's hole handicaps; missing = can't change them.
export default function Strokes({ plan, teams, holes, open, onSave }) {
  const [asking, setAsking] = useState(false);
  if (!plan.length) return null;
  const lines = plan.map((s) => ({
    title: plan.length > 1 ? s.games.map(gameName).join(', ') : '',
    rows: teams.map((t) => strokeSentence(t.team_name, s.by[t.id], holes.length)).filter(Boolean),
  }));
  return (
    <details className="sc-strokes" open={open}>
      <summary>Strokes: who gets them, and where</summary>
      {lines.map((l) => (
        <div key={l.title}>
          {l.title && <b>{l.title}</b>}
          {l.rows.length ? l.rows.map((r) => <p key={r}>{r}</p>) : <p>Nobody gets a stroke.</p>}
        </div>
      ))}
      {onSave && <button type="button" className="sc-link" onClick={() => setAsking(true)}>Does your club's card say other holes?</button>}
      {asking && <OrderSheet holes={holes} onSave={onSave} onClose={() => setAsking(false)} />}
    </details>
  );
}

function OrderSheet({ holes, onSave, onClose }) {
  const [vals, setVals] = useState(() => (holes.every((h) => h.hcp_index) ? Object.fromEntries(holes.map((h) => [h.hole_number, String(h.hcp_index)])) : {}));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    const by = {};
    for (const h of holes) {
      const n = Number(vals[h.hole_number]);
      if (!Number.isInteger(n) || n < 1 || n > 18) { setError(`Hole ${h.hole_number} needs a number from 1 to 18.`); return; }
      if (by[n]) { setError(`Holes ${by[n]} and ${h.hole_number} both have ${n}. Each number is used once.`); return; }
      by[n] = h.hole_number;
    }
    setBusy(true);
    try {
      await onSave(holes.map((h) => ({ hole_number: h.hole_number, hcp_index: Number(vals[h.hole_number]) })));
      onClose();
    } catch (x) { setError(x.fromServer ? x.message : 'No signal. Try again in a moment.'); setBusy(false); }
  };
  return (
    <Sheet label="Hole handicaps" onClose={onClose}>
      <form onSubmit={save} noValidate>
        <div className="sc-sheet-title">Hole handicaps</div>
        <p className="sc-soft">Copy the handicap line from your club's card. The hole with 1 gets the first stroke. It counts for this round, scores already in included.</p>
        <div className="sc-order">
          {holes.map((h) => (
            <label key={h.hole_number}>Hole {h.hole_number}
              <input inputMode="numeric" maxLength={2} value={vals[h.hole_number] || ''}
                onChange={(e) => { setError(''); setVals({ ...vals, [h.hole_number]: e.target.value.replace(/\D/g, '') }); }} />
            </label>
          ))}
        </div>
        {error && <p className="sc-order-bad" role="alert">{error}</p>}
        <div className="sc-sheet-actions">
          <button type="submit" className="sc-btn" disabled={busy}>Save</button>
          <button type="button" className="sc-btn out" onClick={onClose}>Not now</button>
        </div>
      </form>
    </Sheet>
  );
}

// "Hole 5 has no score for Ben. It counts as lost when the round is finished."
// Holes still to come aren't left out: only one with a later hole played.
export function BlankHoles({ blanks, teams, finished }) {
  const last = Math.max(0, ...teams.flatMap((t) => Object.keys(t.scores).filter((h) => t.scores[h] != null).map(Number)));
  const by = {};
  for (const b of blanks) if (finished || b.hole_number < last) (by[b.team_name] ||= []).push(b.hole_number);
  return Object.entries(by).map(([name, list]) => {
    const one = list.length === 1;
    return (
      <p key={name} className="sc-blank">
        {one ? `Hole ${list[0]} has` : `Holes ${holeList(list)} have`} no score for {name}.{' '}
        {finished ? `${one ? 'It counts' : 'They count'} as lost in the match.` : `${one ? 'It counts' : 'They count'} as lost in the match when the round is finished.`}
      </p>
    );
  });
}
