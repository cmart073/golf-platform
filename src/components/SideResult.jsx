// FAIR-79: how the match between the sides stands, above the table on every
// board. Nothing in a round without sides, or before anybody has a score.
import React from 'react';
import { sideLines } from '../lib/gameView.js';

export default function SideResult({ results, game, className = '' }) {
  const lines = sideLines(results, game);
  if (!lines.length) return null;
  return (
    <div className={`side-result ${className}`} data-testid="side-result">
      <b>{lines.filter((l) => l.main).map((l) => (l.key.startsWith('turn') ? `${l.label}: ${l.line}` : l.line))}</b>
      {lines.filter((l) => !l.main).map((l) => <span key={l.key}>{l.label}: {l.line}</span>)}
    </div>
  );
}
