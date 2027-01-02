import { OWNER_AREA } from '../../area.js';
import React, { useMemo, useState } from 'react';
import { teamCapFor } from '../../../functions/_plan_limits.js';
import { parseRoster, assignShotgun, assignTeeTimes, formatTeeTime, scrambleHandicap, SCRAMBLE_ALLOWANCE } from '../../../functions/_setup_checks.js';

// Players and start step. Paste or upload the field, pick how the round
// starts, and see exactly what will be created. An empty field is allowed:
// the organizer can add teams later from the event page.

// Team handicap helper for scrambles and other team formats: type each
// player's handicap and get the team handicap to put in the list.
function TeamHandicapHelper({ teamSize }) {
  const [vals, setVals] = useState(['', '', '', '']);
  const pct = SCRAMBLE_ALLOWANCE[teamSize];
  if (!pct) return null;
  const used = vals.slice(0, teamSize);
  const ready = used.every((v) => v !== '' && Number.isFinite(Number(v)));
  const result = ready ? scrambleHandicap(used) : null;
  return (
    <details className="wiz-helper">
      <summary>Team handicap helper</summary>
      <div className="wiz-hint">
        Type each player's handicap. The team handicap uses {pct.map((p) => `${Math.round(p * 100)}%`).join(' + ')} of the handicaps, lowest first.
      </div>
      <div className="wiz-row">
        {used.map((v, i) => (
          <label className="wiz-field" key={i} style={{ maxWidth: 90 }}>
            <span>Player {i + 1}</span>
            <input type="number" inputMode="decimal" value={v} min={-10} max={54}
              onChange={(e) => setVals((old) => old.map((x, j) => (j === i ? e.target.value : x)))} />
          </label>
        ))}
        <div className="wiz-field" style={{ maxWidth: 140 }}>
          <span>Team handicap</span>
          <strong style={{ fontSize: '1.4rem' }}>{result ?? '—'}</strong>
        </div>
      </div>
    </details>
  );
}

// Work out each row's starting hole and tee time from the start type.
// Values typed in the paste win over the automatic ones.
export function buildRoster(data) {
  return placeStarts(parseRoster(data.teamsRaw, { teamSize: data.team_size, useHandicaps: data.use_handicaps }).rows, data);
}
export function placeStarts(rows, data) {
  const holes = Number(data.holes) === 9 ? 9 : 18;
  if (data.start_type === 'shotgun') {
    const slots = assignShotgun(rows.length, holes, data.coursePars || {});
    return rows.map((r, i) => ({ ...r, starting_hole: r.starting_hole ?? slots[i]?.hole ?? 1, group: r.starting_hole ? '' : slots[i]?.group || '' }));
  }
  if (data.start_type === 'tee_times') {
    const times = assignTeeTimes(rows.length, data.first_tee_time, data.tee_interval);
    return rows.map((r, i) => ({ ...r, starting_hole: r.starting_hole ?? 1, tee_time: r.tee_time ?? times[i] ?? null }));
  }
  return rows.map((r) => ({ ...r, starting_hole: r.starting_hole ?? 1 }));
}

const START_TYPES = [
  { id: 'standard', title: 'Everyone off hole 1', desc: 'Friends or small groups that tee off together.' },
  { id: 'tee_times', title: 'Tee times', desc: 'Groups go off hole 1 one after another.' },
  { id: 'shotgun', title: 'Shotgun start', desc: 'All groups start at the same time on different holes.' },
];

