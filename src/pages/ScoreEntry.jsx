import React, { useState, useEffect, useRef } from 'react';
import { EventRules } from '../components/GameGuide';
import { useParams, Link } from 'react-router-dom';
import HoleSponsor from '../components/HoleSponsor';
import AnnouncementBanner from '../components/AnnouncementBanner';
import DayOfCard from '../components/DayOfCard';
import { api } from '../api';
import { sendView } from '../lib/viewBeacon';
import { useCard, useDrafts, useSaving, onTyped, savedNote, holdsNote, overruledNote, NEWS_MS } from '../offline/useCard';
import { holeCell, playerCell, yourHoleCell } from '../offline/card.js';
import { NoSignal, KeptOnPhone, StaleNote, WaitingLegend } from '../components/CardStates';
import { teamScoreFromPlayers } from '../../functions/_setup_checks.js';
import SyncStatusPill from '../components/SyncStatusPill';
import '../styles/best-ball.css';
import LegalLinks from '../components/LegalLinks.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';

function ScoreDiff({ strokes, par }) {
  const diff = strokes - par;
  if (diff < 0) return <span className="score-diff under">{diff}</span>;
  if (diff > 0) return <span className="score-diff over">+{diff}</span>;
  return <span className="score-diff even">E</span>;
}

// Modified Stableford table used by Jeff Martin. Kept in sync with
// functions/_game_scoring.js::stablefordPoints.
function stablefordPoints(diff) {
  if (diff >= 2) return 0;
  if (diff === 1) return 1;
  if (diff === 0) return 2;
  if (diff === -1) return 3;
  if (diff === -2) return 4;
  if (diff === -3) return 5;
  return 6;
}

function formatToPar(val) {
  if (val === 0) return 'E';
  return val > 0 ? `+${val}` : `${val}`;
}

// Returns ordered array of hole numbers starting from startingHole.
// getHoleOrder(7, 18) → [7,8,9,10,11,12,13,14,15,16,17,18,1,2,3,4,5,6]
function getHoleOrder(startingHole, totalHoles) {
  const order = [];
  for (let i = 0; i < totalHoles; i++) {
    order.push(((startingHole - 1 + i) % totalHoles) + 1);
  }
  return order;
}

/* ── Mini Leaderboard ── */
function MiniLeaderboard({ lbData, expanded, onToggle, showSideGames, myTeamId }) {
  if (!lbData) return null;
  // API returns 'teams' (not 'leaderboard'), to_par and holes_completed per row
  const { teams = [], game_results = {}, event } = lbData;
  if (teams.length === 0) return null;

  const top3 = teams.slice(0, 3);
  const rest = teams.slice(3);
  const hasSkins = showSideGames && Array.isArray(game_results.skins) && game_results.skins.length > 0;
  const skinsLeader = hasSkins ? game_results.skins.find(r => r.skins_won > 0) : null;

  const formatScore = (r) => {
    if (r.to_par == null) return '—';
    if (r.to_par === 0) return 'E';
    return r.to_par > 0 ? `+${r.to_par}` : `${r.to_par}`;
  };

  const scoreColor = (toPar) => {
    if (toPar < 0) return 'var(--green-700)';
    if (toPar > 0) return 'var(--red-500, #ef4444)';
    return 'var(--slate-600)';
  };

  const rowStyle = () => ({
    display: 'flex', alignItems: 'center', gap: '0.5rem',
    padding: '0.3rem 0', borderBottom: '1px solid var(--slate-100)',
    fontSize: '0.85rem',
  });

  const TeamRow = ({ r, pos }) => (
    <div style={rowStyle()}>
      <span style={{ fontWeight: 700, color: 'var(--slate-400)', width: 18, flexShrink: 0 }}>{pos}</span>
      <span style={{ flex: 1, fontWeight: r.team_id === myTeamId ? 700 : 400 }}>
        {r.team_name}
        {r.team_id === myTeamId && (
          <span style={{ fontSize: '0.7rem', color: 'var(--green-600)', marginLeft: 4 }}>← you</span>
        )}
      </span>
      <span style={{ fontWeight: 700, minWidth: 32, textAlign: 'right', color: scoreColor(r.to_par) }}>
        {formatScore(r)}
      </span>
      <span style={{ fontSize: '0.72rem', color: 'var(--slate-400)', minWidth: 42, textAlign: 'right' }}>
        {r.holes_completed ?? 0}/{event?.holes || 18}
      </span>
    </div>
  );

  return (
    <div style={{
      background: 'var(--slate-50)', border: '1px solid var(--slate-200)',
      borderRadius: 10, margin: '1rem 0', overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '0.5rem 0.75rem',
        background: 'var(--green-800)', color: '#fff',
      }}>
        <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>📊 Live Leaderboard</span>
        {teams.length > 3 && (
          <button onClick={onToggle} style={{
            background: 'rgba(255,255,255,0.2)', border: 'none', borderRadius: 4,
            color: '#fff', fontSize: '0.75rem', padding: '0.15rem 0.5rem', cursor: 'pointer',
          }}>
            {expanded ? 'Show less ▲' : `All ${teams.length} teams ▼`}
          </button>
        )}
      </div>

      {/* Skins leader pill */}
      {skinsLeader && (
        <div style={{
          padding: '0.3rem 0.75rem', background: '#fefce8',
          fontSize: '0.78rem', borderBottom: '1px solid var(--slate-200)',
          color: 'var(--green-800)',
        }}>
          🏆 Skins leader: <strong>{skinsLeader.team_name}</strong> · {skinsLeader.skins_won} skin{skinsLeader.skins_won !== 1 ? 's' : ''}
        </div>
      )}

      {/* Standings */}
      <div style={{ padding: '0.25rem 0.75rem' }}>
        {top3.map((r, i) => <TeamRow key={r.team_id} r={r} pos={i + 1} />)}
        {expanded && rest.map((r, i) => <TeamRow key={r.team_id} r={r} pos={i + 4} />)}
      </div>
    </div>
  );
}


