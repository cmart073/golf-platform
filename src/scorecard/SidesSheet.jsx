// FAIR-79: change who plays with whom, from the group's card. It asks first: the
// match is counted again from hole 1. Needs signal; the server checks it all.
import React, { useState } from 'react';
import { Sheet } from './ScorePad';
import SidesPick from '../components/SidesPick.jsx';
import { sameSides } from '../../functions/_partners.js';

// started: somebody has a score. onSave(sides) sends it and throws when it fails.
export default function SidesSheet({ golfers, sides, switching = false, holes, maySwitch, games, started, onSave, onClose }) {
  const [next, setNext] = useState(sides); const [turns, setTurns] = useState(switching);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try { await onSave(next, turns); onClose(); } catch (x) { setError(x.fromServer ? x.message : 'No signal. Try again in a moment.'); setBusy(false); }
  };
  return (
    <Sheet label="Who plays whom" onClose={onClose}>
      <div className="sc-sheet-title">Who plays whom?</div>
      <SidesPick golfers={golfers} sides={next} switching={turns} holes={holes} maySwitch={maySwitch} onPick={(s, t) => { setError(''); setNext(s); setTurns(!!t); }} games={games} />
      {started && <p className="sc-press-what">This counts the whole round again from hole 1 with the new sides. No score changes.</p>}
      {error && <p className="sc-order-bad" role="alert">{error}</p>}
      <div className="sc-sheet-actions">
        <button type="button" className="sc-btn" disabled={busy || sameSides(sides, switching, next, turns) || next?.length === 0} onClick={save}>{started ? 'Change the sides' : 'Save'}</button>
        <button type="button" className="sc-btn out" onClick={onClose}>Not now</button>
      </div>
    </Sheet>
  );
}
