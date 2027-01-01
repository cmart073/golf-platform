// FL-93: tap a number and it's saved. No box to type in, no Save button.
import React, { useEffect, useRef, useState } from 'react';
import { padNumbers, scoreName } from './holes.js';

const ALL = Array.from({ length: 20 }, (_, i) => i + 1);

// name: whose score, for screen readers and the "Other" sheet.
// onPick(v): v is 1 to 20, or null to clear (unless clearable is off).
export default function ScorePad({ name, hole, par, value, waiting, big = false, clearable = true, onPick }) {
  const [more, setMore] = useState(false);
  const show = padNumbers(par, big);
  const odd = value != null && !show.includes(value);
  const cls = (v, on) => `${v === par ? 'par ' : ''}${on ? `on${waiting ? ' hold' : ''}` : ''}`.trim() || undefined;
  useEffect(() => { setMore(false); }, [hole]);
  return (
    <>
      <div className={`sc-pad${big ? ' big' : ''}`} role="group" aria-label={`${name}, hole ${hole}`}>
        {show.map((v) => (
          <button key={v} type="button" className={cls(v, v === value)} aria-pressed={v === value}
            aria-label={`${name}, ${v}`} data-score={v} onClick={() => onPick(v)}>
            {v}<small>{scoreName(v, par)}</small>
          </button>
        ))}
        <button type="button" className={cls(null, odd)} aria-pressed={odd} aria-haspopup="dialog"
          aria-label={`${name}, ${odd ? `${value}, change` : 'another score'}`} data-score="other" onClick={() => setMore(true)}>
          {odd ? value : '…'}<small>Other</small>
        </button>
      </div>
      {more && (
        <Sheet label={`${name}, hole ${hole}`} onClose={() => setMore(false)}>
          <div className="sc-sheet-title">{name}, hole {hole}</div>
          <div className="sc-pad all">
            {ALL.map((v) => (
              <button key={v} type="button" className={cls(v, v === value)} aria-pressed={v === value} data-score={v}
                onClick={() => { setMore(false); onPick(v); }}>{v}</button>
            ))}
          </div>
          <div className="sc-sheet-actions">
            {clearable && value != null && <button type="button" className="sc-btn out" onClick={() => { setMore(false); onPick(null); }}>Clear this score</button>}
            <button type="button" className="sc-btn out" onClick={() => setMore(false)}>Close</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

// A panel that slides over the bottom of the card.
export function Sheet({ label, onClose, children }) {
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const from = document.activeElement;
    box.current?.focus();
    const key = (e) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (from?.isConnected) from.focus?.({ preventScroll: true }); };
  }, []);
  return (
    <div className="sc-sheet" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  );
}
