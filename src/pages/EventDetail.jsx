import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import { EventRules } from '../components/GameGuide';
import RoundsCard from '../components/RoundsCard';
import ShareResults from '../components/ShareResults';
import RematchCard from '../components/RematchCard';
import EmbedCard from '../components/EmbedCard';
import RosterLinks from '../components/RosterLinks';
import AnnouncementSection from '../components/AnnouncementSection';
import { validateSetup, formatTeeTime } from '../../functions/_setup_checks.js';
import '../styles/wizard-v3.css';

function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{status}</span>;
}

function gameLabel(key) {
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

function fmtPar(n) { return n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`; }

function gameStat(game, row) {
  if (game === 'stroke_play') {
    if (!row.holes_scored) return 'No scores yet';
    if (row.net_to_par == null) return `${row.net_strokes} strokes`;
    return `${fmtPar(row.net_to_par)} thru ${row.holes_scored}`;
  }
  if (game === 'match_play' || game === 'nine_points' || game === 'jeff_martin' || game === 'stableford') return `${row.points} pts`;
  if (game === 'skins' || game === 'net_skins') return `${row.skins_won} skin${row.skins_won !== 1 ? 's' : ''}`;
  if (game === 'bingo_bango_bongo') return `${row.points} pts`;
  return row.net_strokes ?? row.points ?? row.skins_won;
}

/* ── Handicap editor — controlled per-team ── */
function HandicapEditor({ teamId, initialValue, eventId, onSaved, showToast }) {
  const [val, setVal] = useState(String(initialValue ?? 0));

  const save = async () => {
    const n = parseInt(val);
    if (isNaN(n)) return;
    try {
      await api.updateHandicap(eventId, teamId, n);
      showToast('Handicap updated');
      onSaved();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  return (
    <input
      type="number"
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={save}
      style={{ width: 70 }}
    />
  );
}

/* ── Starting Hole inline editor ── */
function StartingHoleEditor({ teamId, initialValue, eventId, onSaved, showToast }) {
  const [val, setVal] = useState(initialValue != null ? String(initialValue) : '');

  const save = async () => {
    const n = val === '' ? null : parseInt(val);
    if (n !== null && (isNaN(n) || n < 1 || n > 18)) { showToast('Starting hole must be 1–18'); return; }
    try {
      await api.updateStartingHole(eventId, teamId, n);
      showToast(n == null ? 'Starting hole cleared' : `Starting hole set to ${n}`);
      onSaved();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  return (
    <input
      type="number"
      min="1"
      max="18"
      placeholder="—"
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={save}
      style={{ width: 70 }}
      title="Starting hole (1–18 for shotgun starts)"
    />
  );
}

/* ── Sponsor management ── */
function SponsorSection({ eventId, sponsors: initialSponsors, onUpdate, locked = false, planName = '', holeCount = 18 }) {
  const [sponsors, setSponsors] = useState(initialSponsors || []);
  const [logoUrl, setLogoUrl] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [name, setName] = useState('');
  const [hole, setHole] = useState('');
  const takenHoles = new Set(sponsors.filter(sp => Number.isInteger(sp.hole_number)).map(sp => sp.hole_number));
  const [adding, setAdding] = useState(false);

  useEffect(() => { setSponsors(initialSponsors || []); }, [initialSponsors]);

  const handleAdd = async () => {
    if (!logoUrl.trim()) return;
    setAdding(true);
    try {
      await api.addSponsor(eventId, {
        logo_url: logoUrl, display_order: sponsors.length, link_url: linkUrl || undefined,
        name: name.trim() || undefined, hole_number: hole ? Number(hole) : null,
      });
      setLogoUrl(''); setLinkUrl(''); setName(''); setHole('');
      onUpdate();
    } catch (e) { alert(e.message); }
    finally { setAdding(false); }
  };

  const handleDelete = async (sponsorId) => {
    try { await api.deleteSponsor(eventId, sponsorId); onUpdate(); }
    catch (e) { alert(e.message); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🎯 Sponsors</h2>
      {sponsors.length === 0 ? (
        <div className="empty-state" style={{ marginBottom: '1rem' }}>No sponsors yet.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
          {sponsors.map(sp => (
            <div key={sp.id} className="sponsor-card">
              <img src={sp.logo_url} alt="Sponsor" onError={(e) => { e.target.style.display = 'none'; }} />
              {(sp.hole_number || sp.name) && (
                <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)', marginTop: '0.3rem' }}>
                  {[sp.hole_number ? `Hole ${sp.hole_number}` : null, sp.name].filter(Boolean).join(' · ')}
                </div>
              )}
              <button className="sponsor-delete" onClick={() => handleDelete(sp.id)} title="Remove">✕</button>
            </div>
          ))}
        </div>
      )}
      {locked ? (
        <div className="plan-lock">Sponsor logos come with the Full access plan. You're on {planName}. Ask Fairways Live to move you up.</div>
      ) : (
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '2 1 200px' }}>
          <label className="input-label">Logo Image URL *</label>
          <input value={logoUrl} onChange={e => setLogoUrl(e.target.value)} placeholder="https://example.com/logo.png" className="input" />
        </div>
        <div style={{ flex: '1 1 150px' }}>
          <label className="input-label">Link URL</label>
          <input value={linkUrl} onChange={e => setLinkUrl(e.target.value)} placeholder="https://sponsor.com" className="input" />
        </div>
        <div style={{ flex: '1 1 140px' }}>
          <label className="input-label">Sponsor name</label>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="Acme Hardware" className="input" />
        </div>
        <div style={{ flex: '0 1 130px' }}>
          <label className="input-label">Hole</label>
          <select value={hole} onChange={e => setHole(e.target.value)} className="input">
            <option value="">Whole event</option>
            {Array.from({ length: holeCount }, (_, i) => i + 1).map(n => (
              <option key={n} value={n} disabled={takenHoles.has(n)}>Hole {n}{takenHoles.has(n) ? ' (taken)' : ''}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" onClick={handleAdd} disabled={adding || !logoUrl.trim()}>
          {adding ? 'Adding...' : '+ Add'}
        </button>
      </div>
      )}
    </div>
  );
}

/* ── Team Scorecard Editor ── */
function TeamScorecard({ team, holes, eventId, onUpdate, showToast, jmEnabled = false, skinsDetail = [] }) {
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
      showToast(`Hole ${holeNum} → ${val} (admin override)`);
      setEditHole(null);
      setEditVal('');
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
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
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleSavePlayers = async () => {
    const players = playersVal.split(',').map(p => p.trim()).filter(Boolean);
    try {
      await api.updateTeam(eventId, team.id, { players });
      showToast('Players updated');
      setEditingPlayers(false);
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleUnlock = async () => {
    setUnlocking(true);
    try {
      await api.unlockTeam(eventId, team.id);
      showToast(`${team.team_name} unlocked`);
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
    finally { setUnlocking(false); }
  };

  const handleRegenToken = async () => {
    if (!confirm(`Regenerate the scorecard link for ${team.team_name}? The current link will stop working immediately.`)) return;
    try {
      await api.regenTeamToken(eventId, team.id);
      showToast(`${team.team_name} token regenerated`);
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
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
                            title="Click to edit (admin override)"
                          >
                            {strokes || '–'}
                            {sc?.updated_by === 'admin' && <span className="god-admin-dot" title="Admin override">●</span>}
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

/* ── Jeff Martin admin panel ── */
function JeffMartinAdminPanel({ eventId, holes, showToast }) {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.getJeffMartin(eventId);
      setState(d);
    } catch (e) { showToast('Error loading Jeff Martin: ' + e.message); }
    finally { setLoading(false); }
  }, [eventId, showToast]);

  useEffect(() => { load(); }, [load]);

  const setYourHole = async (teamId, holeNum, playerIndex) => {
    setBusy(true);
    try {
      await api.setAdminYourHole(eventId, { team_id: teamId, hole_number: holeNum, player_index: playerIndex });
      await load();
    } catch (e) { showToast('Error: ' + e.message); }
    finally { setBusy(false); }
  };

  const setMulligan = async (teamId, playerIndex, used_count, holes_used) => {
    setBusy(true);
    try {
      await api.setAdminMulligan(eventId, { team_id: teamId, player_index: playerIndex, used_count, holes_used });
      await load();
    } catch (e) { showToast('Error: ' + e.message); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="card god-card" style={{ marginBottom: '1.5rem' }}>Loading Jeff Martin state…</div>;
  if (!state) return null;

  const { teams, your_holes, mulligans } = state;
  const holeCount = (holes && holes.length) || state.event.holes || 18;

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🎖️ Jeff Martin — Admin Override</h2>
      <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginTop: '-0.25rem', marginBottom: '1rem' }}>
        Set "your hole" ownership and adjust mulligan counts for any team. Changes bypass team/event locks.
      </p>
      {teams.length === 0 && <div className="empty-state">No teams yet.</div>}
      {teams.map(t => {
        const teamYourHoles = your_holes[t.id] || {};
        const teamMulligans = mulligans[t.id] || {};
        return (
          <div key={t.id} className="jm-admin-team">
            <div className="jm-admin-team-header">
              <strong>{t.team_name}</strong>
              <span className="jm-hint">{t.players.length} player{t.players.length === 1 ? '' : 's'}</span>
            </div>

            {t.players.length === 0 ? (
              <div className="empty-state" style={{ fontSize: '0.85rem' }}>
                No players on this team — add players to enable Jeff Martin tracking.
              </div>
            ) : (
              <>
                {/* Mulligan counts per player */}
                <div className="jm-admin-section">
                  <div className="jm-admin-section-label">Mulligans (2 per player per 6 holes)</div>
                  <div className="jm-admin-mulligans">
                    {t.players.map((p, i) => {
                      const m = teamMulligans[i] || { used_count: 0, holes_used: [] };
                      return (
                        <div key={i} className="jm-admin-mul-row">
                          <span className="jm-admin-mul-name">{p || `Player ${i + 1}`}</span>
                          <input
                            type="number" min="0" max="6"
                            value={m.used_count}
                            onChange={(e) => {
                              const n = Math.max(0, Math.min(6, parseInt(e.target.value) || 0));
                              setMulligan(t.id, i, n, m.holes_used);
                            }}
                            disabled={busy}
                            style={{ width: 60 }}
                            title="Mulligans used"
                          />
                          <span className="jm-hint">
                            {m.holes_used.length > 0 ? `holes ${m.holes_used.join(', ')}` : 'none logged'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Your-hole grid: one column per hole */}
                <div className="jm-admin-section">
                  <div className="jm-admin-section-label">"Your hole" picks by hole</div>
                  <div className="jm-admin-yh-grid">
                    {Array.from({ length: holeCount }, (_, i) => i + 1).map(h => {
                      const picked = teamYourHoles[h];
                      return (
                        <div key={h} className="jm-admin-yh-cell">
                          <div className="jm-admin-yh-hole">H{h}</div>
                          <select
                            value={picked ?? ''}
                            onChange={(e) => {
                              const v = e.target.value === '' ? null : parseInt(e.target.value);
                              setYourHole(t.id, h, v);
                            }}
                            disabled={busy}
                            className="jm-admin-yh-select"
                          >
                            <option value="">—</option>
                            {t.players.map((p, i) => (
                              <option key={i} value={i}>{p || `P${i + 1}`}</option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── Main Page ── */
export default function EventDetail() {
  const { eventId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [teamName, setTeamName] = useState('');
  const [players, setPlayers] = useState('');
  const [addingTeam, setAddingTeam] = useState(false);
  const [teamHandicap, setTeamHandicap] = useState(0);

  const [bulkText, setBulkText] = useState('');
  const [importing, setImporting] = useState(false);
  const [showBulk, setShowBulk] = useState(false);

  const [toast, setToast] = useState('');
  const [gameResults, setGameResults] = useState({});
  const [eventType, setEventType] = useState('tournament');
  const [scoringMode, setScoringMode] = useState('distributed');
  const [scoringModeMeta, setScoringModeMeta] = useState({ inferred: 'distributed', canUseDistributed: true });
  const [enabledGames, setEnabledGames] = useState(['stroke_play']);
  const [jmShowMulligans, setJmShowMulligans] = useState(true);
  const [showSideGamesOnLb, setShowSideGamesOnLb] = useState(true);
  const [gamePointTeam, setGamePointTeam] = useState('');
  const [gamePointHole, setGamePointHole] = useState(1);
  const [gamePointType, setGamePointType] = useState('bingo');
  const [gamePointValue, setGamePointValue] = useState(1);

  const toggleGame = (key, checked) => {
    setEnabledGames((prev) => {
      const current = new Set(prev);
      if (checked) current.add(key);
      else current.delete(key);

      if (key === 'stroke_play' && checked) { current.delete('match_play'); current.delete('stableford'); }
      if (key === 'match_play' && checked) { current.delete('stroke_play'); current.delete('stableford'); }
      if (key === 'jeff_martin' && checked) current.delete('stableford');
      if (key === 'stableford' && checked) { current.delete('stroke_play'); current.delete('match_play'); current.delete('jeff_martin'); }

      if (key === 'bingo_bango_bongo') {
        if (checked) {
          current.add('bingo');
          current.add('bango');
          current.add('bongo');
        } else {
          current.delete('bingo');
          current.delete('bango');
          current.delete('bongo');
        }
      }
      return Array.from(current);
    });
  };

  const hasBBB = ['bingo', 'bango', 'bongo'].every((g) => enabledGames.includes(g));

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const load = useCallback(async () => {
    try {
      const [d, g] = await Promise.all([api.getEvent(eventId), api.getGameResults(eventId)]);
      setData(d);
      setGameResults(g.results || {});
      setEventType(d.event.event_type || 'tournament');
      // 1 (or null/undefined for legacy events pre-migration) → visible; 0 → hidden
      setJmShowMulligans(d.event.jm_show_mulligans === 0 ? false : true);
      setShowSideGamesOnLb(d.event.leaderboard_show_side_games === 0 ? false : true);
      setScoringMode(
        d.event.scoring_mode
          || (d.event.event_type === 'weekly_match' ? 'single' : 'distributed'),
      );
      try {
        const parsed = JSON.parse(d.event.enabled_games_json || '["stroke_play"]');
        setEnabledGames(Array.isArray(parsed) && parsed.length > 0 ? parsed : ['stroke_play']);
      } catch {
        setEnabledGames(['stroke_play']);
      }
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [eventId]);

  useEffect(() => { load(); }, [load]);

  // Auto-refresh when live
  useEffect(() => {
    if (!data || data.event.status !== 'live') return;
    const interval = setInterval(() => { if (!document.hidden) load(); }, 15000);
    return () => clearInterval(interval);
  }, [data, load]);

  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2500); };

  const handleAddTeam = async () => {
    if (!teamName.trim()) return;
    setAddingTeam(true);
    try {
      const playerList = players.split(',').map(p => p.trim()).filter(Boolean);
      await api.addTeam(eventId, {
        team_name: teamName.trim(),
        players: playerList.length > 0 ? playerList : undefined,
        handicap_strokes: parseInt(teamHandicap) || 0,
      });
      setTeamName(''); setPlayers(''); setTeamHandicap(0);
      showToast('Team added');
      load();
    } catch (e) { showToast('Error: ' + e.message); }
    finally { setAddingTeam(false); }
  };

  const handleBulkImport = async () => {
    if (!bulkText.trim()) return;
    setImporting(true);
    try {
      const result = await api.bulkImport(eventId, bulkText);
      setBulkText(''); setShowBulk(false);
      showToast(`Imported ${result.count} teams`);
      load();
    } catch (e) { showToast('Error: ' + e.message); }
    finally { setImporting(false); }
  };


  const handleSaveTee = async (holeNumber, tee) => {
    try {
      await api.updateHoleTee(eventId, holeNumber, tee);
      showToast(`Hole ${holeNumber} → ${tee || 'no tee'}`);
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleSaveHole = async (holeNumber, patch) => {
    try {
      await api.patchEventHoles(eventId, [{ hole_number: holeNumber, ...patch }]);
      showToast(patch.par !== undefined ? `Hole ${holeNumber} is now par ${patch.par}` : `Hole ${holeNumber} saved`);
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleDeleteTeam = async (teamId, teamName) => {
    if (!window.confirm(`Delete "${teamName}" and all their scores? This cannot be undone.`)) return;
    try {
      await api.deleteTeam(eventId, teamId);
      showToast(`${teamName} deleted`);
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleStatusChange = async (status, problems = 0) => {
    const confirm_msg = status === 'live' && problems > 0
      ? `The checklist shows ${problems} problem${problems > 1 ? 's' : ''}. Open scoring anyway?`
      : status === 'completed'
      ? 'Lock & complete this event? Teams will no longer be able to edit scores.'
      : status === 'live'
      ? 'Set event to LIVE? Teams will be able to enter scores.'
      : null;
    if (confirm_msg && !window.confirm(confirm_msg)) return;
    try {
      await api.updateStatus(eventId, status);
      showToast(`Event → ${status.toUpperCase()}`);
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleLeaderboardToggle = async (visible) => {
    try {
      await api.setLeaderboardVisibility(eventId, visible);
      showToast(visible ? 'Leaderboard visible' : 'Leaderboard hidden');
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const saveGameSettings = async () => {
    try {
      await api.updateGameSettings(eventId, {
        // event_type stays in sync with scoring_mode for V1 read paths.
        event_type: scoringMode === 'single' ? 'weekly_match' : 'tournament',
        enabled_games: enabledGames,
        jm_show_mulligans: jmShowMulligans,
        leaderboard_show_side_games: showSideGamesOnLb,
        scoring_mode: scoringMode,
      });
      showToast('Game settings saved');
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  // Fetch the inferred scoring mode + capability flag whenever the format
  // mix changes so the toggle can disable Distributed when it's not
  // supported (e.g. wolf).
  useEffect(() => {
    if (enabledGames.length === 0) return;
    api.getFormats(enabledGames).then((res) => {
      setScoringModeMeta({
        inferred: res.inferred_scoring_mode || 'distributed',
        canUseDistributed: res.can_use_distributed !== false,
      });
      // Auto-snap if the current mode is no longer valid for the new mix.
      if (res.can_use_distributed === false && scoringMode === 'distributed') {
        setScoringMode('single');
      }
    }).catch(() => {});
  }, [enabledGames.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveGamePoint = async () => {
    if (!gamePointTeam) { showToast('Choose a team'); return; }
    try {
      await api.setGamePoint(eventId, {
        team_id: gamePointTeam,
        hole_number: parseInt(gamePointHole),
        game_type: gamePointType,
        points: Number(gamePointValue),
      });
      showToast('Side-game points saved');
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const navigate = useNavigate();
  const handleDeleteEvent = async () => {
    if (!data) return;
    const name = data.event.name;
    if (!window.confirm(`Delete "${name}"? This will permanently remove all teams, scores, and game data. This cannot be undone.`)) return;
    try {
      await api.deleteEvent(eventId);
      navigate(`/admin/org/${data.event.org_id}`);
    } catch (e) { showToast('Delete failed: ' + e.message); }
  };

  if (loading) return <div className="page-shell"><div className="loading">Loading...</div></div>;
  if (error) return <div className="page-shell"><div className="card" style={{ color: 'var(--red-500)' }}>{error}</div></div>;
  if (!data) return null;

  const { event, holes, teams, sponsors, org, plan, owner } = data;
  const playerLimit = plan?.players ?? null;
  const playerCount = data.player_count ?? 0;
  const totalPar = holes.reduce((sum, h) => sum + h.par, 0);
  const lbVisible = event.leaderboard_visible === 1 || event.leaderboard_visible === true;
  const publicBase = org ? `${origin}/o/${org.slug}/e/${event.slug}` : null;

  const teamsSubmitted = teams.filter(t => t.locked_at).length;
  // Go-live checklist: the same checks the setup wizard runs.
  const readiness = validateSetup({
    name: event.name,
    slug: event.slug,
    holes: event.holes,
    courseId: event.course_id || 'set',
    pars: Object.fromEntries(holes.map((h) => [h.hole_number, h.par])),
    parsConfirmed: false,
    hcpIndex: Object.fromEntries(holes.map((h) => [h.hole_number, h.hcp_index ?? ''])),
    games: enabledGames,
    scoringMode: event.scoring_mode,
    teamSize: event.team_size || 4,
    useHandicaps: !!event.use_handicaps,
    startType: event.start_type || (event.shotgun_start ? 'shotgun' : 'standard'),
    firstTeeTime: '08:00',
    roster: teams.map((t) => ({ team_name: t.team_name, players: t.players || [], handicap_strokes: t.handicap_strokes })),
  });
  const readyErrors = readiness.errors.filter((e) => e.step !== 'basics' || /par|handicap/i.test(e.message));
  if (teams.length === 0) readyErrors.unshift({ step: 'roster', message: 'No teams yet. Add teams before you open scoring.' });
  const teamsWithAllHoles = teams.filter(t => Object.keys(t.scores || {}).length === holes.length).length;

  return (
    <div className="page-shell">
      <div className="breadcrumb">
        <Link to="/admin">Admin</Link> / <Link to={`/admin/org/${event.org_id}`}>{org?.name || 'Organization'}</Link> / Event
      </div>

      {/* Event header */}
      <div className="page-header">
        <div>
          <h1>{event.name}</h1>
          <div style={{ color: 'var(--slate-500)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
            {event.holes} holes · Par {totalPar} {event.date && `· ${event.date}`}
          </div>
        </div>
        <StatusBadge status={event.status} />
      </div>

      {plan && plan.group && (
        <div className={`plan-strip${playerLimit != null && playerCount > playerLimit ? ' over' : ''}`}>
          <span className="plan-chip">{plan.name}</span>
          {playerLimit != null ? (
            <span>
              {playerCount} of {playerLimit} players
              {playerCount > playerLimit && (owner ? ' · over the plan limit (you can go past it as the owner)' : ' · over the plan limit')}
            </span>
          ) : <span>{playerCount} players · no player limit</span>}
        </div>
      )}

      {/* Stats bar */}
      <div className="god-stats-bar">
        <div className="god-stats-item">
          <div className="god-stats-num">{teams.length}</div>
          <div className="god-stats-label">Teams</div>
        </div>
        <div className="god-stats-item">
          <div className="god-stats-num">{teamsWithAllHoles}</div>
          <div className="god-stats-label">All Holes In</div>
        </div>
        <div className="god-stats-item">
          <div className="god-stats-num">{teamsSubmitted}</div>
          <div className="god-stats-label">Submitted</div>
        </div>
        <div className="god-stats-item">
          <div className="god-stats-num">{teams.length - teamsSubmitted}</div>
          <div className="god-stats-label">Still Playing</div>
        </div>
      </div>

      {event.status !== 'completed' && (
        <AnnouncementSection eventId={eventId} announcement={event.announcement || ''}
          updatedAt={event.announcement_updated_at || null} onUpdate={load} />
      )}

      {event.status === 'completed' && org && (
        <ShareResults orgSlug={org.slug} eventSlug={event.slug} eventName={event.name} />
      )}
      {event.status === 'completed' && (owner || plan?.features?.rematch) && <RematchCard event={event} />}

      {org && <EmbedCard orgSlug={org.slug} eventSlug={event.slug} />}

      {/* Controls */}
      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <h2>⚡ Event Controls</h2>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
          {event.status === 'draft' && (
            <button className="btn btn-primary" onClick={() => handleStatusChange('live', readyErrors.length)}>▶ Open scoring (go live)</button>
          )}
          {event.status === 'live' && (
            <button className="btn btn-danger" onClick={() => handleStatusChange('completed')}>🔒 Lock & Complete</button>
          )}
          {event.status === 'completed' && (
            <button className="btn btn-secondary" onClick={() => handleStatusChange('live')}>↩ Reopen Event</button>
          )}
          <div style={{ borderLeft: '1px solid var(--slate-200)', margin: '0 0.25rem' }} />
          {lbVisible ? (
            <button className="btn btn-secondary" onClick={() => handleLeaderboardToggle(false)}>🙈 Hide Leaderboard</button>
          ) : (
            <button className="btn btn-primary" onClick={() => handleLeaderboardToggle(true)}>👁 Show Leaderboard</button>
          )}
        </div>

        {event.status === 'draft' && (
          <div className={`wiz-issues ${readyErrors.length ? 'err' : readiness.warnings.length ? 'warn' : 'ok'}`} style={{ marginBottom: '1rem' }}>
            <strong>{readyErrors.length ? 'Before you go live' : 'Ready to go live'}</strong>
            {readyErrors.length === 0 && readiness.warnings.length === 0 && <div>Teams, games and scorecard check out.</div>}
            {(readyErrors.length > 0 || readiness.warnings.length > 0) && (
              <ul>
                {readyErrors.map((e, i) => <li key={`e${i}`}>{e.message}</li>)}
                {readiness.warnings.map((w, i) => <li key={`w${i}`} style={{ opacity: 0.85 }}>{w.message}</li>)}
              </ul>
            )}
          </div>
        )}

        {/* Public Links */}
        {publicBase && (
          <div className="god-public-links">
            <div className="god-public-links-label">PUBLIC LINKS</div>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: '0.85rem' }}>
              <a href={`${publicBase}/leaderboard`} target="_blank" rel="noopener">📊 Leaderboard</a>
              <a href={`${publicBase}/tv`} target="_blank" rel="noopener">📺 TV Mode</a>
            </div>
          </div>
        )}

        {event.scorer_token && (
          <div className="god-scorer-link">
            <div className="god-public-links-label">🎮 MATCH SCORER LINK</div>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <a href={`${origin}/match/${event.scorer_token}`} target="_blank" rel="noopener" style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                📱 Open Match Scorer
              </a>
              <code style={{ fontSize: '0.7rem', color: 'var(--slate-500)', background: 'var(--slate-100)', padding: '0.2rem 0.5rem', borderRadius: 4 }}>
                {event.scorer_token.slice(0, 8)}...
              </code>
              <button className="copy-btn" onClick={() => { navigator.clipboard.writeText(`${origin}/match/${event.scorer_token}`); showToast('Scorer link copied!'); }}>
                Copy
              </button>
              <button
                className="copy-btn"
                onClick={async () => {
                  if (!confirm('Regenerate the scorer link? The current link will stop working immediately.')) return;
                  try {
                    await api.regenScorerToken(eventId);
                    showToast('Scorer token regenerated');
                    load();
                  } catch (e) { showToast('Error: ' + e.message); }
                }}
                title="Issue a new scorer link"
              >
                ↻ New
              </button>
            </div>
            {event.token_expires_at && (
              <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: new Date(event.token_expires_at) < new Date() ? 'var(--red-600)' : 'var(--slate-500)' }}>
                {new Date(event.token_expires_at) < new Date() ? '⚠ Expired ' : 'Expires '}
                {new Date(event.token_expires_at).toLocaleString()}
                {' · '}policy: <code>{event.token_policy || 'never'}</code>
              </div>
            )}
          </div>
        )}
      </div>

      <RoundsCard key={eventId} eventId={eventId} onToast={showToast} />

      {/* Weekly Match / Game Settings */}
      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <h2>🎮 Game settings</h2>
        <div className="form-group">
          <label>Scoring mode</label>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <label style={{
              flex: '1 1 220px', padding: '0.6rem', border: '1px solid var(--slate-200)', borderRadius: 6,
              background: scoringMode === 'single' ? 'var(--green-50, #f0fdf4)' : 'white', cursor: 'pointer',
            }}>
              <input type="radio" checked={scoringMode === 'single'} onChange={() => setScoringMode('single')} />
              <strong style={{ marginLeft: 6 }}>Single scorer</strong>
              <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
                One link, one person enters every score for the group.
              </div>
            </label>
            <label style={{
              flex: '1 1 220px', padding: '0.6rem', border: '1px solid var(--slate-200)', borderRadius: 6,
              background: scoringMode === 'distributed' ? 'var(--green-50, #f0fdf4)' : 'white',
              cursor: scoringModeMeta.canUseDistributed ? 'pointer' : 'not-allowed',
              opacity: scoringModeMeta.canUseDistributed ? 1 : 0.5,
            }}>
              <input
                type="radio"
                checked={scoringMode === 'distributed'}
                disabled={!scoringModeMeta.canUseDistributed}
                onChange={() => setScoringMode('distributed')}
              />
              <strong style={{ marginLeft: 6 }}>Distributed</strong>
              <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
                Each team's link enters their own scores.
                {!scoringModeMeta.canUseDistributed && <em> Not supported by current games.</em>}
              </div>
            </label>
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: '0.4rem' }}>
            Suggested: <strong>{scoringModeMeta.inferred}</strong>
          </div>
        </div>
        <div className="form-group">
          <label>Enabled Games</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {[
              ['stroke_play', '⛳ Stroke Play'],
              ['match_play', '🥊 Match Play'],
              ['nassau', '💰 Nassau'],
              ['stableford', '⭐ Stableford'],
              ['skins', '🏆 Skins'],
              ['net_skins', '🏆 Net Skins'],
              ['wolf', '🐺 Wolf'],
              ['nine_points', '🎯 9 Points (Nines)'],
              ['bingo_bango_bongo', '🎲 Bingo Bango Bongo'],
              ['jeff_martin', '🎖️ Jeff Martin'],
            ].map(([key, label]) => (
              <label key={key} style={{ display: 'inline-flex', gap: '0.35rem', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={key === 'bingo_bango_bongo' ? hasBBB : enabledGames.includes(key)}
                  onChange={(e) => toggleGame(key, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        {enabledGames.includes('jeff_martin') && (
          <div className="jm-options" style={{ marginBottom: '1rem' }}>
            <div className="jm-options-label">🎖️ Jeff Martin options</div>
            <label className="jm-options-toggle">
              <input
                type="checkbox"
                checked={jmShowMulligans}
                onChange={(e) => setJmShowMulligans(e.target.checked)}
              />
              <span>Show mulligan tracker on scorecard pages</span>
              <span className="jm-options-hint">
                {jmShowMulligans
                  ? 'Scorers can log mulligans per player from the score-entry page.'
                  : 'Mulligans become honor-system only — the rule is still listed in the rules card, but no widget appears.'}
              </span>
            </label>
          </div>
        )}

        {/* Leaderboard display options */}
        <div className="form-group" style={{ marginTop: '0.75rem' }}>
          <label>Leaderboard display</label>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.9rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showSideGamesOnLb}
              onChange={(e) => setShowSideGamesOnLb(e.target.checked)}
              style={{ marginTop: '0.15rem' }}
            />
            <span>
              Show side game results on public leaderboard
              <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.1rem' }}>
                {showSideGamesOnLb
                  ? 'Skins, stroke play standings, and other game results are visible to players on the leaderboard.'
                  : 'The leaderboard shows team rankings only — side game results are hidden from the public view.'}
              </div>
            </span>
          </label>
        </div>

        <button className="btn btn-primary btn-sm" onClick={saveGameSettings}>Save Game Settings</button>

        {hasBBB && (
          <div style={{ marginTop: '1rem', borderTop: '1px solid var(--slate-200)', paddingTop: '1rem' }}>
            <h3 style={{ fontSize: '0.95rem' }}>Manual Side-Game Points (Bingo / Bango / Bongo)</h3>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div>
                <label className="input-label">Team</label>
                <select value={gamePointTeam} onChange={(e) => setGamePointTeam(e.target.value)}>
                  <option value="">Select team...</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.team_name}</option>)}
                </select>
              </div>
              <div>
                <label className="input-label">Hole</label>
                <input type="number" min="1" max={event.holes} value={gamePointHole} onChange={(e) => setGamePointHole(e.target.value)} />
              </div>
              <div>
                <label className="input-label">Game</label>
                <select value={gamePointType} onChange={(e) => setGamePointType(e.target.value)}>
                  {['bingo', 'bango', 'bongo'].filter((g) => enabledGames.includes(g)).map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="input-label">Points</label>
                <input type="number" step="0.5" value={gamePointValue} onChange={(e) => setGamePointValue(e.target.value)} />
              </div>
              <button className="btn btn-secondary btn-sm" onClick={saveGamePoint}>Save Points</button>
            </div>
          </div>
        )}

        <div style={{ marginTop: '1rem' }}>
          <h3 style={{ fontSize: '0.95rem' }}>Current Game Standings</h3>
          {Object.keys(gameResults || {}).length === 0 ? (
            <div className="empty-state">No game standings yet.</div>
          ) : (
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              {Object.entries(gameResults).map(([game, data]) => {
                // Skip internal-only skins keys — handled inside the skins card below
                if (game === 'skins_detail' || game === 'skins_unresolved_carry' || game === 'net_skins_detail') return null;

                // ── Skins: rich per-hole breakdown ──────────────────────────
                if (game === 'skins') {
                  const summary = Array.isArray(data) ? data : [];
                  const detail = Array.isArray(gameResults.skins_detail) ? gameResults.skins_detail : [];
                  const unresolvedCarry = gameResults.skins_unresolved_carry || 0;
                  const totalSkins = summary.reduce((s, r) => s + r.skins_won, 0);
                  return (
                    <div key={game} className="card" style={{ padding: '0.75rem' }}>
                      <div style={{ fontWeight: 700, marginBottom: '0.75rem', fontSize: '0.95rem' }}>🏆 Skins</div>

                      {/* Summary totals */}
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                        {summary.filter(r => r.skins_won > 0).map(r => (
                          <span key={r.team_id} style={{
                            background: 'var(--green-50)', border: '1px solid var(--green-200)',
                            borderRadius: 6, padding: '0.2rem 0.6rem', fontSize: '0.82rem', fontWeight: 600,
                            color: 'var(--green-800)',
                          }}>
                            {r.team_name} · {r.skins_won} skin{r.skins_won !== 1 ? 's' : ''}
                          </span>
                        ))}
                        {totalSkins === 0 && <span style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>No skins won yet</span>}
                      </div>

                      {/* Per-hole breakdown */}
                      {detail.length > 0 && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '0.4rem' }}>
                          {detail.map(h => {
                            const won    = h.status === 'won';
                            const tied   = h.status === 'tied';
                            const pending = h.status === 'pending';
                            return (
                              <div key={h.hole_number} style={{
                                borderRadius: 6, padding: '0.4rem 0.55rem', fontSize: '0.78rem',
                                border: won
                                  ? '1px solid var(--green-300, #86efac)'
                                  : tied
                                  ? '1px solid var(--amber-300, #fcd34d)'
                                  : '1px solid var(--slate-200)',
                                background: won
                                  ? 'var(--green-50, #f0fdf4)'
                                  : tied
                                  ? '#fffbeb'
                                  : 'var(--slate-50)',
                              }}>
                                <div style={{ fontWeight: 700, color: 'var(--slate-600)', marginBottom: '0.15rem' }}>
                                  Hole {h.hole_number}
                                  {h.carry_pot > 1 && won && (
                                    <span style={{ marginLeft: '0.3rem', fontSize: '0.7rem', color: 'var(--green-700)', fontWeight: 600 }}>
                                      ×{h.carry_pot}
                                    </span>
                                  )}
                                </div>
                                {won && (
                                  <div style={{ color: 'var(--green-800)', fontWeight: 600 }}>
                                    🏆 {h.winner_team_name}
                                    {h.winner_score != null && (
                                      <span style={{ fontWeight: 400, color: 'var(--green-700)', marginLeft: '0.25rem' }}>
                                        ({h.winner_score})
                                      </span>
                                    )}
                                  </div>
                                )}
                                {tied && (
                                  <div style={{ color: '#92400e' }}>
                                    🤝 Tied → carry
                                    {h.carry_pot > 1 && (
                                      <span style={{ marginLeft: '0.3rem', color: 'var(--amber-700, #b45309)', fontWeight: 600 }}>
                                        (pot: {h.carry_pot})
                                      </span>
                                    )}
                                  </div>
                                )}
                                {pending && (
                                  <div style={{ color: 'var(--slate-400)' }}>Pending</div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {unresolvedCarry > 0 && (
                        <div style={{
                          marginTop: '0.6rem', fontSize: '0.82rem', fontWeight: 600,
                          color: '#92400e', background: '#fffbeb',
                          border: '1px solid var(--amber-300, #fcd34d)',
                          borderRadius: 6, padding: '0.35rem 0.6rem',
                        }}>
                          ⚠ {unresolvedCarry} skin{unresolvedCarry !== 1 ? 's' : ''} unresolved — final hole(s) tied
                        </div>
                      )}
                    </div>
                  );
                }

                // Nassau has sub-results (front, back, overall, presses)
                if (game === 'nassau' && data && typeof data === 'object' && !Array.isArray(data)) {
                  return (
                    <div key={game} className="card" style={{ padding: '0.75rem' }}>
                      <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>💰 Nassau</div>
                      {['front', 'back', 'overall'].map(seg => data[seg] && (
                        <div key={seg} style={{ marginBottom: '0.5rem' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>
                            {seg === 'front' ? 'Front 9' : seg === 'back' ? 'Back 9' : 'Overall'}
                          </div>
                          <div style={{ fontSize: '0.9rem' }}>
                            {data[seg].slice(0, 5).map((r, i) => (
                              <div key={r.team_id}>{i + 1}. {r.team_name} — {r.points} pts</div>
                            ))}
                          </div>
                        </div>
                      ))}
                      {data.presses && data.presses.length > 0 && (
                        <div style={{ borderTop: '1px solid var(--slate-200)', paddingTop: '0.5rem', marginTop: '0.5rem' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--red-500)' }}>🔥 PRESSES</div>
                          {data.presses.map((p, i) => (
                            <div key={i} style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                              {p.pressed_by_name} pressed {p.game_type.replace('nassau_', '')} from hole {p.from_hole}
                              {p.results && <span> — Leader: {p.results[0]?.team_name} ({p.results[0]?.points} pts)</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }
                // Wolf has standings and picks
                if (game === 'wolf' && data && data.standings) {
                  return (
                    <div key={game} className="card" style={{ padding: '0.75rem' }}>
                      <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>🐺 Wolf</div>
                      <div style={{ fontSize: '0.9rem' }}>
                        {data.standings.slice(0, 5).map((r, i) => (
                          <div key={r.team_id}>{i + 1}. {r.team_name} — {r.points > 0 ? '+' : ''}{r.points} pts</div>
                        ))}
                      </div>
                      {data.picks && data.picks.length > 0 && (
                        <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.5rem' }}>
                          {data.picks.map(p => (
                            <div key={p.hole_number}>Hole {p.hole_number}: {p.wolf_name} → {p.partner_name}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }
                // Press sub-results
                if (game.endsWith('_presses') && Array.isArray(data)) {
                  return (
                    <div key={game} className="card" style={{ padding: '0.75rem', borderLeft: '3px solid var(--red-400, #f87171)' }}>
                      <div style={{ fontWeight: 700, marginBottom: '0.5rem', color: 'var(--red-500)' }}>🔥 {gameLabel(game)}</div>
                      {data.map((p, i) => (
                        <div key={i} style={{ fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                          {p.pressed_by_name} pressed from hole {p.from_hole}: {p.results[0]?.team_name} leads ({p.results[0]?.points} pts)
                        </div>
                      ))}
                    </div>
                  );
                }
                // Standard array results
                const rows = Array.isArray(data) ? data : [];
                if (rows.length === 0) return null;
                return (
                  <div key={game} className="card" style={{ padding: '0.75rem' }}>
                    <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>{gameLabel(game)}</div>
                    <div style={{ fontSize: '0.9rem' }}>
                      {rows.slice(0, 5).map((r, idx) => (
                        <div key={r.team_id}>{idx + 1}. {r.team_name} — {gameStat(game, r)}</div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <EventRules enabledGames={enabledGames} presetId={event.format_preset} title="📖 Rules for this event" intro="Players see these rules on their score page and on the leaderboard." />
      </div>

      {/* Hole Pars + Tee Assignments */}
      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <h2 style={{ fontSize: '1rem' }}>Hole Setup <span style={{ fontWeight: 400, color: 'var(--slate-500)', fontSize: '0.85rem' }}>· par {totalPar}</span></h2>
        {holes.every(h => h.par === 4) && (
          <div className="wiz-hint warn" style={{ marginBottom: '0.6rem' }}>Every hole shows par 4. Check the scorecard and fix the pars here.</div>
        )}
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {holes.map(h => {
            const teeColors = { red: '#dc2626', white: '#e2e8f0', blue: '#1d4ed8' };
            const teeTextColors = { red: '#fff', white: '#1e293b', blue: '#fff' };
            return (
              <div key={h.hole_number} style={{
                border: '1px solid var(--slate-200)', borderRadius: 8,
                padding: '0.35rem 0.5rem', textAlign: 'center', minWidth: 52,
                background: h.tee ? teeColors[h.tee] : 'var(--slate-50)',
                color: h.tee ? teeTextColors[h.tee] : 'var(--slate-700)',
                transition: 'background 0.15s',
              }}>
                <div style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.05em', opacity: 0.8 }}>
                  H{h.hole_number}
                </div>
                {event.status === 'completed' ? (
                  <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{h.par}</div>
                ) : (
                  <select
                    value={h.par}
                    onChange={e => handleSaveHole(h.hole_number, { par: Number(e.target.value) })}
                    title={`Hole ${h.hole_number} par`}
                    aria-label={`Hole ${h.hole_number} par`}
                    style={{ fontWeight: 700, fontSize: '0.95rem', width: '100%', textAlign: 'center', background: 'transparent', color: 'inherit', border: 0, cursor: 'pointer', padding: 0 }}
                  >
                    {[3, 4, 5, 6].map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                )}
                {h.hcp_index != null && <div style={{ fontSize: '0.6rem', opacity: 0.75 }}>hcp {h.hcp_index}</div>}
                <select
                  value={h.tee || ''}
                  onChange={e => handleSaveTee(h.hole_number, e.target.value || null)}
                  title={`Hole ${h.hole_number} tee`}
                  style={{
                    fontSize: '0.6rem', marginTop: '0.2rem', width: '100%',
                    background: 'transparent',
                    color: h.tee ? teeTextColors[h.tee] : 'var(--slate-500)',
                    border: h.tee ? '1px solid rgba(255,255,255,0.4)' : '1px solid var(--slate-300)',
                    borderRadius: 4, padding: '1px 2px', cursor: 'pointer',
                  }}
                  onClick={e => e.stopPropagation()}
                >
                  <option value="">— tee</option>
                  <option value="red">Red</option>
                  <option value="white">White</option>
                  <option value="blue">Blue</option>
                </select>
              </div>
            );
          })}
        </div>
      </div>

      {/* Jeff Martin admin panel — only when enabled */}
      {enabledGames.includes('jeff_martin') && (
        <JeffMartinAdminPanel eventId={eventId} holes={holes} showToast={showToast} />
      )}

      {/* Sponsors */}
      <SponsorSection eventId={eventId} sponsors={sponsors} onUpdate={load}
        locked={!owner && plan && !plan.features?.sponsors} planName={plan?.name}
        holeCount={Number(event?.holes) || 18} />

      {/* Teams */}
      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h2 style={{ margin: 0 }}>👥 Teams ({teams.length})</h2>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setShowBulk(!showBulk)}>
              {showBulk ? 'Hide Bulk' : '📋 Bulk Import'}
            </button>
            <Link to={`/admin/event/${eventId}/qr-pack`} className="btn btn-secondary btn-sm">
              🖨 QR signs and cards
            </Link>
            <Link to={`/admin/event/${eventId}/audit`} className="btn btn-secondary btn-sm">
              📜 Audit Log
            </Link>
            <a
              href={`/api/admin/events/${eventId}/export?format=csv`}
              className="btn btn-secondary btn-sm"
              title="Download final results as CSV"
            >
              ⬇ Export CSV
            </a>
            <Link
              to={`/admin/event/${eventId}/print`}
              className="btn btn-secondary btn-sm"
              title="Open the print-friendly results page (use Save as PDF)"
            >
              🖨 Print / PDF
            </Link>
          </div>
        </div>

        {/* Add single team */}
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
          <input placeholder="Team name" value={teamName} onChange={e => setTeamName(e.target.value)}
            className="input" style={{ flex: '1 1 180px' }}
            onKeyDown={e => e.key === 'Enter' && handleAddTeam()} />
          <input placeholder="Players (comma separated)" value={players} onChange={e => setPlayers(e.target.value)}
            className="input" style={{ flex: '2 1 280px' }}
            onKeyDown={e => e.key === 'Enter' && handleAddTeam()} />
          <input
            type="number"
            placeholder="HCP"
            value={teamHandicap}
            onChange={(e) => setTeamHandicap(e.target.value)}
            className="input"
            style={{ width: 90 }}
            title="Handicap strokes"
          />
          <button className="btn btn-primary" onClick={handleAddTeam} disabled={addingTeam || !teamName.trim()}>
            {addingTeam ? 'Adding...' : '+ Add'}
          </button>
        </div>

        {/* Bulk import */}
        {showBulk && (
          <div className="god-bulk-area">
            <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginBottom: '0.5rem' }}>
              One team per line: <code>Team Name, Player1, Player2, Player3, Player4, StartingHole</code>
              <span style={{ marginLeft: '0.5rem', color: 'var(--green-700)' }}>← StartingHole is optional (1–18)</span>
            </div>
            <textarea rows={6} value={bulkText} onChange={e => setBulkText(e.target.value)}
              placeholder={"Eagles, John Smith, Jane Doe, Bob Wilson, Alice Brown, 7\nBirdies, Tom Jones, Sarah Lee, 12"}
              className="god-bulk-textarea" />
            <button className="btn btn-primary btn-sm" onClick={handleBulkImport}
              disabled={importing || !bulkText.trim()} style={{ marginTop: '0.5rem' }}>
              {importing ? 'Importing...' : 'Import Teams'}
            </button>
          </div>
        )}

        {/* Roster fill-in links for teams missing names (FL-6) */}
        {plan?.id !== 'group_free' && (
          <RosterLinks eventId={eventId} event={event} teams={teams} onUpdate={load} showToast={showToast} />
        )}

        {/* Team scorecards */}
        {teams.length === 0 ? (
          <div className="empty-state">No teams yet.</div>
        ) : (
          <div className="god-teams-list">
            {teams.map(t => (
              <div key={t.id}>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.35rem', gap: '1rem', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--green-700)' }}>⛳ Start Hole</span>
                    <StartingHoleEditor
                      teamId={t.id}
                      initialValue={t.starting_hole}
                      eventId={eventId}
                      onSaved={load}
                      showToast={showToast}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>Handicap</span>
                    <HandicapEditor
                      teamId={t.id}
                      initialValue={t.handicap_strokes ?? 0}
                      eventId={eventId}
                      onSaved={load}
                      showToast={showToast}
                    />
                  </div>
                  <button
                    onClick={() => handleDeleteTeam(t.id, t.team_name)}
                    title="Delete team"
                    style={{
                      background: 'none', border: '1px solid var(--red-300, #fca5a5)',
                      borderRadius: 6, padding: '0.2rem 0.5rem', cursor: 'pointer',
                      color: 'var(--red-500, #ef4444)', fontSize: '0.8rem', lineHeight: 1,
                    }}
                  >🗑 Delete</button>
                </div>
                <TeamScorecard team={t} holes={holes} eventId={eventId} onUpdate={load} showToast={showToast} jmEnabled={enabledGames.includes('jeff_martin')} skinsDetail={Array.isArray(gameResults.skins_detail) ? gameResults.skins_detail : []} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Danger Zone */}
      <div className="card god-card" style={{ marginTop: '2rem', borderColor: 'var(--red-200, #fecaca)' }}>
        <h2 style={{ color: 'var(--red-600, #dc2626)' }}>⚠️ Danger Zone</h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '1rem' }}>
          Permanently delete this event and all associated teams, scores, and game data. This action cannot be undone.
        </p>
        <button
          className="btn"
          style={{ background: 'var(--red-600, #dc2626)', color: 'white', border: 'none' }}
          onClick={handleDeleteEvent}
        >
          🗑️ Delete Event
        </button>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}




