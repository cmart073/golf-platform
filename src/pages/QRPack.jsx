import { AREA, AREA_NAME, publicOrigin } from '../area.js';
import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import { parsePlayers, sortTeamsForSigns, leaderboardUrl, eventWideSponsors } from '../lib/qrSigns';
import { usePageTitle } from '../lib/usePageTitle.js';

// Printable QR signs for an event (signed in only; each team QR carries that
// team's scoring token, so this page must never be made public).
// Two layouts: one full-page cart sign per team (default), or the older
// 2-per-page cards. An optional clubhouse sign links to the public leaderboard.
export default function QRPack() {
  usePageTitle('QR signs');
  const { eventId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState('signs');
  const [includeClubhouse, setIncludeClubhouse] = useState(true);
  const [groups, setGroups] = useState([]); // FL-50: one sign per group when the round is split

  const origin = publicOrigin();

  useEffect(() => {
    api.getEvent(eventId)
      .then(setData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [eventId]);

  useEffect(() => {
    api.getPlayGroups(eventId).then((d) => setGroups(d.groups || [])).catch(() => setGroups([]));
  }, [eventId]);

  if (loading) return <div className="page-shell"><div className="loading">Loading...</div></div>;
  if (!data) return <div className="page-shell"><div className="card">Event not found</div></div>;

  const { event, org } = data;
  const teams = sortTeamsForSigns(data.teams || []);
  const isShotgun = event.shotgun_start === 1 || event.shotgun_start === true;
  const hasStartingHoles = teams.some(t => t.starting_hole != null);
  const showShotgunWarning = isShotgun && !hasStartingHoles;

  const boardUrl = leaderboardUrl(origin, org, event);
  const leaderboardHidden = !(event.leaderboard_visible === 1 || event.leaderboard_visible === true);
  const sponsors = eventWideSponsors(data.sponsors);
  const showClubhouse = layout === 'signs' && includeClubhouse && boardUrl;

  const hideBrokenImg = (e) => { e.currentTarget.style.display = 'none'; };

  return (
    <div className="page-shell">
      <div className="no-print" style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <div className="breadcrumb">
            <Link to={AREA}>{AREA_NAME}</Link> / <Link to={`${AREA}/event/${eventId}`}>{event.name}</Link> / QR signs
          </div>
          <h1 style={{ fontSize: '1.5rem', color: 'var(--green-900)' }}>QR signs and cards — {event.name}</h1>
          <p style={{ color: 'var(--slate-500)', fontSize: '0.9rem' }}>
            {groups.length > 0 && layout === 'signs' ? `${groups.length} group signs` : <>{teams.length} team {layout === 'signs' ? 'cart signs' : 'cards'}</>}
            {isShotgun && <span style={{ marginLeft: '0.5rem', color: 'var(--green-700)', fontWeight: 600 }}>· Shotgun Start</span>}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '0.9rem' }}>
            Layout{' '}
            <select value={layout} onChange={(e) => setLayout(e.target.value)}>
              <option value="signs">Cart signs (1 per page)</option>
              <option value="cards">Cards (2 per page)</option>
            </select>
          </label>
          {layout === 'signs' && (
            <label style={{ fontSize: '0.9rem' }}>
              <input type="checkbox" checked={includeClubhouse} onChange={(e) => setIncludeClubhouse(e.target.checked)} />
              {' '}Include clubhouse sign
            </label>
          )}
          <button className="btn btn-primary" onClick={() => window.print()}>
            🖨 Print
          </button>
        </div>
      </div>

      {showShotgunWarning && (
        <div className="no-print qr-warning">
          ⚠ <strong>Shotgun start enabled</strong>, but no teams have starting holes assigned yet.
          {' '}Each sign will show "Hole 1" until starting holes are set in the team roster.
          Set starting holes before printing.
        </div>
      )}

      {showClubhouse && leaderboardHidden && (
        <div className="no-print qr-warning">
          ⚠ <strong>The leaderboard is hidden.</strong> Players who scan the clubhouse sign will see a
          "not shown yet" page until you turn the leaderboard on.
        </div>
      )}

      {teams.length === 0 ? (
        <div className="card empty-state">No teams to print. <Link to={`${AREA}/event/${eventId}`}>Add teams first.</Link></div>
      ) : layout === 'cards' ? (
        <div className="qr-pack">
          {groups.map((g) => (
            <div key={g.id} className="qr-sign">
              <div className="event-name">{event.name}{event.date ? ` · ${event.date}` : ''}</div>
              <div className="team-name">{g.label}</div>
              {g.players.length > 0 && <div className="players">{g.players.join(' · ')}</div>}
              <div className="qr-image">
                <QRCodeSVG value={`${origin}${g.scorer_url}`} size={300} level="M" includeMargin />
              </div>
              <div className="sign-hint">{g.label}: scan to score</div>
            </div>
          ))}
          {groups.length === 0 && teams.map((team) => {
            const scoreUrl = `${origin}/score/${team.access_token}`;
            const shortCode = team.access_token.slice(0, 8);
            const startHole = team.starting_hole || 1;
            return (
              <div key={team.id} className="qr-card">
                <div className="event-name">{event.name}</div>
                <div className="team-name">{team.team_name}</div>
                {(isShotgun || team.starting_hole != null) && (
                  <div className="qr-start-hole">⛳ Starting Hole {startHole}</div>
                )}
                <div className="qr-image">
                  <QRCodeSVG value={scoreUrl} size={180} level="M" includeMargin />
                </div>
                <div className="fallback-code">{shortCode}</div>
                <div className="full-url">{scoreUrl}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="qr-signs">
          {showClubhouse && (
            <div className="qr-sign clubhouse">
              <div className="event-name">{event.name}{event.date ? ` · ${event.date}` : ''}</div>
              <div className="team-name">Live leaderboard</div>
              <div className="qr-image">
                <QRCodeSVG value={boardUrl} size={300} level="M" includeMargin />
              </div>
              <div className="sign-hint">Scan to follow every team's score live</div>
              <div className="full-url">{boardUrl}</div>
              {sponsors.length > 0 && (
                <div className="qr-sponsors">
                  {sponsors.map((s) => (
                    <img key={s.id} src={s.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBrokenImg} />
                  ))}
                </div>
              )}
            </div>
          )}
          {teams.map((team) => {
            const scoreUrl = `${origin}/score/${team.access_token}`;
            const shortCode = team.access_token.slice(0, 8);
            const startHole = team.starting_hole || 1;
            const players = parsePlayers(team.players_json);
            return (
              <div key={team.id} className="qr-sign">
                <div className="event-name">{event.name}{event.date ? ` · ${event.date}` : ''}</div>
                <div className="team-name">{team.team_name}</div>
                {players.length > 0 && <div className="players">{players.join(' · ')}</div>}
                {(isShotgun || team.starting_hole != null) && (
                  <div className="qr-start-hole big">⛳ Start on hole {startHole}</div>
                )}
                <div className="qr-image">
                  <QRCodeSVG value={scoreUrl} size={300} level="M" includeMargin />
                </div>
                <div className="sign-hint">Scan to enter your scores</div>
                <div className="fallback-code">{shortCode}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
