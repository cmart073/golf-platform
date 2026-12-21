import React, { useState, useEffect, useRef, useCallback } from 'react';
import PoweredBy from '../components/PoweredBy';
import StartFreeLine from '../components/StartFreeLine.jsx';
import { positionLabels, formatEventDate } from '../lib/leaderboard';
import { fmtToPar, matchPlayText } from '../lib/format';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api';
import { sendView } from '../lib/viewBeacon';
import { EventRules } from '../components/GameGuide';
import AnnouncementBanner from '../components/AnnouncementBanner';
import HighlightTicker from '../components/HighlightTicker';
import '../styles/leaderboard-flights.css';
import { useLivePoll, formatRelativeAgo, eventPollMs } from '../hooks/useLivePoll';
import { useNoindex, isFreeGroupSlug } from '../hooks/useNoindex';
import { FreeExpired, FreeKeptLine, FreeHeldLine } from '../components/FreeRetention';
import { usePageTitle } from '../lib/usePageTitle.js';

const formatToPar = fmtToPar;

function CombinedTable({ combined, rounds }) {
  const byPoints = combined.rank_by === 'stableford' || combined.rank_by === 'jeff_martin';
  const fmt = (v) => (v == null ? '–' : byPoints ? v : formatToPar(v));
  const rows = combined.rows || [];
  if (rows.length === 0) return <div className="card empty-state">No scores yet in any round.</div>;
  return (
    <div className="lb-table-wrap">
      <div className="lb-mode-tag">
        Total of all rounds{byPoints ? ' (points)' : combined.rank_by === 'net' ? ' (net)' : ''}. Teams with the same name add together.
      </div>
      <table className="lb-table">
        <thead>
          <tr>
            <th style={{ width: 50 }}>Pos</th>
            <th>Team</th>
            {rounds.map(r => <th key={r.round_number} style={{ width: 56, textAlign: 'center' }}>R{r.round_number}</th>)}
            <th style={{ width: 70, textAlign: 'center' }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const tied = row.position != null && rows.some((o, j) => j !== i && o.position === row.position);
            return (
              <tr key={row.team_name} className="lb-row">
                <td>{row.position == null ? '–' : `${tied ? 'T' : ''}${row.position}`}</td>
                <td><div className="lb-team-name">{row.team_name}</div></td>
                {rounds.map(r => (
                  <td key={r.round_number} style={{ textAlign: 'center', color: 'var(--slate-600)' }}>{fmt(row.by_round[r.round_number])}</td>
                ))}
                <td className="lb-to-par" style={{ textAlign: 'center', fontWeight: 700 }}>{row.holes_completed ? fmt(row.total) : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function gameLabel(key) {
  const labels = {
    stroke_play: 'Stroke Play',
    match_play: 'Match Play',
    skins: 'Skins',
    net_skins: 'Net Skins',
    stableford: '⭐ Stableford',
    nine_points: 'Nine Points',
    nassau: 'Nassau',
    wolf: 'Wolf',
    bingo_bango_bongo: 'Bingo Bango Bongo',
    jeff_martin: '🎖️ Jeff Martin',
  };
  return labels[key] ?? key.replaceAll('_', ' ');
}

function fmtPar(n) { return n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`; }

function gameStat(game, row) {
  if (game === 'stroke_play') {
    if (!row.holes_scored) return 'No scores yet';
    // Older results without to-par fields fall back to the stroke total.
    if (row.net_to_par == null) return `${row.net_strokes} strokes`;
    const hcp = Number(row.handicap_strokes) || 0;
    return hcp ? `${fmtPar(row.net_to_par)} net (${fmtPar(row.gross_to_par)} gross)` : fmtPar(row.net_to_par);
  }
  if (game === 'match_play') return matchPlayText(row.points);
  if (game === 'skins' || game === 'net_skins') return `${row.skins_won} skin${row.skins_won !== 1 ? 's' : ''}`;
  if (game === 'stableford' || game === 'nine_points' || game === 'nassau' || game === 'wolf') return `${row.points} pts`;
  if (game === 'bingo_bango_bongo') return `${row.points} pts`;
  if (game === 'jeff_martin') return `${row.points} pts`;
  return row.net_strokes ?? row.points ?? row.skins_won;
}

// Places for a side game's list. Before anyone scores, or for a team with no
// holes in, there is no place yet (a dash). Teams with the same result share
// a place, shown with a T, the same way the main board does it.
function sideGamePlaces(game, rows, anyScores) {
  const stats = rows.map((r) => gameStat(game, r));
  const out = [];
  rows.forEach((row, i) => {
    const unscored = !anyScores || (game === 'stroke_play' && !row.holes_scored);
    let place = '–';
    if (!unscored) {
      const firstSame = stats.indexOf(stats[i]);
      const n = firstSame + 1;
      const tied = stats.filter((x) => x === stats[i]).length > 1;
      place = `${tied ? 'T' : ''}${n}.`;
    }
    out.push({ row, place });
  });
  return out;
}

// Side-game rows to list. Nassau shows its overall match and Wolf its
// standings; detail and press entries are not team rows.
function sideGameRows(game, data) {
  if (game === 'nassau') return Array.isArray(data?.overall) ? data.overall : [];
  if (game === 'wolf') return Array.isArray(data?.standings) ? data.standings : [];
  if (!Array.isArray(data)) return [];
  return data.filter((r) => r && r.team_id);
}

function RankBadge({ rank, label }) {
  const colors = {
    1: { bg: '#fef3c7', color: '#92400e', border: '#fbbf24' },
    2: { bg: '#f1f5f9', color: '#475569', border: '#94a3b8' },
    3: { bg: '#fff7ed', color: '#9a3412', border: '#fb923c' },
  };
  const style = colors[rank] || { bg: 'transparent', color: 'var(--slate-600)', border: 'transparent' };
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      minWidth: 32, height: 32, padding: '0 4px', borderRadius: 16, fontSize: '0.85rem', fontWeight: 700,
      background: style.bg, color: style.color, border: `2px solid ${style.border}`,
    }}>{label ?? rank}</span>
  );
}

export default function Leaderboard() {
  const { orgSlug, eventSlug } = useParams();
  useNoindex(isFreeGroupSlug(orgSlug));
  const [recentlyUpdated, setRecentlyUpdated] = useState(new Set());
  const [flight, setFlight] = useState('all');
  const [view, setView] = useState('round');
  const prevTeamsRef = useRef(null);

  const fetcher = useCallback(async () => {
    const d = await api.getLeaderboard(orgSlug, eventSlug);
    if (prevTeamsRef.current) {
      const prevMap = {};
      prevTeamsRef.current.forEach(t => { prevMap[t.id] = t; });
      const updated = new Set();
      d.teams.forEach(t => {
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
    prevTeamsRef.current = d.teams;
    return d;
  }, [orgSlug, eventSlug]);

  const { data, error, loading, lastSuccessAt, isStale, isOffline, refresh } = useLivePoll(fetcher, { intervalMs: (d) => eventPollMs(d?.event?.status) });
  usePageTitle(data?.event?.name ? `${data.event.name} · Live leaderboard` : 'Live leaderboard');

  // Sponsor strip (FL-1): fetched once per page load; failures show nothing.
  const [sponsors, setSponsors] = useState([]);
  useEffect(() => {
    let alive = true;
    api.getPublicSponsors(orgSlug, eventSlug)
      .then((list) => { if (alive && Array.isArray(list)) setSponsors(list); })
      .catch(() => {});
    return () => { alive = false; };
  }, [orgSlug, eventSlug]);

  // Sponsor exposure count (FL-32): once per device per hour, live or finished only.
  const viewStatus = data?.event?.status;
  useEffect(() => {
    if (viewStatus === 'live' || viewStatus === 'completed') sendView(orgSlug, eventSlug, 'leaderboard');
  }, [orgSlug, eventSlug, viewStatus]);

  if (loading) return <div className="page-shell"><div className="loading">Loading leaderboard...</div></div>;
  if (error && !data && error.expired) return <FreeExpired />;
  if (error && !data) {
    const missing = error.status === 404;
    return (
      <div className="page-shell">
        <div className="card">
          <p style={{ margin: 0, color: missing ? undefined : 'var(--red-500)' }}>
            {missing ? "We couldn't find this event. Check the link with your organizer." : "The leaderboard didn't load. Check your connection and try again."}
          </p>
          <p style={{ margin: '0.75rem 0 0' }}>
            {missing ? <Link to="/">Go to Fairways Live</Link> : <button type="button" className="btn btn-secondary" onClick={refresh}>Try again</button>}
          </p>
        </div>
      </div>
    );
  }
  if (!data) return null;

  const { event, totals, hidden, org, game_results, branding } = data;
  const allTeams = data.teams || [];
  // Flights: when teams have a flight, viewers can see one flight at a time.
  const flights = [...new Set(allTeams.map(t => t.flight).filter(Boolean))].sort();
  const activeFlight = flights.includes(flight) ? flight : 'all';
  const teams = activeFlight === 'all' ? allTeams : allTeams.filter(t => t.flight === activeFlight);
  const isLive = event.status === 'live';
  const isCompleted = event.status === 'completed';
  const isWeeklyMatch = event.event_type === 'weekly_match';
  const enabledGames = event.enabled_games || [];
  // Older cached payloads have no rank_by; Jeff Martin events still rank by points.
  const rankBy = event.rank_by || (enabledGames.includes('jeff_martin') ? 'jeff_martin' : 'gross');
  const hasGameResults = game_results && Object.keys(game_results).length > 0;
  const showSideGames = event.show_side_games !== false;
  const brandColor = branding?.brand_color || null;
  const brandLogo = branding?.logo_url || null;
  // Projected total means nothing once every team is in, so drop the column.
  const anyScores = allTeams.some(t => t.holes_completed > 0);
  const allFinished = allTeams.length > 0 && allTeams.every(t => t.holes_completed >= event.holes);
  const showProj = !isCompleted && !allFinished;
  const byPoints = rankBy === 'jeff_martin' || rankBy === 'stableford';
  const isNet = rankBy === 'net';
  const positions = positionLabels(teams, {
    holes: event.holes,
    scoreOf: rankBy === 'jeff_martin' ? (t => t.jm_points ?? 0)
      : rankBy === 'stableford' ? (t => t.sf_points ?? 0)
      : isNet ? (t => t.net_to_par) : (t => t.to_par),
    cardOff: !byPoints,
  });
  // Inline `--brand-color` so existing CSS that already uses var(--green-800,
  // …) can be redirected per-event without a global stylesheet change.
  const brandStyle = brandColor ? { '--brand-color': brandColor } : undefined;
  // Multi-day events: one chip for each round, and one for the total.
  const rounds = Array.isArray(data.rounds) && data.rounds.length > 1 ? data.rounds : null;
  const showTotal = !!rounds && view === 'total' && !!data.combined;

  return (
    <div className="page-shell" style={{ maxWidth: 800, ...brandStyle }}>
      <div className="lb-header">
        {brandLogo && <img src={brandLogo} alt="" style={{ maxHeight: 64, marginBottom: '0.5rem' }} />}
        {org && <div className="lb-org" style={brandColor ? { color: brandColor } : undefined}>{org.name}</div>}
        <h1 className="lb-title" style={brandColor ? { color: brandColor } : undefined}>{event.name}</h1>
        <div className="lb-meta">
          {event.date && <span>{formatEventDate(event.date)}</span>}
          <span>Par {totals.total_par}</span>
          <span>{event.holes} holes</span>
          {isWeeklyMatch && <span className="badge badge-draft" style={{ fontSize: '0.7rem' }}>Weekly Match</span>}
          {isLive && <span className="badge badge-live" style={{ fontSize: '0.7rem' }}>● LIVE</span>}
          {isCompleted && <span className="badge badge-completed">FINAL RESULTS</span>}
        </div>
        {isCompleted && !hidden && (
          <a className="results-link" href={`/o/${orgSlug}/e/${eventSlug}/results`}>See final results</a>
        )}
      </div>

      {!hidden && !showTotal && <HighlightTicker highlights={data.highlights} variant="strip" completed={isCompleted} />}
      <AnnouncementBanner variant="board" announcement={event.announcement} />
      {event.free_held_until && <FreeHeldLine until={event.free_held_until} />}
      {event.free_expires_at && <FreeKeptLine expiresAt={event.free_expires_at} />}

      {rounds && (
        <div className="lb-flights" role="tablist" aria-label="Rounds">
          {rounds.map(r => r.current ? (
            <button key={r.slug} type="button" role="tab" aria-selected={!showTotal}
              className={`lb-flight-chip ${!showTotal ? 'active' : ''}`} onClick={() => setView('round')}>
              Round {r.round_number}
            </button>
          ) : (
            <a key={r.slug} role="tab" aria-selected="false" className="lb-flight-chip"
              href={`/o/${orgSlug}/e/${r.slug}`} style={{ textDecoration: 'none' }}>
              Round {r.round_number}
            </a>
          ))}
          {data.combined && (
            <button type="button" role="tab" aria-selected={showTotal}
              className={`lb-flight-chip ${showTotal ? 'active' : ''}`} onClick={() => setView('total')}>
              Total
            </button>
          )}
        </div>
      )}

      {showTotal ? (
        <CombinedTable combined={data.combined} rounds={rounds} />
      ) : hidden ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>🏌️</div>
          <h2 style={{ color: 'var(--slate-600)', marginBottom: '0.5rem' }}>Leaderboard Hidden</h2>
          <p style={{ color: 'var(--slate-400)' }}>The leaderboard will be revealed soon. Stay tuned!</p>
        </div>
      ) : allTeams.length === 0 ? (
        <div className="card empty-state">No teams have entered scores yet.</div>
      ) : (
        <>
          {/* Stroke play / main leaderboard */}
          {flights.length > 0 && (
            <div className="lb-flights" role="tablist" aria-label="Flights">
              {['all', ...flights].map(f => (
                <button key={f} type="button" role="tab" aria-selected={activeFlight === f}
                  className={`lb-flight-chip ${activeFlight === f ? 'active' : ''}`}
                  onClick={() => setFlight(f)}>
                  {f === 'all' ? 'All' : `Flight ${f}`}
                </button>
              ))}
            </div>
          )}
          <div className="lb-table-wrap">
            {rankBy === 'jeff_martin' && (
              <div className="lb-mode-tag">🎖️ Ranked by Jeff Martin points (Modified Stableford)</div>
            )}
            {rankBy === 'stableford' && (
              <div className="lb-mode-tag">⭐ Ranked by Stableford points{event.use_handicaps ? ' (net)' : ''}</div>
            )}
            {isNet && (
              <div className="lb-mode-tag">Ranked by net score. Gross is in grey.</div>
            )}
            <table className="lb-table">
              <thead>
                <tr>
                  <th style={{ width: 50 }}>Pos</th>
                  <th>Team</th>
                  {byPoints && <th style={{ width: 70, textAlign: 'center' }}>Pts</th>}
                  <th style={{ width: 80, textAlign: 'center' }}>{isNet ? 'Net' : 'To Par'}</th>
                  <th style={{ width: 70, textAlign: 'center' }}>Thru</th>
                  {showProj && <th style={{ width: 70, textAlign: 'center' }}>Proj</th>}
                </tr>
              </thead>
              <tbody>
                {teams.map((team, i) => {
                  const { place: rank, label: rankLabel } = positions[i];
                  const isUpdated = recentlyUpdated.has(team.id);
                  return (
                    <tr key={team.id} className={`lb-row ${isUpdated ? 'lb-row-updated' : ''}`}>
                      <td><RankBadge rank={rank} label={rankLabel} /></td>
                      <td>
                        <div className="lb-team-name">
                          {team.team_name}
                          {team.flight && activeFlight === 'all' && <span className="lb-flight-tag">{team.flight}</span>}
                          {team.submitted && <span className="lb-submitted-icon" title="Scores submitted">✓</span>}
                        </div>
                        {team.last_updated && (
                          <div className="lb-team-updated">
                            {new Date(team.last_updated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                          </div>
                        )}
                      </td>
                      {rankBy === 'stableford' && (
                        <td className="lb-jm-pts"><span className="lb-jm-pts-val">{team.sf_points ?? 0}</span></td>
                      )}
                      {rankBy === 'jeff_martin' && (
                        <td className="lb-jm-pts">
                          <span className="lb-jm-pts-val">{team.jm_points ?? 0}</span>
                          {team.jm_your_hole_count > 0 && (
                            <span className="lb-jm-yh" title={`${team.jm_your_hole_count} your-hole bonus${team.jm_your_hole_count === 1 ? '' : 'es'}`}>
                              ●{team.jm_your_hole_count}
                            </span>
                          )}
                        </td>
                      )}
                      <td className="lb-to-par">
                        {team.holes_completed === 0 ? (
                          <span className="lb-to-par-val even">–</span>
                        ) : isNet && team.net_to_par != null ? (
                          <>
                            <span className={`lb-to-par-val ${team.net_to_par < 0 ? 'under' : team.net_to_par > 0 ? 'over' : 'even'}`}>
                              {formatToPar(team.net_to_par)}
                            </span>
                            <div className="lb-gross-sub">{formatToPar(team.to_par)}{team.handicap ? ` · hcp ${team.handicap}` : ''}</div>
                          </>
                        ) : (
                          <span className={`lb-to-par-val ${team.to_par < 0 ? 'under' : team.to_par > 0 ? 'over' : 'even'}`}>
                            {formatToPar(team.to_par)}
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center', color: 'var(--slate-500)', fontSize: '0.9rem' }}>
                        {team.holes_completed === event.holes ? (
                          <span style={{ color: 'var(--green-700)', fontWeight: 600 }}>F</span>
                        ) : team.holes_completed === 0 ? '–' : team.holes_completed}
                      </td>
                      {showProj && (
                        <td style={{ textAlign: 'center', color: 'var(--slate-400)', fontSize: '0.85rem' }}>
                          {team.holes_completed === 0 ? '–' : team.projected_total}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {lastSuccessAt && (
            <div className="lb-footer" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <span>Updated {formatRelativeAgo(lastSuccessAt)}</span>
              {isLive && !isStale && !isOffline && <span style={{ color: 'var(--slate-500)' }}>· auto-refreshing</span>}
              {isOffline && <span style={{ color: 'var(--red-600)' }}>· offline — paused</span>}
              {isStale && !isOffline && (
                <span style={{ color: 'var(--amber-600, #d97706)' }}>· data may be stale</span>
              )}
              <button className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={refresh}>↻ Refresh</button>
            </div>
          )}

          {/* Side game results — controlled by leaderboard_show_side_games event setting */}
          {hasGameResults && showSideGames && (
            <div style={{ marginTop: '1.5rem' }}>
              <h2 style={{ fontFamily: 'var(--font-display)', color: 'var(--green-900)', marginBottom: '0.75rem', fontSize: '1.4rem' }}>
                🎮 Side Games
              </h2>
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                {Object.entries(game_results)
                  .map(([game, data]) => [game, sideGameRows(game, data)])
                  .filter(([game, rows]) => rows.length > 0 && !(game === 'stableford' && rankBy === 'stableford'))
                  .map(([game, rows]) => (
                  <div className="card" key={game} style={{ padding: '0.75rem 1rem' }}>
                    <div style={{ fontWeight: 700, marginBottom: '0.5rem', color: 'var(--green-800)', fontSize: '0.95rem' }}>
                      {gameLabel(game)}
                    </div>
                    {sideGamePlaces(game, rows, anyScores).map(({ row: r, place }, i) => (
                      <div key={r.team_id} style={{
                        display: 'flex', justifyContent: 'space-between',
                        fontSize: '0.9rem', padding: '0.2rem 0',
                        borderBottom: i < rows.length - 1 ? '1px solid var(--slate-100)' : 'none',
                      }}>
                        <span>
                          <span style={{ fontWeight: 600, color: 'var(--slate-500)', marginRight: '0.5rem' }}>{place}</span>
                          {r.team_name}
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--green-800)' }}>{anyScores ? gameStat(game, r) : 'No scores yet'}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          <EventRules enabledGames={event.enabled_games} presetId={event.format_preset} skinsCarryover={event.skins_carryover !== false} title="How to play" />
        </>
      )}

      {sponsors.length > 0 && (
        <div className="lb-sponsors" aria-label="Sponsors">
          {sponsors.map((sp) => {
            const caption = [sp.hole_number ? `Hole ${sp.hole_number}` : null, sp.name].filter(Boolean).join(' · ');
            const href = typeof sp.link_url === 'string' && sp.link_url.startsWith('https://') ? sp.link_url : null;
            const inner = (
              <>
                <img src={sp.logo_url} alt={sp.name || 'Sponsor'} loading="lazy" referrerPolicy="no-referrer"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                {caption && <span>{caption}</span>}
              </>
            );
            return href
              ? <a key={sp.id} className="lb-sponsor" href={href} target="_blank" rel="noopener noreferrer">{inner}</a>
              : <div key={sp.id} className="lb-sponsor">{inner}</div>;
          })}
        </div>
      )}

      <StartFreeLine show={!!data?.org?.group} />
      <PoweredBy orgSlug={orgSlug} via={data?.org?.group ? 'grp' : 'lb'} />
    </div>
  );
}
