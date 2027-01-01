// Public results recap (FL-5): one shareable page per finished event.
// Built only from the public leaderboard and sponsors APIs, so it shows the
// same data the live leaderboard does and nothing more. Nothing is sent from
// here; organizers copy the link and send it however they like.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api';
import { formatEventDate } from '../lib/leaderboard';
import { fmtToPar } from '../lib/format';
import { standings, podium, gameWinners, byPoints, totalText, missedNote, noPlaceNote } from '../lib/recap';
import SideResult from '../components/SideResult.jsx';
import { gameName, boardText, boardHead, sideLines } from '../lib/gameView.js';
import { useLivePoll } from '../hooks/useLivePoll';
import StartFreeLine from '../components/StartFreeLine.jsx';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact';
import HoleStats from '../components/HoleStats';
import { referralHref } from '../lib/referral';
import '../styles/results.css';
import { useNoindex } from '../hooks/useNoindex';
import { FreeExpired, FreeKeptLine, FreeHeldLine } from '../components/FreeRetention';
import LegalLinks from '../components/LegalLinks.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';

function scoreText(team, rankBy) {
  if (team.holes_completed === 0) return '–';
  if (byPoints(rankBy)) return boardText(rankBy, team);
  if (rankBy === 'net' && team.net_to_par != null) return `${fmtToPar(team.net_to_par)} net`;
  return fmtToPar(team.to_par);
}

