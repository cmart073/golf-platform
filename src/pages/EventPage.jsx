// FL-100: one event for the customer who runs it, in four tabs. The owner's
// area keeps the one-page version (EventDetail.jsx). Both use the same data
// and the same cards; the tab, the open team and the open setting are in the
// address, so Back, a reload and a shared link all work.
import React, { useEffect } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AREA, OWNER_AREA } from '../area.js';
import { api } from '../api';
import { useEvent, readEvent, staleWords, notSent } from '../components/event/useEvent.js';
import { showStartingHoles } from '../lib/startingHoles.js';
import { formatEventDate } from '../lib/leaderboard.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { useAsk } from '../eventpage/ui.jsx';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import Overview from '../eventpage/Overview.jsx';
import Teams from '../eventpage/Teams.jsx';
import Share from '../eventpage/Share.jsx';
import Settings from '../eventpage/Settings.jsx';
import '../styles/wizard-v3.css';
import '../scorecard/scorecard.css';
import '../eventpage/eventpage.css';

const TABS = { overview: Overview, teams: Teams, share: Share, settings: Settings };
const STATUS = { draft: 'Not open yet', live: 'Scoring is open', completed: 'Finished' };

export default function EventPage() {
  const { eventId } = useParams();
  const [params, setParams] = useSearchParams();
  const go = useNavigate();
  const page = useEvent(eventId);
  const { ask, asking } = useAsk();
  const { data, loading, error, stale, toast, showToast, load, sure } = page;
  // A panel that asks comes up under the thumb: a double tap must not answer it.
  useEffect(() => guardDoubleTaps(), []);
  usePageTitle(data?.event?.name || 'Event');

  if (loading) return <div className="page-shell"><div className="loading">Loading...</div></div>;
  if (error || !data) return <div className="page-shell"><div className="card" role="alert">{error || "We couldn't open this event."} <button type="button" className="btn btn-secondary btn-sm" onClick={load}>Try again</button></div></div>;

  const { event } = data;
  let savedGames = ['stroke_play'];
  try { const g = JSON.parse(event.enabled_games_json || '[]'); if (Array.isArray(g) && g.length) savedGames = g; } catch { /* stroke play, then */ }
  // What it warns about goes by the saved games, not by a box ticked under Settings.
  const read = readEvent(data, { ...page, enabledGames: savedGames });
  const { org, plan, teams, playerLimit, playerCount } = read;
  const single = event.scoring_mode === 'single' || (!event.scoring_mode && event.event_type === 'weekly_match');
  const solo = single && !(Number(event.team_size) > 1) && teams.every((t) => (t.players || []).length <= 1);
  const on = TABS[params.get('tab')] ? params.get('tab') : 'overview';
  const tab = (name, more = {}) => {
    const q = new URLSearchParams({ ...(name === 'overview' ? {} : { tab: name }), ...more }).toString();
    return `${AREA}/event/${eventId}${q ? `?${q}` : ''}`;
  };
  const setParam = (k, v) => setParams((q) => { const n = new URLSearchParams(q); if (v == null) n.delete(k); else n.set(k, v); return n; }, { replace: true });
  const setBoard = async (visible) => {
    try { await sure(() => api.setLeaderboardVisibility(eventId, visible), (d) => !!Number(d.event.leaderboard_visible) === visible); showToast(visible ? 'The leaderboard is showing' : 'The leaderboard is hidden'); await load(); }
    catch (e) { showToast(notSent(e)); }
  };
  const Body = TABS[on];
  const labels = [['overview', 'Overview'], ['teams', solo ? 'Players' : 'Teams'], ['share', 'Share'], ['settings', 'Settings']];
  const inTeam = on === 'teams' && teams.some((t) => t.id === params.get('team'));

  return (
    <div className="evp">
      <header className="ev-top">
        <Link className="ev-back" to={inTeam ? tab('teams') : `${AREA}/org/${event.org_id}`} aria-label={inTeam ? 'Back to all teams' : `Back to ${org?.name || 'your events'}`}>‹</Link>
        <div><h1>{event.name}</h1><p>{[formatEventDate(event.date), STATUS[event.status]].filter(Boolean).join(' · ')}</p></div>
      </header>
      <nav className="ev-tabs" aria-label="Event">
        {labels.map(([id, label]) => <Link key={id} to={tab(id)} className={id === on ? 'on' : undefined} aria-current={id === on ? 'page' : undefined}>{label}</Link>)}
      </nav>
      <main className="ev-body">
        {stale && <div className="ev-warn" role="status"><b>{staleWords(stale).title}</b><p>{staleWords(stale).text}</p></div>}
        {plan?.group && playerLimit != null && playerCount > playerLimit && <div className="ev-warn"><b>{playerCount} of {playerLimit} players</b><p>That's over the {plan.name} limit.</p></div>}
        <Body {...page} {...read} savedGames={savedGames} single={single} solo={solo} holesOn={showStartingHoles({ plan, owner: OWNER_AREA, event, teams })}
          tab={tab} params={params} setParam={setParam} go={go} ask={ask} setBoard={setBoard} />
        {plan?.group && <p className="ev-soft ev-plan">{plan.name}{playerLimit != null ? `, ${playerCount} of ${playerLimit} players` : `, ${playerCount} players`}</p>}
      </main>
      {asking}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