export default function RosterStep({ data, setData, plan, players = 0 }) {
  const [dragOver, setDragOver] = useState(false);
  const individual = data.team_size === 1;
  const roster = useMemo(() => buildRoster(data), [data.teamsRaw, data.team_size, data.use_handicaps, data.start_type, data.first_tee_time, data.tee_interval, data.holes, data.coursePars]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFlights = roster.some((r) => r.flight);
  const word = individual ? 'player' : 'team';

  const handleFile = async (file) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { alert('That file is over 2 MB. Trim it and try again.'); return; }
    const text = await file.text();
    setData((d) => ({ ...d, teamsRaw: text }));
  };

  const example = individual
    ? `Name, Handicap, Flight\nAna Ruiz, 12, A\nBen Cole, 18, B\nCara Diaz, 7, A`
    : `Team, Player 1, Player 2, Player 3, Player 4${data.use_handicaps ? ', Handicap' : ''}\nThe Hookers, Ana, Beth, Carol, Dee${data.use_handicaps ? ', 6' : ''}\nGimme Three, Ed, Fred, Greg${data.use_handicaps ? ', 9' : ''}`;

  return (
    <section className="wiz-section">
      <header className="wiz-section-head">
        <h2>{individual ? 'Players' : 'Teams'} and start</h2>
        <span className="wiz-section-aside">
          {roster.length === 0 ? 'Optional now. You can add them later.' : `${roster.length} ${word}${roster.length !== 1 ? 's' : ''}`}
        </span>
      </header>

      {plan?.players != null && (
        <div className={`plan-meter${players > plan.players ? ' over' : ''}`}>
          <div className="plan-meter-label">
            <span>{plan.name} plan</span>
            <strong>{players} of {plan.players} players</strong>
          </div>
          <div className="plan-meter-bar"><span style={{ width: `${Math.min(100, (players / plan.players) * 100)}%` }} /></div>
        </div>
      )}

      <div className="wiz-row">
        <label className="wiz-field">
          <span>Players per team</span>
          <select value={data.team_size} onChange={(e) => setData((d) => ({ ...d, team_size: Number(e.target.value) }))}>
            <option value={1}>1 (each player on their own)</option>
            <option value={2}>2</option>
            {[3, 4].map((n) => {
              // FL-57: group plans keep teams to 2 (Jeff Martin 4 on paid groups).
              const cap = OWNER_AREA ? null : teamCapFor(plan, { format_preset: data.preset, games: data.enabled_games });
              const off = cap != null && n > cap && n !== Number(data.team_size);
              return <option key={n} value={n} disabled={off}>{n}{off ? ' (Outing plan)' : ''}</option>;
            })}
          </select>
        </label>
      </div>

      <div
        className={`wiz-drop ${dragOver ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer?.files?.[0]); }}
      >
        <textarea
          value={data.teamsRaw}
          onChange={(e) => setData((d) => ({ ...d, teamsRaw: e.target.value }))}
          placeholder={`Paste from Sheets or Excel, type one ${word} per line, or drop a .csv\n\n${example}`}
          rows={7}
          aria-label={`${individual ? 'Players' : 'Teams'} list`}
        />
        <div className="wiz-drop-actions">
          <label className="wiz-link">
            ⬆ Upload CSV
            <input type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => handleFile(e.target.files?.[0])} />
          </label>
          {data.teamsRaw && (
            <button type="button" className="wiz-link" onClick={() => setData((d) => ({ ...d, teamsRaw: '' }))}>Clear</button>
          )}
        </div>
      </div>
      <div className="wiz-hint">
        Optional columns: Handicap, Flight, Hole (starting hole) and Tee time. A header row helps, like the example.
      </div>
      {data.use_handicaps && Number(data.team_size) > 1 && <TeamHandicapHelper teamSize={Number(data.team_size)} />}

      <h3 className="wiz-sub">How does the round start?</h3>
      <div className="wiz-start-row">
        {START_TYPES.map((s) => {
          // FL-57: shotgun starts come with the outing plans.
          const locked = s.id === 'shotgun' && !OWNER_AREA && !!plan?.group && !plan.trip && data.start_type !== 'shotgun';
          return (
          <button
            key={s.id}
            type="button"
            className={`wiz-mode-card ${data.start_type === s.id ? 'on' : ''} ${locked ? 'locked' : ''}`}
            disabled={locked}
            onClick={() => setData((d) => ({ ...d, start_type: s.id }))}
          >
            <div className="wiz-mode-title">{s.title}{locked && <span className="plan-chip">Outing plan</span>}</div>
            <div className="wiz-mode-desc">{s.desc}</div>
          </button>
          );
        })}
      </div>
      {data.start_type === 'tee_times' && (
        <div className="wiz-row">
          <label className="wiz-field">
            <span>First tee time</span>
            <input type="time" value={data.first_tee_time} onChange={(e) => setData((d) => ({ ...d, first_tee_time: e.target.value }))} />
          </label>
          <label className="wiz-field">
            <span>Minutes between groups</span>
            <select value={data.tee_interval} onChange={(e) => setData((d) => ({ ...d, tee_interval: Number(e.target.value) }))}>
              {[7, 8, 9, 10, 12, 15].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        </div>
      )}
      {data.start_type === 'shotgun' && roster.length > 0 && (
        <div className="wiz-hint">Starting holes are spread across the course. Extra groups go on the longest holes as B groups. Holes typed in your list are kept.</div>
      )}

      {roster.length > 0 && (
        <div className="wiz-preview">
          <table className="wiz-preview-table">
            <thead>
              <tr>
                <th>{individual ? 'Player' : 'Team'}</th>
                {!individual && <th>Players</th>}
                {data.use_handicaps && <th>Hcp</th>}
                {hasFlights && <th>Flight</th>}
                <th>Start</th>
              </tr>
            </thead>
            <tbody>
              {roster.slice(0, 40).map((r, i) => (
                <tr key={i}>
                  <td>{r.team_name}</td>
                  {!individual && <td className="muted">{r.players.join(', ') || '—'}</td>}
                  {data.use_handicaps && <td>{r.handicap_strokes || 0}</td>}
                  {hasFlights && <td>{r.flight || '—'}</td>}
                  <td className="muted">
                    Hole {r.starting_hole}{r.group === 'B' || r.group === 'C' ? r.group : ''}
                    {r.tee_time ? ` · ${formatTeeTime(r.tee_time)}` : ''}
                  </td>
                </tr>
              ))}
              {roster.length > 40 && <tr><td colSpan={5} className="muted">… and {roster.length - 40} more</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
