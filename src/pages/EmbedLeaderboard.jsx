// Leaderboard embed (FL-20): a compact, read-only board that organizers put
// on their own website in an iframe. Only /embed/* may be framed (see
// public/_headers). No tokens, forms or cookies here; it reads the same
// public leaderboard API as the full page, so a hidden board stays hidden.
import React, { useCallback, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { useLivePoll } from '../hooks/useLivePoll';
import { embedRows, embedPollMs } from '../lib/embed';
import { referralHref } from '../lib/referral';
import SideResult from '../components/SideResult.jsx';
import '../styles/embed.css';
import { FreeExpired, FreeKeptLine, FreeHeldLine } from '../components/FreeRetention';
import { usePageTitle } from '../lib/usePageTitle.js';

function Credit({ orgSlug }) {
  return (
    <div className="emb-credit">
      <a href={referralHref(orgSlug, 'embed', 'https://fairwayslive.com')} target="_blank" rel="noopener">Live scoring by Fairways Live</a>
    </div>
  );
}

export default function EmbedLeaderboard() {
  const { orgSlug, eventSlug } = useParams();
  const fetcher = useCallback(() => api.getLeaderboard(orgSlug, eventSlug), [orgSlug, eventSlug]);
  const { data, error, loading } = useLivePoll(fetcher, { intervalMs: embedPollMs });

  useEffect(() => { document.documentElement.classList.add('emb-root'); }, []);
  usePageTitle(data?.event?.name ? `${data.event.name} · Live leaderboard` : 'Live leaderboard');

  let body;
  if (loading && !data) body = <p className="emb-note">Loading leaderboard...</p>;
  else if (error && !data && error.expired) body = <FreeExpired compact />;
  else if (error && !data) body = <p className="emb-note">{error.status === 404 ? 'Leaderboard not found.' : "The leaderboard didn't load. It will try again shortly."}</p>;
  else if (data?.hidden) body = <p className="emb-note">The leaderboard isn't public right now.</p>;
  else if (data) {
    const rows = embedRows(data);
    const full = `/o/${orgSlug}/e/${eventSlug}`;
    body = (
      <>
        <div className="emb-head">
          <span className="emb-title">{data.event.name}</span>
          {data.event.status === 'live' && <span className="emb-badge emb-live">Live</span>}
          {data.event.status === 'completed' && <span className="emb-badge">Final</span>}
        </div>
        <SideResult results={data.game_results} game={data.event.rank_by} className="emb-side" />
        {rows.length === 0 ? <p className="emb-note">No scores yet.</p> : (
          <table className="emb-table">
            <thead><tr><th>Pos</th><th>Team</th><th>Score</th><th>Thru</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.name}-${i}`}>
                  <td>{r.pos}</td>
                  <td><a href={full} target="_blank" rel="noopener">{r.name}</a></td>
                  <td className={r.words ? 'emb-words' : undefined}>{r.score}</td>
                  <td>{r.thru}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.event.free_held_until && <FreeHeldLine until={data.event.free_held_until} style={{ fontSize: '0.7rem' }} />}
        {data.event.free_expires_at && <FreeKeptLine expiresAt={data.event.free_expires_at} style={{ fontSize: '0.7rem' }} />}
      </>
    );
  }

  return <div className="emb-page">{body}<Credit orgSlug={orgSlug} /></div>;
}
