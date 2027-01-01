// FAIR-79: how the match between the sides stands, above the table on every
// board. Nothing in a round without sides, or before anybody has a score.
import React from 'react';
import { sideLines } from '../lib/gameView.js';

export default function SideResult({ results, game, className = '' }) {
  const lines = sideLines(results, game);
  if (!lines.length) return null;
  // The overall match of a Nassau says who won, so it's first.
  const main = lines.find((l) => l.key === 'overall') || lines[0];
  return (
    <div className={`side-result ${className}`} data-testid="side-result">
      <b>{main.line}</b>
      {lines.filter((l) => l !== main).map((l) => <span key={l.key}>{l.label}: {l.line}</span>)}
    </div>
  );
}
