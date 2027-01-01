// FL-93: a press asks who pressed, says what it does, then confirms. It can't
// be taken back, so one tap must not be enough.
import React, { useState } from 'react';
import { Sheet } from './ScorePad';

export const PRESS_NAMES = {
  nassau_front: 'Front 9', nassau_back: 'Back 9', nassau_overall: 'Overall', match_play: 'Match Play', skins: 'Skins',
};
export const pressName = (game) => PRESS_NAMES[game] || String(game).replace(/_/g, ' ');

export default function PressSheet({ game, hole, teams, onPress, onClose }) {
  const [who, setWho] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await onPress(who); } finally { onClose(); } };
  return (
    <Sheet label="Who's pressing?" onClose={onClose}>
      <div className="sc-sheet-title">Who's pressing?</div>
      <div className="sc-pick">
        {teams.map((t) => (
          <button key={t.id} type="button" className={who === t.id ? 'on' : undefined} aria-pressed={who === t.id} onClick={() => setWho(t.id)}>
            {t.team_name}{who === t.id ? ' ✓' : ''}
          </button>
        ))}
      </div>
      <p className="sc-press-what">A new {pressName(game)} game starts on hole {hole}. It can't be taken back.</p>
      <div className="sc-sheet-actions">
        <button type="button" className="sc-btn" disabled={!who || busy} onClick={go}>{who ? `Press from hole ${hole}` : 'Pick who pressed'}</button>
        <button type="button" className="sc-btn out" onClick={onClose}>Not now</button>
      </div>
    </Sheet>
  );
}