export default function ResultsRecap() {
  const { orgSlug, eventSlug } = useParams();
  useNoindex(true);
  const fetcher = useCallback(() => api.getLeaderboard(orgSlug, eventSlug), [orgSlug, eventSlug]);
  // Finished events never change, so stop polling; before that, check every
  // 10 s so an organizer who opens it right after finishing sees the final
  // board within one check (the board reply is edge-cached for 5 s).
  // One more look 6 s after the first final one: a score the organizer just
  // fixed can still be missing from the copy the first look got (FL-108).
  const final = useRef(0);
  const { data, error, loading, refresh } = useLivePoll(fetcher, {
    intervalMs: (d) => {
      if (d?.event?.status !== 'completed') return 10000;
      final.current ||= Date.now();
      return Date.now() - final.current < 6000 ? 6000 : 24 * 60 * 60 * 1000;
    },
  });

  const [sponsors, setSponsors] = useState([]);
  useEffect(() => {
    let alive = true;
    api.getPublicSponsors(orgSlug, eventSlug)
      .then((list) => { if (alive && Array.isArray(list)) setSponsors(list); })
      .catch(() => {});
    return () => { alive = false; };
  }, [orgSlug, eventSlug]);

  usePageTitle(data?.event?.name ? `${data.event.name} results` : 'Results');

  if (loading) return <div className="page-shell"><div className="loading">Loading results...</div></div>;
  if (error && !data && error.expired) return <FreeExpired />;
  if (error && !data) {
    const missing = error.status === 404;
    return (
      <div className="page-shell">
        <div className="card">
          <p style={{ margin: 0 }}>{missing ? "We couldn't find this event. Check the link with your organizer." : "The results didn't load. Check your connection and try again."}</p>
          <p style={{ margin: '0.75rem 0 0' }}>
            {missing ? <Link to="/">Go to Fairways Live</Link> : <button type="button" className="btn btn-secondary" onClick={refresh}>Try again</button>}
          </p>
        </div>
      </div>
    );
  }
  if (!data) return null;

  const { event, org, branding, hidden, game_results } = data;
  const brandColor = branding?.brand_color || null;
  const brandLogo = branding?.logo_url || null;
  const enabledGames = event.enabled_games || [];
  const rankBy = event.rank_by || (enabledGames.includes('jeff_martin') ? 'jeff_martin' : 'gross');
  const done = event.status === 'completed';
  const lbPath = `/o/${orgSlug}/e/${eventSlug}`;

  const header = (
    <div className="rr-header">
      {brandLogo && <img src={brandLogo} alt="" className="rr-logo" referrerPolicy="no-referrer" />}
      {org && <div className="rr-org" style={brandColor ? { color: brandColor } : undefined}>{org.name}</div>}
      <h1 className="rr-title" style={brandColor ? { color: brandColor } : undefined}>{event.name}</h1>
      <div className="rr-meta">
        {event.date && <span>{formatEventDate(event.date)}</span>}
        {done && <span className="badge badge-completed">FINAL RESULTS</span>}
      </div>
    </div>
  );

  if (hidden || !done) {
    return (
      <div className="page-shell rr-page">
        {header}
        <div className="card rr-waiting">
          <p>Results will be posted when the round is finished.</p>
          {!hidden && <p><Link to={lbPath}>See the live leaderboard</Link></p>}
        </div>
        <RecapFooter orgSlug={orgSlug} group={!!data?.org?.group} />
      </div>
    );
  }

  const rows = standings(data.teams || [], { holes: event.holes, rankBy });
  const top = podium(rows);
  const winners = gameWinners(game_results, { showSideGames: event.show_side_games !== false, rankBy });
  const combined = data.combined && Array.isArray(data.rounds) && data.rounds.length > 1 ? data.combined : null;
  const comboPoints = combined && byPoints(combined.rank_by);

  return (
    <div className="page-shell rr-page">
      {header}
      {event.free_held_until && <FreeHeldLine until={event.free_held_until} />}
      {event.free_expires_at && <FreeKeptLine expiresAt={event.free_expires_at} />}

      <div className="rr-actions no-print">
        <button type="button" className="btn btn-secondary" onClick={() => window.print()}>Print / Save as PDF</button>
      </div>

      {combined && (combined.rows || []).length > 0 && (
        <section className="card rr-section">
          <h2>All rounds</h2>
          <table className="rr-table">
            <thead><tr><th>Pos</th><th>Team</th><th className="rr-num">Total</th></tr></thead>
            <tbody>
              {combined.rows.map((r, i) => {
                const tied = r.position != null && combined.rows.some((o, j) => j !== i && o.position === r.position);
                return (
                  <tr key={r.team_name}>
                    <td>{r.position == null ? '–' : `${tied ? 'T' : ''}${r.position}`}</td>
                    <td>{r.team_name}</td>
                    <td className="rr-num">{r.holes_completed ? (comboPoints ? totalText(combined.rank_by, r.total) : fmtToPar(r.total)) : '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {missedNote(combined.rows) && <p className="rr-muted">{missedNote(combined.rows)}</p>}
        </section>
      )}

      <SideResult results={game_results} game={rankBy} className="rr-side" />
      {top.length > 0 && !sideLines(game_results, rankBy).length && (
        <section className="rr-podium" aria-label="Top finishers">
          {top.map(({ team, label, place }) => (
            <div key={team.id} className={`rr-podium-spot rr-place-${place}`}>
              <div className="rr-podium-place">{label}</div>
              <div className="rr-podium-team">{team.team_name}</div>
              <div className="rr-podium-score">{scoreText(team, rankBy)}</div>
            </div>
          ))}
        </section>
      )}

      <section className="card rr-section">
        <h2>{combined ? 'This round' : 'Final standings'}</h2>
        {rows.length === 0 ? <p className="rr-muted">No scores were posted.</p> : (
          <table className="rr-table">
            <thead><tr><th>Pos</th><th>Team</th><th className="rr-num">{rankBy === 'net' ? 'Net' : byPoints(rankBy) ? boardHead(rankBy) : 'To par'}</th></tr></thead>
            <tbody>
              {rows.map(({ team, label }) => (
                <tr key={team.id}>
                  <td>{label}</td>
                  <td>{team.team_name}{team.flight ? <span className="rr-flight"> · Flight {team.flight}</span> : null}</td>
                  <td className={`rr-num${team.side_text ? ' rr-words' : ''}`}>{scoreText(team, rankBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {noPlaceNote(data.teams) && <p className="rr-muted">{noPlaceNote(data.teams)}</p>}
      </section>

      {winners.length > 0 && (
        <section className="card rr-section">
          <h2>Side game winners</h2>
          <ul className="rr-winners">
            {winners.map((w) => (
              <li key={`${w.game}${w.part || ''}`}><strong>{gameName(w.game)}{w.part ? `, ${w.part}` : ''}:</strong> {w.line || (w.text === 'halved' ? 'halved' : `${w.winners.join(', ')} (${w.text})`)}</li>
            ))}
          </ul>
        </section>
      )}

      {data.hole_stats && data.hole_stats.holes?.length > 0 && (
        <section className="card rr-section">
          <h2>How the course played</h2>
          <HoleStats stats={data.hole_stats} />
        </section>
      )}

      {sponsors.length > 0 && (
        <section className="rr-section rr-sponsors-wrap">
          <h2>Thank you to our sponsors</h2>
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
                ? <a key={sp.id} className="lb-sponsor" href={href} target="_blank" rel="noopener noreferrer sponsored">{inner}</a>
                : <div key={sp.id} className="lb-sponsor">{inner}</div>;
            })}
          </div>
        </section>
      )}

      <RecapFooter orgSlug={orgSlug} group={!!data?.org?.group} />
    </div>
  );
}

function RecapFooter({ orgSlug, group = false }) {
  return (
    <div className="rr-footer">
      <StartFreeLine show={group} />
      <a href={referralHref(orgSlug, group ? 'grp' : 'recap')}>Live scoring by Fairways Live</a>
      <LegalLinks />
      <div className="rr-takedown">Organizer: want this event taken down? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a></div>
    </div>
  );
}
