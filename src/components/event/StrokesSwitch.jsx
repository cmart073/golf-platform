// FL-107: strokes typed in count only when the event counts handicaps. Says
// which it is, beside the strokes, with the button that changes it.
import React, { useState } from 'react';
import { api } from '../../api';

export default function StrokesSwitch({ event, onSaved, onFail, button = 'btn btn-secondary btn-sm' }) {
  const [busy, setBusy] = useState(false);
  const on = Number(event.use_handicaps) === 1;
  const set = async () => {
    setBusy(true);
    try { await api.setUseHandicaps(event.id, !on); await onSaved?.(); } catch (e) { onFail?.(e); } finally { setBusy(false); }
  };
  return (
    <div className="strokes-switch" style={{ margin: '0.6rem 0', fontSize: '0.9rem' }}>
      <p style={{ margin: '0 0 0.4rem' }}>{on ? 'Strokes count in this event, in every game.' : 'Strokes don\u2019t count in this event yet. Every score is gross.'}</p>
      <button type="button" className={button} disabled={busy} onClick={set}>{on ? 'Stop counting strokes' : 'Count strokes'}</button>
    </div>
  );
}
