// FL-93: a press asks who pressed, says what it does, then confirms. It can't
// be taken back, so one tap must not be enough.
import React, { useState } from 'react';
import { Sheet } from './ScorePad';
import { pressName } from '../lib/gameView.js';
import { pressRange } from '../../functions/_game_scoring.js';

// orderOf(team id): the holes as that side plays them, null = 1, 2, 3.
// until: the last hole of the match, when partners switch (FAIR-79).
export default function PressSheet({ game, hole, holes, teams, orderOf = () => null, until = null, onPress, onClose }) {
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
      <p className="sc-press-what">A new {pressName(game)} game starts on hole {hole}{game === 'skins' ? '' : ` and ends on ${until ?? pressRange(game, hole, holes, orderOf(who || teams[0]?.id))?.to ?? holes}`}. It can't be taken back.</p>
      <div className="sc-sheet-actions">
        <button type="button" className="sc-btn" disabled={!who || busy} onClick={go}>{who ? `Press from hole ${hole}` : 'Pick who pressed'}</button>
        <button type="button" className="sc-btn out" onClick={onClose}>Not now</button>
      </div>
    </Sheet>
  );
}
