import React from 'react';
import { vsParText } from '../../functions/_hole_stats.js';

// How the course played (FL-33). Averages are gross team strokes against
// par, only for holes at least 3 teams scored. No team names, plain text.
//
// variant "table": full table with hardest and easiest called out (results
// recap, season page). variant "tv": one short line for the clubhouse screen.

export function HardestEasiest({ hardest, easiest, className = '' }) {
  if (!hardest || !easiest) return null;
  return (
    <div className={`hs-chips ${className}`}>
      <span className="hs-chip hs-chip-hard">Hardest: hole {hardest.hole} ({vsParText(hardest.vs_par)})</span>
      <span className="hs-chip hs-chip-easy">Easiest: hole {easiest.hole} ({vsParText(easiest.vs_par)})</span>
    </div>
  );
}

export default function HoleStats({ stats, variant = 'table' }) {
  if (!stats || !Array.isArray(stats.holes) || stats.holes.length === 0) return null;
  const { holes, hardest, easiest } = stats;

  if (variant === 'tv') {
    if (!hardest || !easiest) return null;
    return (
      <div className="tv-holestats" aria-label="How the course is playing">
        <span className="tv-holestats-label">COURSE</span>
        <span>Hardest: hole {hardest.hole} ({vsParText(hardest.vs_par)})</span>
        <span className="tv-holestats-sep">·</span>
        <span>Easiest: hole {easiest.hole} ({vsParText(easiest.vs_par)})</span>
      </div>
    );
  }

  const birdies = holes.reduce((n, h) => n + h.birdies, 0);
  return (
    <div className="hs-wrap">
      <HardestEasiest hardest={hardest} easiest={easiest} />
      <div className="hs-scroll">
        <table className="rr-table hs-table">
          <thead>
            <tr>
              <th>Hole</th><th className="rr-num">Par</th><th className="rr-num">Avg</th>
              <th className="rr-num">Vs par</th><th className="rr-num">Birdie+</th><th className="rr-num">Double+</th>
            </tr>
          </thead>
          <tbody>
            {holes.map((h) => {
              const mark = hardest && h.hole === hardest.hole ? 'hs-row-hard' : easiest && h.hole === easiest.hole ? 'hs-row-easy' : '';
              return (
                <tr key={h.hole} className={mark}>
                  <td>{h.hole}</td>
                  <td className="rr-num">{h.par}</td>
                  <td className="rr-num">{h.avg.toFixed(1)}</td>
                  <td className="rr-num">{vsParText(h.vs_par)}</td>
                  <td className="rr-num">{h.birdies}</td>
                  <td className="rr-num">{h.doubles}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hs-note">
        {birdies} birdie{birdies === 1 ? '' : 's'} or better. Averages use gross scores; holes fewer than 3 teams scored are left out.
      </p>
    </div>
  );
}
