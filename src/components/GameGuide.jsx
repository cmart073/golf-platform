import React, { useState } from 'react';
import { GAME_GUIDE, guideKeysForEvent, guideFor } from '../../functions/_game_guide.js';
import '../styles/game-guide.css';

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
export function GuideToggle({ guideKey, label = 'How to play', defaultOpen = false, skinsCarryover = true }) {
  const [open, setOpen] = useState(defaultOpen);
  const guide = guideFor(guideKey, { skinsCarryover });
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
export function GuideList({ keys, skinsCarryover = true, entries = null }) {
  return (
    <div className="guide-list">
      {keys.map((k) => GAME_GUIDE[k] && (
        <details key={k} className="guide-card">
          <summary>{GAME_GUIDE[k].title}</summary>
          <GuideBody guide={guideFor(k, { skinsCarryover, entries })} />
        </details>
      ))}
    </div>
  );
}

// "How to play" block for one event: the format rules (from its preset)
// plus every game it uses. Used on score pages, the leaderboard and admin.
// skinsCarryover false shows the no-carry skins rules (FL-26). sides: golfers
// play as two sides (FAIR-79), 'switch' when the partners switch.
export function EventRules({ enabledGames = [], presetId = null, title = 'How to play', intro, skinsCarryover = true, entries = null, sides = false }) {
  const keys = [...(sides === 'switch' ? ['switching'] : []), ...(sides ? ['sides'] : []), ...guideKeysForEvent(enabledGames, presetId)];
  if (keys.length === 0) return null;
  return (
    <section className="event-rules">
      <h2>{title}</h2>
      {intro && <p className="event-rules-intro">{intro}</p>}
      <GuideList keys={keys} skinsCarryover={skinsCarryover} entries={entries} />
    </section>
  );
}
