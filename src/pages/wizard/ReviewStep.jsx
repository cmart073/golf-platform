import React from 'react';
import { GAME_GUIDE, guideKeyForGame } from '../../../functions/_game_guide.js';
import { totalPar, formatTeeTime } from '../../../functions/_setup_checks.js';

// Last look before the event is created. Problems link back to the step
// that fixes them. Errors block the Create button; warnings do not.

const STEP_FOR = { basics: 1, games: 2, roster: 3, start: 3 };
const START_LABEL = { standard: 'Everyone off hole 1', tee_times: 'Tee times', shotgun: 'Shotgun start' };

export default function ReviewStep({ data, setData, roster, checks, preset, onJump }) {
  const gameNames = [...new Set(data.enabled_games.map((g) => GAME_GUIDE[guideKeyForGame(g)]?.title || g))];
  const firstTee = roster.find((r) => r.tee_time)?.tee_time;
  const rows = [
    ['Event', `${data.name || '—'}${data.date ? ` · ${data.date}` : ''}`, 1],
    ['Course', `${data.courseName || '—'} · ${data.holes} holes${data.coursePars ? ` · par ${totalPar(data.coursePars, data.holes)}` : ''}`, 1],
    ['Type', preset ? preset.label : 'Custom', 0],
    ['Games', gameNames.join(', ') || '—', 2],
    ['Scores', data.scoring_mode === 'single' ? 'One scorer for the group' : 'Each team on its own phone', 2],
    ['Handicaps', data.use_handicaps ? 'On (net scores shown)' : 'Off', 2],
    ...(data.balls_counted && data.team_size > 1 ? [['Scores that count', data.balls_counted === 1 ? 'Best score on each hole' : `Best ${data.balls_counted} scores on each hole`, 2]] : []),
    [data.team_size === 1 ? 'Players' : 'Teams', roster.length ? `${roster.length}${data.team_size > 1 ? ` teams of up to ${data.team_size}` : ''}` : 'None yet', 3],
    ['Start', `${START_LABEL[data.start_type]}${data.start_type === 'tee_times' && firstTee ? ` from ${formatTeeTime(firstTee)}` : ''}`, 3],
  ];

  return (
    <section className="wiz-section">
      <header className="wiz-section-head">
        <h2>Review</h2>
        <span className="wiz-section-aside">Check everything, then create the event.</span>
      </header>

      <dl className="wiz-review">
        {rows.map(([k, v, step]) => (
          <div key={k} className="wiz-review-row">
            <dt>{k}</dt>
            <dd>{v}</dd>
            <button type="button" className="wiz-link" onClick={() => onJump(step)}>Change</button>
          </div>
        ))}
      </dl>

      {checks.errors.length > 0 && (
        <div className="wiz-issues err" role="alert">
          <strong>Fix these before you create the event</strong>
          <ul>
            {checks.errors.map((e, i) => (
              <li key={i}>{e.message} <button type="button" className="wiz-link" onClick={() => onJump(STEP_FOR[e.step])}>Fix</button></li>
            ))}
          </ul>
        </div>
      )}
      {checks.warnings.length > 0 && (
        <div className="wiz-issues warn">
          <strong>Worth a look</strong>
          <ul>
            {checks.warnings.map((w, i) => (
              <li key={i}>{w.message} <button type="button" className="wiz-link" onClick={() => onJump(STEP_FOR[w.step])}>Go there</button></li>
            ))}
          </ul>
        </div>
      )}
      {checks.errors.length === 0 && checks.warnings.length === 0 && (
        <div className="wiz-issues ok">Everything checks out.</div>
      )}

      <h3 className="wiz-sub">When should scoring open?</h3>
      <div className="wiz-mode-row">
        <button type="button" className={`wiz-mode-card ${!data.go_live ? 'on' : ''}`} onClick={() => setData((d) => ({ ...d, go_live: false }))}>
          <div className="wiz-mode-title">Save as draft</div>
          <div className="wiz-mode-desc">Nobody can enter scores yet. Open scoring from the event page on game day.</div>
        </button>
        <button type="button" className={`wiz-mode-card ${data.go_live ? 'on' : ''}`} onClick={() => setData((d) => ({ ...d, go_live: true }))}>
          <div className="wiz-mode-title">Open scoring now</div>
          <div className="wiz-mode-desc">Score links work the moment the event is created. Good for a round that starts today.</div>
        </button>
      </div>
    </section>
  );
}
