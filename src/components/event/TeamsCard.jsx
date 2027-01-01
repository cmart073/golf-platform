import { AREA, OWNER_AREA } from '../../area.js';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import RosterLinks from '../RosterLinks';
import HandicapEditor from './HandicapEditor.jsx';
import StrokesSwitch from './StrokesSwitch.jsx';
import StartingHoleEditor from './StartingHoleEditor.jsx';
import TeamScorecard from './TeamScorecard.jsx';
import PlanLimitNote from '../PlanLimitNote.jsx';
import { showStartingHoles } from '../../lib/startingHoles.js';

/* ── Teams card: add, bulk import, roster links, scorecards (FL-11 move) ── */
export default function TeamsCard({ eventId, event, orgName = '', teams, holes, plan, enabledGames, gameResults, onUpdate, showToast }) {
  const [limitError, setLimitError] = useState(null); // FL-60/61
  // FL-61: a plan limit shows the note with "Ask to move up"; anything else stays a toast.
  const onFail = (e) => { if (e && e.planLimit) setLimitError(e); else showToast('Error: ' + (e?.message || 'Something went wrong')); };
  const onDone = () => { setLimitError(null); onUpdate(); };
  const holesOn = showStartingHoles({ plan, owner: OWNER_AREA, event, teams });
  const [teamName, setTeamName] = useState('');
  const [players, setPlayers] = useState('');
  const [addingTeam, setAddingTeam] = useState(false);
  const [teamHandicap, setTeamHandicap] = useState(0);

  const [bulkText, setBulkText] = useState('');
  const [importing, setImporting] = useState(false);
  const [showBulk, setShowBulk] = useState(false);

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
      onDone();
    } catch (e) { onFail(e); }
    finally { setAddingTeam(false); }
  };

  const handleBulkImport = async () => {
    if (!bulkText.trim()) return;
    setImporting(true);
    try {
      const result = await api.bulkImport(eventId, bulkText);
      setBulkText(''); setShowBulk(false);
      showToast(`Imported ${result.count} teams`);
      onDone();
    } catch (e) { onFail(e); }
    finally { setImporting(false); }
  };

  const handleDeleteTeam = async (teamId, teamName) => {
    if (!window.confirm(`Delete "${teamName}" and all their scores? This cannot be undone.`)) return;
    try {
      await api.deleteTeam(eventId, teamId);
      showToast(`${teamName} deleted`);
      onDone();
    } catch (e) { onFail(e); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h2 style={{ margin: 0 }}>👥 Teams ({teams.length})</h2>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button className="btn btn-secondary btn-sm" onClick={() => setShowBulk(!showBulk)}>
            {showBulk ? 'Hide Bulk' : '📋 Bulk Import'}
          </button>
          <Link to={`${AREA}/event/${eventId}/qr-pack`} className="btn btn-secondary btn-sm">
            🖨 QR signs and cards
          </Link>
          <Link to={`${AREA}/event/${eventId}/audit`} className="btn btn-secondary btn-sm">
            📜 Audit Log
          </Link>
          <a
            href={`${AREA}/api/events/${eventId}/export?format=csv`}
            className="btn btn-secondary btn-sm"
            title="Download final results as CSV"
          >
            ⬇ Export CSV
          </a>
          <Link
            to={`${AREA}/event/${eventId}/print`}
            className="btn btn-secondary btn-sm"
            title="Open the print-friendly results page (use Save as PDF)"
          >
            🖨 Print / PDF
          </Link>
        </div>
      </div>

      {limitError && (
        <div className="plan-limit-wrap">
          <PlanLimitNote error={limitError} orgId={event?.org_id || null} orgName={orgName || event?.org_name || ''} className="plan-limit-note" />
          <button type="button" className="plan-limit-close" aria-label="Close" onClick={() => setLimitError(null)}>✕</button>
        </div>
      )}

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
            {holesOn ? (
              <>
                One team per line: <code>Team Name, Player1, Player2, Player3, Player4, StartingHole</code>
                <span style={{ marginLeft: '0.5rem', color: 'var(--green-700)' }}>← StartingHole is optional (1–18)</span>
              </>
            ) : (
              <>One team per line: <code>Team Name, Player1, Player2</code></>
            )}
          </div>
          <textarea rows={6} value={bulkText} onChange={e => setBulkText(e.target.value)}
            placeholder={holesOn ? "Eagles, John Smith, Jane Doe, Bob Wilson, Alice Brown, 7\nBirdies, Tom Jones, Sarah Lee, 12" : "Eagles, John Smith, Jane Doe\nBirdies, Tom Jones, Sarah Lee"}
            className="god-bulk-textarea" />
          <button className="btn btn-primary btn-sm" onClick={handleBulkImport}
            disabled={importing || !bulkText.trim()} style={{ marginTop: '0.5rem' }}>
            {importing ? 'Importing...' : 'Import Teams'}
          </button>
        </div>
      )}


      {/* Roster fill-in links for teams missing names (FL-6) */}
      {plan?.id !== 'group_free' && (
        <RosterLinks eventId={eventId} event={event} teams={teams} onUpdate={onUpdate} showToast={showToast} onFail={onFail} />
      )}

      {teams.some((t) => Number(t.handicap_strokes)) && <StrokesSwitch event={event} onSaved={onDone} onFail={onFail} />}

      {/* Team scorecards */}
      {teams.length === 0 ? (
        <div className="empty-state">No teams yet.</div>
      ) : (
        <div className="god-teams-list">
          {teams.map(t => (
            <div key={t.id}>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.35rem', gap: '1rem', alignItems: 'center' }}>
                {holesOn && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--green-700)' }}>⛳ Start Hole</span>
                  <StartingHoleEditor
                    teamId={t.id}
                    initialValue={t.starting_hole}
                    eventId={eventId}
                    onSaved={() => { setLimitError(null); onUpdate(); }}
                    onLimit={setLimitError}
                    showToast={showToast}
                  />
                </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>Handicap</span>
                  <HandicapEditor
                    teamId={t.id}
                    initialValue={t.handicap_strokes ?? 0}
                    eventId={eventId}
                    onSaved={onDone}
                    onFail={onFail}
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
              <TeamScorecard team={t} holes={holes} eventId={eventId} onUpdate={onDone} onFail={onFail} showToast={showToast} jmEnabled={enabledGames.includes('jeff_martin')} skinsDetail={Array.isArray(gameResults.skins_detail) ? gameResults.skins_detail : []} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
