// One choice out of a few. options: [value, words, not available].
import React from 'react';

export const Pick = ({ label, options, value, onPick }) => (
  <div className="sc-pick" role="group" aria-label={label}>
    {options.map(([v, words, off]) => <button key={String(v)} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} disabled={off} onClick={() => onPick(v)}>{words}{v === value ? ' ✓' : ''}</button>)}
  </div>
);
