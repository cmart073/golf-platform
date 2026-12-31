import { AREA, AREA_NAME, OWNER_AREA } from '../area.js';
import React from 'react';
import { useParams, Link } from 'react-router-dom';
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
import { useEvent, readEvent, staleWords } from '../components/event/useEvent.js';
import '../styles/wizard-v3.css';

/* ── Main Page ──
   FL-11: the cards on this screen live in src/components/event/. This file keeps the
   route, data loading, live refresh, toast, the shared game settings and the card order. */

export default function EventDetail() {
  const { eventId } = useParams();
  const page = useEvent(eventId);
  const { data, loading, error, stale, toast, showToast, load, origin, gameResults, tally, enabledGames, settings } = page;

  if (loading) return <div className="page-shell"><div className="loading">Loading...</div></div>;
  if (error) return <div className="page-shell"><div className="card" style={{ color: 'var(--red-500)' }}>{error}</div></div>;
  if (!data) return null;

  const {
    event, holes, teams, sponsors, org, plan, playerLimit, playerCount, totalPar, lbVisible, publicBase,
    teamsSubmitted, readiness, readyErrors, teamsWithAllHoles,
  } = readEvent(data, page);

  return (
    <div className="page-shell">
      <div className="breadcrumb">
        <Link to={AREA}>{AREA_NAME}</Link> / <Link to={`${AREA}/org/${event.org_id}`}>{org?.name || 'Organization'}</Link> / Event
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

      {stale && <div className="plan-strip over" role="status"><b>{staleWords(stale).title}</b><span>{staleWords(stale).text}</span></div>}

      {plan && plan.group && (
        <div className={`plan-strip${playerLimit != null && playerCount > playerLimit ? ' over' : ''}`}>
          <span className="plan-chip">{plan.name}</span>
          {playerLimit != null ? (
            <span>
              {playerCount} of {playerLimit} players
              {playerCount > playerLimit && (OWNER_AREA ? ' · over the plan limit (you can go past it as the owner)' : ' · over the plan limit')}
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
      {event.status === 'completed' && (OWNER_AREA || plan?.features?.rematch) && <RematchCard event={event} />}

      {org && <EmbedCard orgSlug={org.slug} eventSlug={event.slug} />}

      <EventControlsCard eventId={eventId} event={event} orgName={org?.name || ''} readiness={readiness} readyErrors={readyErrors}
        lbVisible={lbVisible} publicBase={publicBase} origin={origin} onUpdate={load} showToast={showToast} />

      <RoundsCard key={eventId} eventId={eventId} onToast={showToast} />

      <GameSettingsCard eventId={eventId} event={event} teams={teams} gameResults={gameResults} tally={tally}
        onUpdate={load} showToast={showToast}
        {...settings} />

      <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
        <EventRules enabledGames={enabledGames} presetId={event.format_preset} skinsCarryover={settings.skinsCarryover} title="📖 Rules for this event" intro="Players see these rules on their score page and on the leaderboard." />
      </div>

      <HoleSetupCard eventId={eventId} event={event} holes={holes} totalPar={totalPar}
        onUpdate={load} showToast={showToast} />

      {/* Jeff Martin admin panel — only when enabled */}
      {enabledGames.includes('jeff_martin') && (
        <JeffMartinAdminPanel eventId={eventId} holes={holes} showToast={showToast} />
      )}

      {/* Sponsors */}
      <SponsorSection eventId={eventId} sponsors={sponsors} onUpdate={load}
        locked={!OWNER_AREA && plan && !plan.features?.sponsors} planName={plan?.name}
        holeCount={Number(event?.holes) || 18} orgId={event.org_id || null} orgName={org?.name || ''} />
      <SponsorExposureCard eventId={eventId} sponsorCount={(sponsors || []).length} plan={plan} />

      <TeamsCard eventId={eventId} event={event} orgName={org?.name || ''} teams={teams} holes={holes} plan={plan}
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
