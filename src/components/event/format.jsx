import React from 'react';
import { matchPlayText } from '../../lib/format';

/* Shared helpers for the event admin screen (moved from pages/EventDetail.jsx, FL-11). */
export function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{status}</span>;
}

export function gameLabel(key) {
  const labels = {
    stroke_play: '⛳ Stroke Play',
    match_play: '🥊 Match Play',
    skins: '🏆 Skins',
    net_skins: '🏆 Net Skins',
    stableford: '⭐ Stableford',
    bingo_bango_bongo: '🎲 Bingo Bango Bongo',
    nassau: '💰 Nassau',
    wolf: '🐺 Wolf',
    nine_points: '🎯 9 Points',
    jeff_martin: '🎖️ Jeff Martin',
    match_play_presses: '🥊 Match Play (Presses)',
    skins_presses: '🏆 Skins (Presses)',
  };
  return labels[key] ?? key.replaceAll('_', ' ');
}

export function fmtPar(n) { return n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`; }

export function gameStat(game, row) {
  if (game === 'stroke_play') {
    if (!row.holes_scored) return 'No scores yet';
    if (row.net_to_par == null) return `${row.net_strokes} strokes`;
    return `${fmtPar(row.net_to_par)} thru ${row.holes_scored}`;
  }
  if (game === 'match_play') return matchPlayText(row.points);
  if (game === 'nine_points' || game === 'jeff_martin' || game === 'stableford') return `${row.points} pts`;
  if (game === 'skins' || game === 'net_skins') return `${row.skins_won} skin${row.skins_won !== 1 ? 's' : ''}`;
  if (game === 'bingo_bango_bongo') return `${row.points} pts`;
  return row.net_strokes ?? row.points ?? row.skins_won;
}
