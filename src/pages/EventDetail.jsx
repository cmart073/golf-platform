import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api';
import { EventRules } from '../components/GameGuide';
import RoundsCard from '../components/RoundsCard';
import ShareResults from '../components/ShareResults';
import RematchCard from '../components/RematchCard';
import EmbedCard from '../components/EmbedCard';
import AnnouncementSection from '../components/AnnouncementSection';
import { StatusBadge } from '../components/event/format.jsx';
import SponsorSection from '../components/event/SponsorSection.jsx';
import SponsorExposureCard from '../components/event/SponsorExposureCard.jsx';
import JeffMartinAdminPanel from '../components/event/JeffMartinAdminPanel.jsx';
import EventControlsCard from '../components/event/EventControlsCard.jsx';
import GameSettingsCard from '../components/event/GameSettingsCard.jsx';
import HoleSetupCard from '../components/event/HoleSetupCard.jsx';
import TeamsCard from '../components/event/TeamsCard.jsx';
import PlayGroupsCard from '../components/event/PlayGroupsCard.jsx';
import DangerZone from '../components/event/DangerZone.jsx';
import { validateSetup } from '../../functions/_setup_checks.js';
import '../styles/wizard-v3.css';

/* ── Main Page ──
   FL-11: the cards on this screen live in src/components/event/. This file keeps the
   route, data loading, live refresh, toast, the shared game settings and the card order. */

export default function EventDetail() {
  const { eventId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [toast, setToast] = useState('');
  const [gameResults, setGameResults] = useState({});
  const [tally, setTally] = useState(null); // FL-21 read-only points tally
  const [eventType, setEventType] = useState('tournament');
  const [scoringMode, setScoringMode] = useState('distributed');
  const [scoringModeMeta, setScoringModeMeta] = useState({ inferred: 'distributed', canUseDistributed: true });
  const [enabledGames, setEnabledGames] = useState(['stroke_play']);
  const [jmShowMulligans, setJmShowMulligans] = useState(true);
  const [showSideGamesOnLb, setShowSideGamesOnLb] = useState(true);
  const [skinsCarryover, setSkinsCarryover] = useState(true); // FL-26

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
      setTally(g.tally || null);
      setSkinsCarryover(g.bet_config?.skins_carryover !== false);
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

  const saveGameSettings = async () => {
    try {
      await api.updateGameSettings(eventId, {
        // event_type stays in sync with scoring_mode for V1 read paths.
        event_type: scoringMode === 'single' ? 'weekly_match' : 'tournament',
        enabled_games: enabledGames,
        jm_show_mulligans: jmShowMulligans,
        leaderboard_show_side_games: showSideGamesOnLb,
        skins_carryover: skinsCarryover,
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

      <EventControlsCard eventId={eventId} event={event} orgName={org?.name || ''} readiness={readiness} readyErrors={readyErrors}
        lbVisible={lbVisible} publicBase={publicBase} origin={origin} onUpdate={load} showToast={showToast} />

      <RoundsCard key={eventId} eventId={eventId} onToast={showToast} />

      <GameSettingsCard eventId={eventId} event={event} teams={teams} gameResults={gameResults} tally={tally}
        onUpdate={load} showToast={showToast}
        scoringMode={scoringMode} setScoringMode={setScoringMode} scoringModeMeta={scoringModeMeta}
        enabledGames={enabledGames} toggleGame={toggleGame} hasBBB={hasBBB}
        jmShowMulligans={jmShowMulligans} setJmShowMulligans={setJmShowMulligans} owner={owner}
        showSideGamesOnLb={showSideGamesOnLb} setShowSideGamesOnLb={setShowSideGamesOnLb}
        skinsCarryover={skinsCarryover} setSkinsCarryover={setSkinsCarryover}
        saveGameSettings={saveGameSettings} />

      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <EventRules enabledGames={enabledGames} presetId={event.format_preset} skinsCarryover={skinsCarryover} title="📖 Rules for this event" intro="Players see these rules on their score page and on the leaderboard." />
      </div>

      <HoleSetupCard eventId={eventId} event={event} holes={holes} totalPar={totalPar}
        onUpdate={load} showToast={showToast} />

      {/* Jeff Martin admin panel — only when enabled */}
      {enabledGames.includes('jeff_martin') && (
        <JeffMartinAdminPanel eventId={eventId} holes={holes} showToast={showToast} />
      )}

      {/* Sponsors */}
      <SponsorSection eventId={eventId} sponsors={sponsors} onUpdate={load}
        locked={!owner && plan && !plan.features?.sponsors} planName={plan?.name}
        holeCount={Number(event?.holes) || 18} orgId={event.org_id || null} orgName={org?.name || ''} />
      <SponsorExposureCard eventId={eventId} sponsorCount={(sponsors || []).length} plan={plan} owner={owner} />

      <TeamsCard eventId={eventId} event={event} orgName={org?.name || ''} teams={teams} holes={holes} plan={plan} owner={owner}
        enabledGames={enabledGames} gameResults={gameResults} onUpdate={load} showToast={showToast} />
      {/* FL-50: groups with their own scorer links, single-scorer rounds only */}
      {(event.scoring_mode === 'single' || (!event.scoring_mode && event.event_type === 'weekly_match')) && (
        <PlayGroupsCard eventId={eventId} event={event} teams={teams} showToast={showToast} />
      )}

      <DangerZone eventId={eventId} event={event} showToast={showToast} />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