export default function ScoreEntry() {
  usePageTitle('Scorecard');
  const { accessToken } = useParams();
  const [selectedHole, setSelectedHole] = useState(null); // null until ctx loaded
  const [submitting, setSubmitting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [toast, setToast] = useState('');
  const [lbData, setLbData] = useState(null);
  const [lbExpanded, setLbExpanded] = useState(false);
  const lbPollRef = useRef(null);
  const lbRefreshRef = useRef(null);
  const [showRules, setShowRules] = useState(false);
  const [hideDayOf, setHideDayOf] = useState(false); // FL-22

  const toastTimer = useRef(null);
  const showToast = (msg, ms = 2500) => {
    if (!msg) return;
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(''), ms);
  };

  // FL-84: the card is the server's, plus what still waits on this phone.
  const card = useCard({
    kind: 'team',
    token: accessToken,
    onNews: (n) => showToast(n.type === 'dropped' ? n.message
      : overruledNote(n.boxes, (b) => (b.kind === 'player' ? ctxRef.current?.team.players[b.player] : '')), NEWS_MS),
  });
  const { ctx } = card;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const holeRef = useRef(selectedHole);
  holeRef.current = selectedHole;
  const drafts = useDrafts(accessToken);
  const saving = useSaving(drafts);

  // Open on the team's starting hole.
  const ready = !!ctx;
  useEffect(() => {
    if (ready) setSelectedHole((prev) => prev ?? (ctxRef.current.team.starting_hole || 1));
  }, [ready]);

  // Live leaderboard poll — only during active round (not after submission)
  // Derive stable values for the poll — avoids stale closure issues with ctx
  const lbOrgSlug = ctx?.org_slug ?? null;
  const lbEventSlug = ctx?.event?.slug ?? null;
  const lbEventStatus = ctx?.event?.status ?? null;
  const lbTeamLocked = ctx?.team?.locked_at ?? null;

  useEffect(() => {
    // Only poll when we have slugs, event is live, and team hasn't submitted
    if (!lbOrgSlug || !lbEventSlug) return;
    if (lbEventStatus !== 'live') return;
    if (lbTeamLocked) return;

    const fetchLb = async () => {
      try {
        const res = await fetch(`/api/public/org/${lbOrgSlug}/event/${lbEventSlug}/leaderboard`);
        if (res.ok) setLbData(await res.json());
      } catch { /* silent fail */ }
    };

    fetchLb();
    lbRefreshRef.current = fetchLb;
    lbPollRef.current = setInterval(fetchLb, 60000);
    return () => { clearInterval(lbPollRef.current); lbRefreshRef.current = null; };
  }, [lbOrgSlug, lbEventSlug, lbEventStatus, lbTeamLocked]);

  // Sponsor exposure count (FL-32): once per device per hour, live or finished only.
  // Sends the event's public slugs, never this team's scoring link.
  useEffect(() => {
    if (lbEventStatus === 'live' || lbEventStatus === 'completed') sendView(lbOrgSlug, lbEventSlug, 'scoring');
  }, [lbOrgSlug, lbEventSlug, lbEventStatus]);

  const strokesInputRef = useRef(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    drafts.dropBlanks(selectedHole);
  }, [selectedHole]); // eslint-disable-line

  // On arriving at a hole only: a refresh must not take the keyboard away.
  useEffect(() => {
    if (!ready || selectedHole === null) return;
    const hasScore = !!ctxRef.current.scores[selectedHole];
    const el = strokesInputRef.current;
    if (!el) return;
    if (hasScore) {
      el.blur();
    } else {
      el.focus();
    }
  }, [selectedHole, ready]);

  // After a save, refresh the mini leaderboard once the public board's
  // short edge cache has passed, so the player sees their own move.
  const refreshLbSoon = () => { setTimeout(() => lbRefreshRef.current?.(), 6000); };

  // After a save, move on, unless the scorer already did or is still typing.
  const moveOn = (hole) => {
    if (holeRef.current !== hole || Object.keys(drafts.latest(hole)).length) return;
    const now = ctxRef.current?.scores || {};
    for (let i = 1; i <= totalHoles; i++) {
      const next = holeOrder[(holeOrder.indexOf(hole) + i) % totalHoles];
      if (!now[next]) { setSelectedHole(next); return; }
    }
    // All holes filled — stay on current
  };

  const handleSave = async () => {
    const hole = selectedHole;
    const text = strokesText;
    const n = /^\d{1,2}$/.test(text.trim()) ? Number(text) : NaN;
    if (!(n >= 1 && n <= 20)) { showToast('Enter strokes 1–20'); return; }
    const answer = await saving.run(hole, () => card.saveBoxes('hole', hole, { [holeCell(team.id, hole)]: n }));
    drafts.saved(hole, { team: text });
    showToast(savedNote(answer, 'Saved ✓'));
    if (answer.sent) refreshLbSoon();
    if (strokesInputRef.current && holeRef.current === hole) strokesInputRef.current.blur();
    // If Jeff Martin is on, don't auto-advance — let the scorer pick the your-hole player first.
    if (!jmEnabled && !answer.refused) moveOn(hole);
  };

  // Best ball / shamble: save each player's score. The server adds the
  // lowest ones for the team. Only the boxes changed on this phone go, so
  // two phones can each enter a player on the same hole (FL-84).
  const handleSavePlayers = async () => {
    const hole = selectedHole;
    const count = Number(ctx.event.balls_counted) || 1;
    const texts = drafts.latest(hole);
    const was = ctx.player_scores?.[hole] || {};
    const boxes = {};
    const after = { ...was };
    for (const [i, text] of Object.entries(texts)) {
      const raw = String(text).trim();
      const n = raw === '' ? null : /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
      if (n !== null && !(n >= 1 && n <= 20)) { showToast('Enter strokes 1–20'); return; }
      after[i] = n;
      // The number already there, typed again, counts: another phone may
      // still hold an older one.
      if (n !== null || was[i] != null) boxes[playerCell(team.id, hole, i)] = n;
    }
    if (!Object.keys(boxes).length) {
      drafts.saved(hole, texts);
      showToast(`Hole ${hole} has no changes`);
      moveOn(hole);
      return;
    }
    const total = teamScoreFromPlayers(Object.values(after), count);
    if (total !== null && total > 20) { showToast('The team score is more than 20. Check the player scores.'); return; }
    const answer = await saving.run(hole, () => card.saveBoxes('players', hole, boxes, roster.length));
    drafts.saved(hole, texts);
    if (answer.sent && total == null) { showToast(`Saved. Enter ${count} score${count > 1 ? 's' : ''} to post the team score.`); return; }
    showToast(savedNote(answer, `Saved ✓ Team score ${answer.res?.team_score ?? total}`));
    if (answer.sent) refreshLbSoon();
    if (total != null && !answer.refused) moveOn(hole);
  };

  const handleSetYourHole = async (playerIndex) => {
    const answer = await card.saveBoxes('your-hole', selectedHole, { [yourHoleCell(team.id, selectedHole)]: playerIndex });
    showToast(savedNote(answer, playerIndex === null ? 'Cleared' : 'Saved ✓'));
  };

  const handleMulligan = async (playerIndex, delta) => {
    const answer = await card.addOne('mulligan', { player_index: playerIndex, hole_number: selectedHole, delta }, playerIndex, `${team.players[playerIndex] || `player ${playerIndex + 1}`}: mulligan ${delta > 0 ? 'used' : 'taken back'}`);
    if (answer.dropped) return; // the reason is already on screen
    showToast(savedNote(answer, delta > 0 ? 'Mulligan logged ✓' : 'Mulligan removed'));
  };

  // Advance to next empty hole in play order
  const advanceToNextEmpty = () => {
    const sc = ctx.scores;
    for (let i = 1; i <= totalHoles; i++) {
      const idx = (holeOrder.indexOf(selectedHole) + i) % totalHoles;
      const nextHole = holeOrder[idx];
      if (!sc[nextHole]) { setSelectedHole(nextHole); return; }
    }
  };

  const handleSubmitFinal = async () => {
    const unsaved = unsavedHoles();
    if (unsaved.length) {
      setShowConfirm(false);
      setSelectedHole(unsaved[0]);
      showToast(`Hole ${unsaved[0]} has a score you typed but didn't save.`);
      return;
    }
    setSubmitting(true);
    try {
      // Everything on this phone goes in before the card locks (FL-84).
      const { holds } = await card.sendAll();
      if (holds.length) { showToast(holdsNote(holds, 'submitted'), NEWS_MS); return; }
      let lockedAt = null;
      try {
        lockedAt = (await api.submitFinal(accessToken)).locked_at;
      } catch (e) {
        // The answer may have been lost on the way: ask what the server has.
        lockedAt = (await card.refresh())?.team?.locked_at || null;
        if (!lockedAt) { showToast(e.fromServer ? 'Error: ' + e.message : 'No signal. Not submitted yet, try again.'); return; }
      }
      card.patch((c) => ({ ...c, team: { ...c.team, locked_at: lockedAt } }));
      setShowConfirm(false);
      showToast('Scores submitted! 🎉');
    } finally { setSubmitting(false); }
  };

  if (card.state === 'loading') return <div className="score-page"><div className="loading">Loading...</div></div>;
  if (card.state === 'nosignal') return <NoSignal onRetry={card.refresh} waiting={card.rows.length} />;
  if (card.state === 'gone') return (
    <div className="score-page">
      <div className="card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⛳</div>
        <h2 style={{ color: 'var(--red-500)', marginBottom: '0.5rem' }}>Invalid Link</h2>
        <p style={{ color: 'var(--slate-500)' }}>This scoring link is not valid. Check with your event organizer.</p>
        <KeptOnPhone waiting={card.rows.length} />
        <HelpLine />
      </div>
    </div>
  );
  if (!ctx || selectedHole === null) return null;

  const { team, event, pars, tees, scores, org_slug } = ctx;
  const isTeamLocked = !!team.locked_at;
  const isEventLocked = !!event.locked_at || event.status === 'completed';
  const isLocked = isTeamLocked || isEventLocked;
  const isNotLive = event.status !== 'live' && event.status !== 'completed';
  const totalHoles = event.holes;
  const leaderboardUrl = org_slug && event.slug
    ? `/o/${org_slug}/e/${event.slug}/leaderboard`
    : null;
  // FL-53: the recap page, once the event is over and the board is public.
  const resultsUrl = org_slug && event.slug && event.leaderboard_visible
    ? `/o/${org_slug}/e/${event.slug}/results`
    : null;
  const currentPar = pars[selectedHole] || 4;

  // Tee box display config
  const TEE_CONFIG = {
    red:   { label: 'Red Tees',   bg: '#dc2626', color: '#fff' },
    white: { label: 'White Tees', bg: '#fff',    color: '#1e293b', border: '2px solid #cbd5e1' },
    blue:  { label: 'Blue Tees',  bg: '#1d4ed8', color: '#fff' },
  };
  const currentTee = tees ? tees[selectedHole] : null;
  const teeStyle = currentTee ? TEE_CONFIG[currentTee] : null;


  // Hole order — wrap-around for shotgun starts
  const startingHole = team.starting_hole || 1;
  const holeOrder = getHoleOrder(startingHole, totalHoles);
  const isShotgun = event.shotgun_start && startingHole !== 1;

  // Jeff Martin state
  const enabledGames = event.enabled_games || ['stroke_play'];
  const jmEnabled = enabledGames.includes('jeff_martin');
  const jmShowMulligans = event.jm_show_mulligans !== false;
  const roster = Array.isArray(team.players) ? team.players : [];
  const bestBall = Number(event.balls_counted) > 0 && roster.length > 0;
  const yourHoles = ctx.your_holes || {};
  const mulligans = ctx.mulligans || {};
  const selectedHoleYourPlayer = yourHoles[selectedHole];
  const hasScoreForSelected = !!scores[selectedHole];

  // What each box shows: what's typed and not saved yet, else the score.
  const strokesText = drafts.get(selectedHole, 'team') ?? (scores[selectedHole] ? String(scores[selectedHole].strokes) : '');
  const savedPlayer = (h, i) => { const v = ctx.player_scores?.[h]?.[i]; return v != null ? String(v) : ''; };
  const playerTexts = roster.map((_, i) => drafts.get(selectedHole, i) ?? savedPlayer(selectedHole, i));
  const isSaving = saving.on(selectedHole);
  const unsavedHoles = () => drafts.holes().filter((h) => Object.entries(drafts.latest(h)).some(([box, text]) => text !== ''
    && text !== (box === 'team' ? String(scores[h]?.strokes ?? '') : savedPlayer(h, box))));
  const notSaved = !isSaving && unsavedHoles().includes(selectedHole);
  const anyWaiting = Object.values(scores).some((s) => s.waiting);

  // Totals
  const holesEntered = Object.keys(scores).length;
  const totalStrokes = Object.values(scores).reduce((sum, s) => sum + s.strokes, 0);
  const totalParDone = Object.keys(scores).reduce((sum, h) => sum + (pars[h] || 0), 0);
  const toPar = totalStrokes - totalParDone;
  const allHolesComplete = holesEntered >= totalHoles;

  // Jeff Martin running total
  const jmTotalPoints = jmEnabled
    ? Object.keys(scores).reduce((sum, h) => {
        const s = scores[h];
        if (!s) return sum;
        const par = pars[h] || 4;
        const hasYH = yourHoles[h] != null;
        const adj = hasYH ? s.strokes - 1 : s.strokes;
        return sum + stablefordPoints(adj - par);
      }, 0)
    : 0;

  return (
    <div className="score-page">
      <SyncStatusPill card={card} />
      <StaleNote show={card.stale} />
      <AnnouncementBanner variant="phone" announcement={lbData?.event ? (lbData.event.announcement ?? null) : (event.announcement ?? null)} />
      {/* Header */}
      <div className="score-header">
        <h1>{event.name}</h1>
        <div className="team">{team.team_name}</div>
        {/* Shotgun start badge — confirms their starting hole */}
        {isShotgun && (
          <div style={{
            marginTop: '0.35rem',
            fontSize: '0.8rem',
            fontWeight: 600,
            color: 'var(--green-700)',
            background: 'var(--green-50)',
            border: '1px solid var(--green-200)',
            borderRadius: 6,
            display: 'inline-block',
            padding: '0.2rem 0.6rem',
          }}>
            ⛳ Starting hole: {startingHole}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.4rem' }}>
          {event.status === 'live' && !isTeamLocked && <span className="badge badge-live" style={{ fontSize: '0.7rem' }}>● LIVE</span>}
          {event.status === 'completed' && <span className="badge badge-completed">FINAL</span>}
          {event.status === 'draft' && <span className="badge badge-draft">NOT STARTED</span>}
          {isTeamLocked && <span className="badge badge-completed">✓ SUBMITTED</span>}
        </div>
      </div>

      {/* FL-22: before the round, this link opens to the day-of card */}
      {event.status === 'draft' && ctx.day_of && (hideDayOf ? (
        <div className="dayof-collapsed">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHideDayOf(false)}>Before you tee off</button>
        </div>
      ) : (
        <DayOfCard eventName={event.name} dayOf={ctx.day_of} peopleLabel="Your team" onHide={() => setHideDayOf(true)} />
      ))}

      {/* To-Par Bar */}
      {holesEntered > 0 && (
        <div className="score-topar-bar">
          {jmEnabled && (
            <div className="score-topar-item">
              <div className="score-topar-label">JM Pts</div>
              <div className="score-topar-val" style={{ color: 'var(--green-800)' }}>{jmTotalPoints}</div>
            </div>
          )}
          <div className="score-topar-item">
            <div className="score-topar-label">To Par</div>
            <div className={`score-topar-val ${toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even'}`}>
              {formatToPar(toPar)}
            </div>
          </div>
          <div className="score-topar-item">
            <div className="score-topar-label">Thru</div>
            <div className="score-topar-val">{holesEntered}</div>
          </div>
          <div className="score-topar-item">
            <div className="score-topar-label">Strokes</div>
            <div className="score-topar-val">{totalStrokes}</div>
          </div>
        </div>
      )}

      {/* Locked: Team submitted */}
      {isTeamLocked && (
        <div className="submit-complete-banner">
          <div className="submit-complete-icon">🏆</div>
          <div className="submit-complete-title">Scores Submitted</div>
          <div className="submit-complete-sub">
            Your round is complete. Final score: {totalStrokes} ({formatToPar(toPar)})
          </div>
          {leaderboardUrl && (
            <a href={leaderboardUrl} target="_blank" rel="noopener noreferrer"
              style={{
                display: 'inline-block', marginTop: '0.75rem',
                background: 'var(--green-700)', color: '#fff',
                padding: '0.5rem 1.25rem', borderRadius: 8,
                fontWeight: 600, fontSize: '0.9rem', textDecoration: 'none',
              }}>
              📊 View Leaderboard →
            </a>
          )}
        </div>
      )}

      {/* Locked: Event completed */}
      {isEventLocked && !isTeamLocked && (
        <div className="locked-banner">
          🔒 Event completed — Scores are final
          {resultsUrl && <><br /><a className="results-link" href={resultsUrl}>See final results</a></>}
        </div>
      )}

      {event.scoring_mode === 'single' && !isLocked && (
        <div className="locked-banner" style={{ background: '#fef3c7', borderColor: '#fbbf24' }}>
          ⚠ This event uses <strong>single-scorer mode</strong>. Ask your organizer for the match-scorer link
          if you need to enter scores. This view is read-only.
        </div>
      )}

      {isNotLive && !isLocked && (
        <div className="locked-banner" style={{ background: 'var(--slate-100)', borderColor: 'var(--slate-200)' }}>
          Event is not live yet. Check back soon!
        </div>
      )}

      {/* Submit prompt */}
      {allHolesComplete && !isLocked && !isNotLive && (
        <div className="submit-prompt">
          <div className="submit-prompt-title">🎉 All {totalHoles} holes entered!</div>
          <div className="submit-prompt-summary">
            Total: <strong>{totalStrokes}</strong> · To Par: <strong className={toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even'}>{formatToPar(toPar)}</strong>
          </div>
          <p className="submit-prompt-note">
            Review your scores below, then submit. Once submitted, scores are locked and cannot be changed.
          </p>
          <button className="btn btn-submit" onClick={() => setShowConfirm(true)}>
            ✅ Submit Final Scores
          </button>
        </div>
      )}

      {/* Confirmation modal */}
      {showConfirm && (
        <div className="modal-overlay" onClick={() => setShowConfirm(false)}>
          <div className="modal confirm-modal" onClick={e => e.stopPropagation()}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>⛳</div>
              <h2 style={{ marginBottom: '0.5rem' }}>Submit Scores?</h2>
              <p style={{ color: 'var(--slate-500)', marginBottom: '0.5rem' }}>
                <strong>{team.team_name}</strong>
              </p>
              <div style={{ fontSize: '1.5rem', fontWeight: 700, margin: '0.75rem 0' }}>
                {totalStrokes} strokes · <span className={toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even'}>{formatToPar(toPar)}</span>
              </div>
              <p style={{ color: 'var(--slate-500)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                Once submitted, scores are <strong>locked</strong> and can only be changed by the event admin.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                <button className="btn btn-secondary" onClick={() => setShowConfirm(false)}>Go Back</button>
                <button className="btn btn-submit" onClick={handleSubmitFinal} disabled={submitting}>
                  {submitting ? 'Submitting...' : '✅ Confirm & Submit'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hole Selector — rendered in play order for shotgun starts */}
      {!isTeamLocked && (
        <>
          <div className="hole-selector">
            {holeOrder.map(h => (
              <button key={h}
                className={`hole-btn ${selectedHole === h ? 'active' : ''} ${scores[h] ? 'has-score' : ''}`}
                onClick={() => setSelectedHole(h)}
              >{h}</button>
            ))}
          </div>

          {/* Stroke Input */}
          <div className="stroke-input-area">
            <div style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--green-900)', marginBottom: '0.25rem' }}>
              Hole {selectedHole}
            </div>
            {teeStyle && (
              <div style={{
                display: 'inline-block',
                background: teeStyle.bg,
                color: teeStyle.color,
                border: teeStyle.border || 'none',
                borderRadius: 8,
                padding: '0.3rem 1rem',
                fontWeight: 700,
                fontSize: '1rem',
                letterSpacing: '0.04em',
                marginBottom: '0.4rem',
                boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
              }}>
                {teeStyle.label}
              </div>
            )}
            <div className="par-display">Par <strong>{currentPar}</strong></div>
            <HoleSponsor sponsor={ctx?.hole_sponsors?.[selectedHole]} />

            {isNotLive || isEventLocked ? (
              <div style={{ fontSize: '2.5rem', fontWeight: 600, color: 'var(--green-900)', padding: '0.5rem 0' }}>
                {scores[selectedHole] ? scores[selectedHole].strokes : '—'}
              </div>
            ) : bestBall ? (
              <div className="bb-entry">
                {roster.map((name, i) => (
                  <label key={i} className="bb-row">
                    <span className="bb-name">{name || `Player ${i + 1}`}</span>
                    <input type="number" min="1" max="20" inputMode="numeric" value={playerTexts[i]}
                      {...onTyped((v) => drafts.set(selectedHole, i, v))}
                      onKeyDown={(e) => e.key === 'Enter' && handleSavePlayers()}
                      placeholder="—" aria-label={`${name || `Player ${i + 1}`} strokes`} />
                  </label>
                ))}
                <div className="bb-team">
                  Team score: <strong>{teamScoreFromPlayers(playerTexts, Number(event.balls_counted)) ?? '—'}</strong>
                  <span className="bb-note">{Number(event.balls_counted) === 1 ? 'best score counts' : `best ${event.balls_counted} scores added`}</span>
                </div>
                <div className="save-row">
                  <button className="btn btn-primary" onClick={handleSavePlayers} disabled={isSaving || (playerTexts.every((v) => v === '') && !Object.keys(ctx.player_scores?.[selectedHole] || {}).length)}>
                    {isSaving ? 'Saving...' : scores[selectedHole] ? 'Update' : 'Save'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <input type="number" min="1" max="20" inputMode="numeric" value={strokesText}
                  aria-label={`Strokes on hole ${selectedHole}`}
                  ref={strokesInputRef}
                  {...onTyped((v) => drafts.set(selectedHole, 'team', v))}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  placeholder="—" />
                <div className="save-row">
                  <button className="btn btn-primary" onClick={handleSave} disabled={isSaving || !strokesText}>
                    {isSaving ? 'Saving...' : scores[selectedHole] ? 'Update' : 'Save'}
                  </button>
                </div>
              </>
            )}
            {notSaved && <div className="unsaved-note">Not saved yet. Tap {scores[selectedHole] ? 'Update' : 'Save'}.</div>}
            {scores[selectedHole] && (
              <div style={{ fontSize: '0.75rem', color: 'var(--slate-400)', marginTop: '0.5rem' }}>
                {scores[selectedHole].waiting ? 'On this phone since: ' : 'Last updated: '}{new Date(scores[selectedHole].updated_at).toLocaleTimeString()}
              </div>
            )}
          </div>

          {/* Jeff Martin Panel */}
          {jmEnabled && !isLocked && !isNotLive && (
            <div className="jm-panel">
              <div className="jm-panel-header">
                <span className="jm-panel-title">Jeff Martin — Hole {selectedHole}</span>
                <button className="jm-rules-toggle" onClick={() => setShowRules(v => !v)} type="button">
                  {showRules ? 'Hide rules' : 'View rules'}
                </button>
              </div>

              <div className="jm-section">
                <div className="jm-section-label">
                  Whose hole? <span className="jm-hint">(all shots from one player → −1)</span>
                </div>
                {!hasScoreForSelected ? (
                  <div className="jm-muted">Enter strokes first, then mark the hole.</div>
                ) : roster.length === 0 ? (
                  <div className="jm-muted">No players added to this team. Ask your event admin to add teammates.</div>
                ) : (
                  <div className="jm-yh-options">
                    <button
                      type="button"
                      className={`jm-yh-opt ${selectedHoleYourPlayer == null ? 'active' : ''}`}
                      onClick={() => handleSetYourHole(null)}
                    >None</button>
                    {roster.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`jm-yh-opt ${selectedHoleYourPlayer === i ? 'active' : ''}`}
                        onClick={() => handleSetYourHole(i)}
                      >{p || `Player ${i + 1}`}</button>
                    ))}
                  </div>
                )}
              </div>

              {jmShowMulligans && roster.length > 0 && (
                <div className="jm-section">
                  <div className="jm-section-label">
                    Mulligans <span className="jm-hint">(2 per player per 6 holes)</span>
                  </div>
                  <div className="jm-mulligan-list">
                    {roster.map((p, i) => {
                      const used = mulligans[i]?.used_count ?? 0;
                      const holesUsed = mulligans[i]?.holes_used ?? [];
                      return (
                        <div className="jm-mulligan-row" key={i}>
                          <div className="jm-mulligan-name">{p || `Player ${i + 1}`}</div>
                          <div className="jm-mulligan-count">
                            {used}/6 <span className="jm-hint">used</span>
                            {holesUsed.length > 0 && (
                              <div className="jm-mulligan-holes">Holes: {holesUsed.join(', ')}</div>
                            )}
                          </div>
                          <div className="jm-mulligan-btns">
                            <button
                              type="button"
                              className="jm-mul-btn"
                              onClick={() => handleMulligan(i, -1)}
                              disabled={used === 0}
                              aria-label="Remove last mulligan"
                            >−</button>
                            <button
                              type="button"
                              className="jm-mul-btn jm-mul-btn-add"
                              onClick={() => handleMulligan(i, 1)}
                              aria-label={`Log mulligan for ${p || `Player ${i + 1}`} on hole ${selectedHole}`}
                            >+ mulligan</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {hasScoreForSelected && (
                <button className="btn btn-secondary jm-next-btn" onClick={advanceToNextEmpty} type="button">
                  Next unfilled hole →
                </button>
              )}

              {showRules && (
                <div className="jm-rules">
                  <div className="jm-rules-section">
                    <div className="jm-rules-title">Format</div>
                    <div>4-person scramble, Modified Stableford scoring.</div>
                  </div>
                  <div className="jm-rules-section">
                    <div className="jm-rules-title">Stableford points</div>
                    <table className="jm-rules-table">
                      <tbody>
                        <tr><td>+2 or worse</td><td>0 pts</td></tr>
                        <tr><td>+1</td><td>1 pt</td></tr>
                        <tr><td>Par</td><td>2 pts</td></tr>
                        <tr><td>−1 (Birdie)</td><td>3 pts</td></tr>
                        <tr><td>−2 (Eagle)</td><td>4 pts</td></tr>
                        <tr><td>−3</td><td>5 pts</td></tr>
                        <tr><td>−4 or better</td><td>6 pts</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="jm-rules-section">
                    <div className="jm-rules-title">Mulligans</div>
                    <div>
                      2 per person per 6 holes (6 total over 18).
                      {!jmShowMulligans && ' Tracked on the honor system for this event.'}
                    </div>
                  </div>
                  <div className="jm-rules-section">
                    <div className="jm-rules-title">Your Hole (−1 bonus)</div>
                    <div>If all shots on a hole were from the same player, subtract 1 from the score.</div>
                  </div>
                  <div className="jm-rules-section">
                    <div className="jm-rules-title">Riders</div>
                    <div>Any player can play as an extra for any shot on any team at any time. (Not tracked here.)</div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Scores Summary — rendered in play order for shotgun starts */}
      {holesEntered > 0 && (
        <div className="scores-summary" style={{ marginTop: '1.5rem' }}>
          {isShotgun && (
            <div style={{ fontSize: '0.75rem', color: 'var(--slate-400)', marginBottom: '0.5rem', textAlign: 'center' }}>
              Scores shown in your play order (starting hole {startingHole})
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>Hole</th>
                <th>Par</th>
                <th>Score</th>
                <th>+/−</th>
                {jmEnabled && <th title="Stableford points (with Your-Hole bonus)">Pts</th>}
              </tr>
            </thead>
            <tbody>
              {holeOrder.map(h => {
                const s = scores[h];
                const par = pars[h] || 4;
                let jmCell = null;
                if (jmEnabled) {
                  if (s) {
                    const hasYH = yourHoles[h] != null;
                    const adj = hasYH ? s.strokes - 1 : s.strokes;
                    const pts = stablefordPoints(adj - par);
                    jmCell = (
                      <td style={{ fontWeight: 600, color: 'var(--green-800)' }}>
                        {pts}
                        {hasYH && <span className="jm-yh-dot" title={`Your hole: ${team.players[yourHoles[h]] || `Player ${yourHoles[h] + 1}`}`}> ●</span>}
                      </td>
                    );
                  } else {
                    jmCell = <td style={{ color: 'var(--slate-300)' }}>—</td>;
                  }
                }
                return (
                  <tr key={h}
                    onClick={() => !isTeamLocked && setSelectedHole(h)}
                    style={{ cursor: isTeamLocked ? 'default' : 'pointer', background: selectedHole === h && !isTeamLocked ? 'var(--green-50)' : undefined }}
                  >
                    <td style={{ fontWeight: 600 }}>{h}</td>
                    <td>{par}</td>
                    <td style={{ fontWeight: s ? 600 : 400, color: s ? 'var(--slate-800)' : 'var(--slate-300)' }}>
                      {s ? <span className={s.waiting ? 'score-waiting' : undefined}>{s.strokes}</span> : '—'}
                    </td>
                    <td>{s && <ScoreDiff strokes={s.strokes} par={par} />}</td>
                    {jmCell}
                  </tr>
                );
              })}
              <tr className="total-row">
                <td>Total</td>
                <td>{totalParDone}</td>
                <td>{totalStrokes}</td>
                <td><ScoreDiff strokes={totalStrokes} par={totalParDone} /></td>
                {jmEnabled && <td style={{ color: 'var(--green-800)' }}>{jmTotalPoints}</td>}
              </tr>
            </tbody>
          </table>
          <WaitingLegend show={anyWaiting} loose={card.rows.some((r) => r.loose)} />
        </div>
      )}

      {/* Live leaderboard — only shown during active round, not after submission */}
      {!isTeamLocked && !isEventLocked && !isNotLive && lbData && (
        <MiniLeaderboard
          lbData={lbData}
          expanded={lbExpanded}
          onToggle={() => setLbExpanded(v => !v)}
          showSideGames={event.show_side_games !== false}
          myTeamId={team.id}
        />
      )}

      <EventRules enabledGames={enabledGames} presetId={event.format_preset} skinsCarryover={event.skins_carryover !== false} title="How to play" intro="Tap a game to read its rules." />

      {toast && <div className="toast">{toast}</div>}
      <HelpLine />
      <LegalLinks />
    </div>
  );
}



