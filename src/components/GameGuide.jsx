import React, { useState } from 'react';
import { GAME_GUIDE } from '../../functions/_game_guide.js';

// How-to-play card. Text lives in functions/_game_guide.js and is written
// in ASD-STE100 Simplified Technical English.
export function GuideBody({ guide }) {
  if (!guide) return null;
  return (
    <div className="guide-body">
      <p className="guide-summary">{guide.summary}</p>
      <p className="guide-players"><strong>Players:</strong> {guide.players}</p>
      <h4>How to play</h4>
      <ol>{guide.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <h4>Scoring</h4>
      <ul>{guide.scoring.map((s, i) => <li key={i}>{s}</li>)}</ul>
      {guide.notes?.length > 0 && (
        <>
          <h4>Notes</h4>
          <ul className="guide-notes">{guide.notes.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </>
      )}
    </div>
  );
}

// Collapsible rules for one guide key.
export function GuideToggle({ guideKey, label = 'How to play', defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const guide = GAME_GUIDE[guideKey];
  if (!guide) return null;
  return (
    <div className={`guide-toggle ${open ? 'open' : ''}`}>
      <button type="button" className="guide-toggle-btn" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} aria-expanded={open}>
        {open ? '▾' : '▸'} {label}
      </button>
      {open && <GuideBody guide={guide} />}
    </div>
  );
}

// A list of rules cards, one per key (event page, player rules page).
export function GuideList({ keys }) {
  return (
    <div className="guide-list">
      {keys.map((k) => GAME_GUIDE[k] && (
        <details key={k} className="guide-card">
          <summary>{GAME_GUIDE[k].title}</summary>
          <GuideBody guide={GAME_GUIDE[k]} />
        </details>
      ))}
    </div>
  );
}
