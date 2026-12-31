import { publicOrigin } from '../../area.js';
import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../../api';
import { formatTeeTime } from '../../../functions/_setup_checks.js';

/* ── Team Scorecard Editor ── */
export default function TeamScorecard({ team, holes, eventId, onUpdate, onFail, showToast, jmEnabled = false, skinsDetail = [] }) {
  // FL-61: plan limits go to the Teams card's note; other errors stay a toast.
  const fail = (e) => { if (onFail) onFail(e); else showToast('Error: ' + e.message); };
  const [expanded, setExpanded] = useState(false);
  const [editHole, setEditHole] = useState(null);
  const [editVal, setEditVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal] = useState(team.team_name);
  const [editingPlayers, setEditingPlayers] = useState(false);
  const [playersVal, setPlayersVal] = useState((team.players || []).join(', '));

  const holesEntered = Object.keys(team.scores || {}).length;
  const totalHoles = holes.length;
  const totalStrokes = Object.values(team.scores || {}).reduce((sum, s) => sum + (s.strokes || s), 0);
  const totalPar = holes.reduce((sum, h) => sum + h.par, 0);
  const parDone = Object.keys(team.scores || {}).reduce((sum, h) => {
    const hole = holes.find(x => x.hole_number === parseInt(h));
    return sum + (hole ? hole.par : 0);
  }, 0);
  const toPar = totalStrokes - parDone;

  // Jeff Martin: per-hole Stableford points with your-hole bonus
  const yourHoles = team.your_holes || {};
  const stablefordPoints = (diff) => {
    if (diff >= 2) return 0;
    if (diff === 1) return 1;
    if (diff === 0) return 2;
    if (diff === -1) return 3;
    if (diff === -2) return 4;
    if (diff === -3) return 5;
    return 6;
  };
  const jmPointsByHole = {};
  let jmTotal = 0;
  if (jmEnabled) {
    holes.forEach(h => {
      const sc = team.scores?.[h.hole_number];
      const strokes = sc ? (sc.strokes || sc) : null;
      if (strokes == null) return;
      const hasYH = yourHoles[h.hole_number] != null;
      const adj = hasYH ? strokes - 1 : strokes;
      const pts = stablefordPoints(adj - h.par);
      jmPointsByHole[h.hole_number] = { pts, hasYH };
      jmTotal += pts;
    });
  }

  const formatToPar = (v) => v === 0 ? 'E' : v > 0 ? `+${v}` : `${v}`;

  // Build skins lookup: hole_number → detail row (only holes this team won)
  const skinsWonByHole = {};
  skinsDetail.forEach(h => {
    if (h.winner_team_id === team.id) skinsWonByHole[h.hole_number] = h;
  });

  const handleSave = async (holeNum) => {
    const val = parseInt(editVal);
    if (isNaN(val) || val < 1 || val > 20) { showToast('Enter 1–20'); return; }
    setSaving(true);
    try {
      await api.overrideScore(eventId, team.id, { hole_number: holeNum, strokes: val });
      showToast(`Hole ${holeNum} → ${val} (organizer's fix)`);
      setEditHole(null);
      setEditVal('');
      onUpdate();
    } catch (e) { fail(e); }
    finally { setSaving(false); }
  };

  const handleSaveName = async () => {
    const trimmed = nameVal.trim();
    if (!trimmed || trimmed === team.team_name) { setEditingName(false); return; }
    try {
      await api.updateTeam(eventId, team.id, { team_name: trimmed });
      showToast('Team name updated');
      setEditingName(false);
      onUpdate();
    } catch (e) { fail(e); }
  };

  const handleSavePlayers = async () => {
    const players = playersVal.split(',').map(p => p.trim()).filter(Boolean);
    try {
      await api.updateTeam(eventId, team.id, { players });
      showToast('Players updated');
      setEditingPlayers(false);
      onUpdate();
    } catch (e) { fail(e); }
  };

  const handleUnlock = async () => {
    setUnlocking(true);
    try {
      await api.unlockTeam(eventId, team.id);
      showToast(`${team.team_name} unlocked`);
      onUpdate();
    } catch (e) { fail(e); }
    finally { setUnlocking(false); }
  };

  const handleRegenToken = async () => {
    if (!confirm(`Regenerate the scorecard link for ${team.team_name}? The current link will stop working immediately.`)) return;
    try {
      await api.regenTeamToken(eventId, team.id);
      showToast(`${team.team_name} token regenerated`);
      onUpdate();
    } catch (e) { fail(e); }
  };

  const origin = publicOrigin();
  const scoreUrl = `${origin}/score/${team.access_token}`;

  return (
    <div className={`god-team-card ${team.locked_at ? 'god-team-locked' : ''}`}>
      {/* Team header row */}
      <div className="god-team-header" onClick={() => setExpanded(!expanded)}>
        <div className="god-team-left">
          {editingName ? (
            <input
              autoFocus
              value={nameVal}
              onChange={e => setNameVal(e.target.value)}
              onBlur={handleSaveName}
              onKeyDown={e => { if (e.key === 'Enter') handleSaveName(); if (e.key === 'Escape') { setNameVal(team.team_name); setEditingName(false); } }}
              onClick={e => e.stopPropagation()}
              style={{ fontSize: '1rem', fontWeight: 700, border: '1px solid var(--green-400)', borderRadius: 6, padding: '0.15rem 0.4rem', width: 180 }}
            />
          ) : (
            <span
              className="god-team-name"
              title="Click to edit team name"
              onClick={e => { e.stopPropagation(); setEditingName(true); }}
              style={{ cursor: 'pointer', borderBottom: '1px dashed var(--slate-300)' }}
            >{team.team_name}</span>
          )}
          {team.starting_hole != null && (
            <span style={{
              fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.03em',
              background: 'var(--green-100, #dcfce7)', color: 'var(--green-800, #166534)',
              border: '1px solid var(--green-300, #86efac)',
              borderRadius: 5, padding: '0.15rem 0.45rem',
            }}>⛳ Hole {team.starting_hole}</span>
          )}
          {team.starting_hole == null && (
            <span style={{
              fontSize: '0.72rem', fontWeight: 600,
              color: 'var(--slate-400)', fontStyle: 'italic',
            }}>no start hole</span>
          )}
          {team.flight && <span style={{ fontSize: '0.72rem', fontWeight: 700, background: 'var(--blue-100)', color: '#1e40af', borderRadius: 5, padding: '0.15rem 0.45rem' }}>Flight {team.flight}</span>}
          {team.tee_time && <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--slate-600)' }}>🕗 {formatTeeTime(team.tee_time)}</span>}
          {team.locked_at && <span className="god-lock-badge">🔒 SUBMITTED</span>}
          {!team.locked_at && holesEntered === totalHoles && <span className="god-ready-badge">✓ ALL IN</span>}
        </div>
        <div className="god-team-right">
          <span className="god-stat">{holesEntered}/{totalHoles} holes</span>
          {jmEnabled && holesEntered > 0 && (
            <span className="god-jm-badge" title="Jeff Martin — Stableford points">🎖️ {jmTotal}</span>
          )}
          {holesEntered > 0 && (
            <span className={`god-topar ${toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even'}`}>
              {formatToPar(toPar)}
            </span>
          )}
          <span className="god-expand">{expanded ? '▲' : '▼'}</span>
        </div>
      </div>

      {/* Expanded: full scorecard + controls */}
      {expanded && (
        <div className="god-team-body">
          {/* Admin actions */}
          <div className="god-actions">
            {team.locked_at && (
              <button className="btn btn-sm btn-danger" onClick={handleUnlock} disabled={unlocking}>
                {unlocking ? 'Unlocking...' : '🔓 Unlock Team'}
              </button>
            )}
            <a href={scoreUrl} target="_blank" rel="noopener" className="btn btn-sm btn-secondary">
              📱 Open Score Page
            </a>
            <button className="btn btn-sm btn-secondary" onClick={handleRegenToken} title="Issue a new scorecard link; the old one stops working">
              ↻ New link
            </button>
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <QRCodeSVG value={scoreUrl} size={36} level="M" />
              <code style={{ fontSize: '0.65rem', color: 'var(--slate-400)' }}>{team.access_token.slice(0, 8)}</code>
            </div>
          </div>

          {/* Players — inline editable */}
          <div className="god-players" style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
            {editingPlayers ? (
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flex: 1 }}>
                <input
                  autoFocus
                  value={playersVal}
                  onChange={e => setPlayersVal(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSavePlayers(); if (e.key === 'Escape') { setPlayersVal((team.players||[]).join(', ')); setEditingPlayers(false); } }}
                  placeholder="Player 1, Player 2, Player 3, Player 4"
                  style={{ flex: 1, fontSize: '0.85rem', border: '1px solid var(--green-400)', borderRadius: 6, padding: '0.25rem 0.5rem' }}
                />
                <button className="btn btn-sm btn-primary" onClick={handleSavePlayers}>Save</button>
                <button className="btn btn-sm btn-secondary" onClick={() => { setPlayersVal((team.players||[]).join(', ')); setEditingPlayers(false); }}>Cancel</button>
              </div>
            ) : (
              <>
                <span style={{ flex: 1, color: team.players && team.players.length > 0 ? 'var(--slate-600)' : 'var(--slate-400)', fontStyle: team.players && team.players.length > 0 ? 'normal' : 'italic' }}>
                  {team.players && team.players.length > 0 ? team.players.join(' · ') : 'No players listed'}
                </span>
                <button
                  onClick={() => setEditingPlayers(true)}
                  style={{ background: 'none', border: '1px solid var(--slate-300)', borderRadius: 5, padding: '0.1rem 0.45rem', fontSize: '0.75rem', cursor: 'pointer', color: 'var(--slate-500)', whiteSpace: 'nowrap' }}
                >✏️ Edit players</button>
              </>
            )}
          </div>

          {/* Hole-by-hole scorecard */}
          <div className="god-scorecard">
            <table>
              <thead>
                <tr>
                  <th>Hole</th>
                  {holes.map(h => <th key={h.hole_number} className="god-hole-th">{h.hole_number}</th>)}
                  <th className="god-total-th">TOT</th>
                </tr>
              </thead>
              <tbody>
                <tr className="god-par-row">
                  <td>Par</td>
                  {holes.map(h => <td key={h.hole_number}>{h.par}</td>)}
                  <td className="god-total-td">{totalPar}</td>
                </tr>
                <tr className="god-score-row">
                  <td>Score</td>
                  {holes.map(h => {
                    const sc = team.scores?.[h.hole_number];
                    const strokes = sc ? (sc.strokes || sc) : null;
                    const isEditing = editHole === h.hole_number;
                    const diff = strokes ? strokes - h.par : null;

                    return (
                      <td key={h.hole_number}
                        className={`god-score-cell ${diff !== null ? (diff < 0 ? 'birdie' : diff > 0 ? 'bogey' : 'par-score') : 'empty'}`}
                      >
                        {isEditing ? (
                          <div className="god-edit-cell">
                            <input
                              type="number" min="1" max="20"
                              value={editVal}
                              onChange={e => setEditVal(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') handleSave(h.hole_number);
                                if (e.key === 'Escape') { setEditHole(null); setEditVal(''); }
                              }}
                              autoFocus
                              className="god-edit-input"
                            />
                            <div className="god-edit-actions">
                              <button onClick={() => handleSave(h.hole_number)} disabled={saving} className="god-save-btn">✓</button>
                              <button onClick={() => { setEditHole(null); setEditVal(''); }} className="god-cancel-btn">✕</button>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="god-score-val"
                            onClick={() => { setEditHole(h.hole_number); setEditVal(strokes ? String(strokes) : ''); }}
                            title="Click to edit (organizer's fix)"
                          >
                            {strokes || '–'}
                            {sc?.updated_by === 'admin' && <span className="god-admin-dot" title="Organizer's fix">●</span>}
                            {skinsWonByHole[h.hole_number] && (
                              <span title={`Skin won${skinsWonByHole[h.hole_number].carry_pot > 1 ? ` (×${skinsWonByHole[h.hole_number].carry_pot} carryover)` : ''}`}
                                style={{ marginLeft: 2, fontSize: '0.65rem' }}>
                                🏆{skinsWonByHole[h.hole_number].carry_pot > 1 ? `×${skinsWonByHole[h.hole_number].carry_pot}` : ''}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="god-total-td god-total-score">{totalStrokes || '–'}</td>
                </tr>
                <tr className="god-diff-row">
                  <td>+/−</td>
                  {holes.map(h => {
                    const sc = team.scores?.[h.hole_number];
                    const strokes = sc ? (sc.strokes || sc) : null;
                    const diff = strokes ? strokes - h.par : null;
                    return (
                      <td key={h.hole_number} className={diff !== null ? (diff < 0 ? 'under' : diff > 0 ? 'over' : 'even') : ''}>
                        {diff !== null ? (diff === 0 ? 'E' : diff > 0 ? `+${diff}` : diff) : ''}
                      </td>
                    );
                  })}
                  <td className={`god-total-td ${toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even'}`}>
                    {holesEntered > 0 ? formatToPar(toPar) : ''}
                  </td>
                </tr>
                {jmEnabled && (
                  <tr className="god-jm-row">
                    <td title="Stableford points (Your-Hole bonus included)">JM Pts</td>
                    {holes.map(h => {
                      const cell = jmPointsByHole[h.hole_number];
                      if (!cell) return <td key={h.hole_number}></td>;
                      return (
                        <td key={h.hole_number}>
                          {cell.pts}
                          {cell.hasYH && <span className="god-yh-dot" title="Your hole bonus applied">●</span>}
                        </td>
                      );
                    })}
                    <td className="god-total-td god-jm-total">{holesEntered > 0 ? jmTotal : ''}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
