import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { sendView } from '../lib/viewBeacon';
import { useLivePoll, eventPollMs } from '../hooks/useLivePoll';
import { positionLabels } from '../lib/leaderboard';
import { byPoints, rankScoreOf } from '../lib/recap';
import SideResult from '../components/SideResult.jsx';
import { boardHead, boardText, inWords } from '../lib/gameView.js';
import AnnouncementBanner from '../components/AnnouncementBanner';
import HighlightTicker from '../components/HighlightTicker';
import { useNoindex, isFreeGroupSlug } from '../hooks/useNoindex';
import HoleStats from '../components/HoleStats';
import { FreeKeptLine, FreeHeldLine } from '../components/FreeRetention';
import { usePageTitle } from '../lib/usePageTitle.js';

function formatToPar(val) {
  if (val === 0) return 'E';
  return val > 0 ? `+${val}` : `${val}`;
}

export default function TVMode() {
  const { orgSlug, eventSlug } = useParams();
  useNoindex(isFreeGroupSlug(orgSlug));
  const [activeSponsor, setActiveSponsor] = useState(0);
  const [recentlyUpdated, setRecentlyUpdated] = useState(new Set());
  const prevTeamsRef = useRef(null);

  // Sponsors change rarely: fetch them every 5 minutes, not every poll.
  const sponsorsRef = useRef({ at: 0, list: [] });
  const fetcher = useCallback(async () => {
    const needSponsors = Date.now() - sponsorsRef.current.at > 300000;
    const [lb, sp] = await Promise.all([
      api.getLeaderboard(orgSlug, eventSlug),
      needSponsors ? api.getPublicSponsors(orgSlug, eventSlug).catch(() => sponsorsRef.current.list) : Promise.resolve(null),
    ]);
    if (sp) sponsorsRef.current = { at: Date.now(), list: sp };
    if (prevTeamsRef.current) {
      const prevMap = {};
      prevTeamsRef.current.forEach(t => { prevMap[t.id] = t; });
      const updated = new Set();
      lb.teams.forEach(t => {
        const prev = prevMap[t.id];
        if (prev && (prev.strokes_completed !== t.strokes_completed || prev.to_par !== t.to_par)) {
          updated.add(t.id);
        }
      });
      if (updated.size > 0) {
        setRecentlyUpdated(updated);
        setTimeout(() => setRecentlyUpdated(new Set()), 3000);
      }
    }
    prevTeamsRef.current = lb.teams;
    return { lb, sponsors: sponsorsRef.current.list };
  }, [orgSlug, eventSlug]);

  const { data: bundle, error: pollError, loading, isStale, isOffline } = useLivePoll(fetcher, { intervalMs: (b) => eventPollMs(b?.lb?.event?.status) });
  usePageTitle(bundle?.lb?.event?.name ? `${bundle.lb.event.name} · TV` : 'TV');
  const data = bundle?.lb;
  const sponsors = bundle?.sponsors || [];

  // Sponsor exposure count (FL-32): once per device per hour, live or finished only.
  const viewStatus = bundle?.lb?.event?.status;
  useEffect(() => {
    if (viewStatus === 'live' || viewStatus === 'completed') sendView(orgSlug, eventSlug, 'tv');
  }, [orgSlug, eventSlug, viewStatus]);

  // Sponsor rotation
  useEffect(() => {
    if (sponsors.length <= 1) return;
    const interval = setInterval(() => {
      setActiveSponsor(prev => (prev + 1) % sponsors.length);
    }, 6000);
    return () => clearInterval(interval);
  }, [sponsors.length]);

  if (loading) {
    return (
      <div className="tv-container">
        <div style={{ color: '#64748b', fontSize: '1.5rem' }}>Loading...</div>
      </div>
    );
  }

  if (!data && pollError?.expired) {
    return (
      <div className="tv-container">
        <div className="tv-hidden"><div>This Free round was cleared 72 hours after the last score.</div></div>
      </div>
    );
  }
  if (!data) return null;
  const { event, teams, totals, hidden, org, branding } = data;
  const isLive = event.status === 'live';
  const isCompleted = event.status === 'completed';
  const brandColor = branding?.brand_color || null;
  const brandLogo = branding?.logo_url || null;
  // Same ranking as the main leaderboard: points for Jeff Martin and
  // Stableford, holes won for a match, net when handicaps are on, otherwise gross to par.
  const rankBy = event.rank_by || (event.enabled_games?.includes('jeff_martin') ? 'jeff_martin' : 'gross');
  const points = byPoints(rankBy);
  const scoreOf = rankBy === 'net' ? (t => t.net_to_par ?? t.to_par) : rankScoreOf(rankBy);
  const positions = positionLabels(teams || [], { holes: event.holes, scoreOf, cardOff: !points });

  return (
    <div className="tv-container" style={brandColor ? { '--brand-color': brandColor } : undefined}>
      {/* Header */}
      <div className="tv-header">
        <div className="tv-header-left" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {brandLogo && <img src={brandLogo} alt="" style={{ height: 64 }} />}
          <div>
            <div className="tv-event-name" style={brandColor ? { color: brandColor } : undefined}>{event.name}</div>
            <div className="tv-event-meta">
              {org && <span>{org.name}</span>}
              {event.date && <span>{event.date}</span>}
              <span>Par {totals.total_par}</span>
            </div>
          </div>
        </div>
        <div className="tv-header-right">
          {isLive && <div className="tv-live-badge">● LIVE</div>}
          {isCompleted && <div className="tv-final-badge">FINAL RESULTS</div>}
        </div>
      </div>

      <AnnouncementBanner variant="tv" announcement={event.announcement} />
      {event.free_held_until && <FreeHeldLine until={event.free_held_until} style={{ color: '#94a3b8', fontSize: '1rem' }} />}
      {event.free_expires_at && <FreeKeptLine expiresAt={event.free_expires_at} style={{ color: '#94a3b8', fontSize: '1rem' }} />}

      {/* Leaderboard */}
      {hidden ? (
        <div className="tv-hidden">
          <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🏌️</div>
          <div>Leaderboard will be revealed soon</div>
        </div>
      ) : (
        <div className="tv-board">
          <SideResult results={data.game_results} game={rankBy} className="tv-side" />
          <table className="tv-table">
            <thead>
              <tr>
                <th style={{ width: 80 }}>POS</th>
                <th>TEAM</th>
                <th style={{ width: rankBy === 'nassau' || data.game_results?.partners ? 220 : 140, textAlign: 'center', whiteSpace: 'nowrap' }}>{rankBy === 'match_play' && !data.game_results?.partners ? 'HOLES WON' : points ? boardHead(rankBy).toUpperCase() : rankBy === 'net' ? 'NET' : 'TO PAR'}</th>
                <th style={{ width: 100, textAlign: 'center' }}>THRU</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((team, i) => {
                const { place: rank, label } = positions[i];
                const started = team.holes_completed > 0;
                const val = scoreOf(team);
                const isUpdated = recentlyUpdated.has(team.id);
                return (
                  <tr key={team.id} className={`tv-row ${isUpdated ? 'tv-row-updated' : ''} ${rank && rank <= 3 ? 'tv-row-top' : ''}`}>
                    <td className="tv-rank">
                      {rank && rank <= 3 ? (
                        <span className={`tv-rank-medal tv-rank-${rank}`}>{label}</span>
                      ) : label}
                    </td>
                    <td className="tv-team">{team.team_name}</td>
                    <td style={{ whiteSpace: 'nowrap' }} className={`tv-topar ${!started || points ? 'even' : val < 0 ? 'under' : val > 0 ? 'over' : 'even'}`}>
                      {!started ? '–' : inWords(team) ? boardText(rankBy, team) : points ? val : formatToPar(val)}
                    </td>
                    <td className="tv-thru">
                      {team.holes_completed === event.holes ? 'F' : started ? team.holes_completed : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Birdie and eagle highlights (FL-9); none when the board is hidden */}
      {!hidden && <HighlightTicker highlights={data.highlights} variant="tv" completed={isCompleted} />}

      {/* How the course is playing (FL-33); none when the board is hidden */}
      {!hidden && <HoleStats stats={data.hole_stats} variant="tv" />}

      {/* Sponsor Banner */}
      {sponsors.length > 0 && (
        <div className="tv-sponsors">
          {sponsors.map((sp, i) => (
            <div key={sp.id}
              className={`tv-sponsor ${i === activeSponsor ? 'tv-sponsor-active' : ''}`}
            >
              <img src={sp.logo_url} alt="Sponsor" />
              {(sp.hole_number || sp.name) && (
                <div className="tv-sponsor-caption">
                  {[sp.hole_number ? `Hole ${sp.hole_number}` : null, sp.name].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* FL-34: plain credit (a TV isn't clicked, so no link and no ref) */}
      <div className="tv-credit">Live scoring by fairwayslive.com · fairwayslive.com/terms</div>

      {/* Clock + connection status */}
      <div className="tv-clock">
        {new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        {isOffline && <span style={{ marginLeft: 16, color: '#fb7185', fontSize: '0.7em' }}>● OFFLINE</span>}
        {!isOffline && isStale && <span style={{ marginLeft: 16, color: '#fbbf24', fontSize: '0.7em' }}>● STALE</span>}
      </div>
    </div>
  );
}
