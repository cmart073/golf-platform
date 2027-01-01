import React, { useState, useEffect, useRef } from 'react';
import { EventRules } from '../components/GameGuide';
import { useParams, Link } from 'react-router-dom';
import HoleSponsor from '../components/HoleSponsor';
import AnnouncementBanner from '../components/AnnouncementBanner';
import DayOfCard from '../components/DayOfCard';
import { api } from '../api';
import { sendView } from '../lib/viewBeacon';
import { useCard, savedNote, holdsNote, overruledNote, NEWS_MS } from '../offline/useCard';
import { holeCell, playerCell, yourHoleCell } from '../offline/card.js';
import { NoSignal, KeptOnPhone, StaleNote, WaitingLegend } from '../components/CardStates';
import { teamScoreFromPlayers } from '../../functions/_setup_checks.js';
import SyncStatusPill from '../components/SyncStatusPill';
import { useScoring } from '../scorecard/useScoring.js';
import { playOrder } from '../scorecard/holes.js';
import ScorePad from '../scorecard/ScorePad';
import { HoleBar, CardTable, Dock } from '../scorecard/parts';
import { strokeSentence } from '../../functions/_strokes.js';
import { gameName } from '../lib/gameView.js';
import { embedScore } from '../lib/embed.js';
import { positionLabels } from '../lib/leaderboard';
import { holesText } from '../lib/blankWords.js';
import '../scorecard/scorecard.css';
import '../styles/best-ball.css';
import LegalLinks from '../components/LegalLinks.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';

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

const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

// "Tied for 2nd, 1 back of Cypress". null until this team is on the board.
function whereWeStand(lb, teamId) {
  const teams = lb?.teams || [];
  const at = teams.findIndex((t) => t.team_id === teamId);
  if (at < 0 || !teams[at].holes_completed) return null;
  const label = positionLabels(teams, { holes: lb.event?.holes || 18, scoreOf: (t) => t.to_par })[at].label;
  const n = Number(label.replace('T', ''));
  const back = teams[at].to_par - teams[0].to_par;
  return { place: `${label.startsWith('T') ? 'Tied for ' : ''}${ordinal(n)}`, back: back > 0 ? `, ${back} back of ${teams[0].team_name}` : '' };
}

// What this card needs from its holes. ctx: from useCard.
function rulesFor(ctx) {
  const n = ctx?.event?.holes || 18;
  const best = isBestBall(ctx);
  const size = ctx?.team?.players?.length || 0;
  const isFull = (h) => (best
    ? Object.values(ctx.player_scores?.[h] || {}).filter((v) => v != null).length >= size
    : !!ctx?.scores?.[h]);
  const jm = (ctx?.event?.enabled_games || []).includes('jeff_martin');
  return {
    order: playOrder(ctx?.team?.starting_hole, n),
    isFull,
    hasAny: (h) => !!ctx?.scores?.[h] || Object.values(ctx?.player_scores?.[h] || {}).some((v) => v != null),
    turns: () => !jm, // Jeff Martin: whose hole it was comes after the score
  };
}
const isBestBall = (ctx) => Number(ctx?.event?.balls_counted) > 0 && Array.isArray(ctx?.team?.players) && ctx.team.players.length > 0;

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

  // Ranked by net, points or holes won: show that number, not gross (FL-107).
  const rankBy = event?.rank_by;
  const formatScore = (r) => {
    if (rankBy && rankBy !== 'gross' && rankBy !== 'jeff_martin') return embedScore(r, rankBy);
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
        {top3.map((r, i) => <TeamRow key={r.team_id} r={r} pos={r.missing ? '–' : i + 1} />)}
        {expanded && rest.map((r, i) => <TeamRow key={r.team_id} r={r} pos={r.missing ? '–' : i + 4} />)}
      </div>
    </div>
  );
}


export default function ScoreEntry() {
  usePageTitle('Scorecard');
  const { accessToken } = useParams();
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
  const scoring = useScoring({ card, token: accessToken, rules: rulesFor });
  const { hole: selectedHole, goTo } = scoring;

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

  // After a save, refresh the mini leaderboard once the public board's
  // short edge cache has passed, so the player sees their own move.
  const refreshLbSoon = () => { setTimeout(() => lbRefreshRef.current?.(), 6000); };

  const afterTap = (answer) => { answer?.then((a) => { if (a.sent) refreshLbSoon(); }); };

  // One tap is one saved score.
  const tapTeam = (v) => afterTap(scoring.tap('hole', holeCell(team.id, selectedHole), v));

  // Best ball / shamble: each player's score is saved on its own. The server
  // adds the lowest ones for the team (FL-84).
  const tapPlayer = (i, v) => {
    const count = Number(ctx.event.balls_counted) || 1;
    const after = { ...(card.view()?.player_scores?.[selectedHole] || {}), [i]: v };
    const total = teamScoreFromPlayers(Object.values(after), count);
    if (total !== null && total > 20) { showToast('The team score would be more than 20. Check the player scores.'); return; }
    afterTap(scoring.tap('players', playerCell(team.id, selectedHole, i), v, roster.length));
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

  const handleSubmitFinal = async () => {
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
  const holeOrder = playOrder(startingHole, totalHoles);
  const isShotgun = event.shotgun_start && startingHole !== 1;

  // Jeff Martin state
  const enabledGames = event.enabled_games || ['stroke_play'];
  const jmEnabled = enabledGames.includes('jeff_martin');
  const jmShowMulligans = event.jm_show_mulligans !== false;
  const roster = Array.isArray(team.players) ? team.players : [];
  const bestBall = isBestBall(ctx);
  const yourHoles = ctx.your_holes || {};
  const mulligans = ctx.mulligans || {};
  const selectedHoleYourPlayer = yourHoles[selectedHole];
  const hasScoreForSelected = !!scores[selectedHole];

  const playerScores = ctx.player_scores?.[selectedHole] || {};
  const waitingCells = new Set(card.rows.flatMap((r) => Object.keys(r.cells || {})));
  const anyWaiting = Object.values(scores).some((s) => s.waiting);
  const canScore = !isLocked && !isNotLive;
  const stand = canScore && !enabledGames.includes('jeff_martin') ? whereWeStand(lbData, team.id) : null;
  const holeList = holeOrder.slice().sort((a, b) => a - b).map((h) => ({ hole_number: h, par: pars[h] || 4 }));
  // FL-107: the holes this team gets a stroke on, from the server.
  const strokes = ctx.strokes || [];
  const given = strokes.find((s) => s.by[selectedHole])?.by[selectedHole] || 0;
  const here = given > 1 ? `You get ${given} strokes here` : given === 1 ? 'You get a stroke here' : given < 0 ? 'You give a stroke back here' : '';
  // Stroke play needs a score on every hole: say so while there is time to type
  // it (FL-108). Only holes with a later one played.
  const lastAt = Math.max(-1, ...holeOrder.map((h, i) => (scores[h] ? i : -1)));
  const gaps = canScore && enabledGames.includes('stroke_play') && !jmEnabled ? holeOrder.slice(0, Math.max(0, lastAt)).filter((h) => !scores[h]) : [];
  const seeCard = () => document.getElementById('sc-full')?.scrollIntoView({ behavior: 'smooth' });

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

  // Jeff Martin points, with a dot on a "your hole".
  const jmRow = () => {
    const values = {}; const cells = {};
    for (const [h, sc] of Object.entries(scores)) {
      const mine = yourHoles[h] != null;
      values[h] = stablefordPoints((mine ? sc.strokes - 1 : sc.strokes) - (pars[h] || 4));
      cells[h] = <>{values[h]}{mine && <span className="jm-yh-dot" title={`Your hole: ${team.players[yourHoles[h]] || `Player ${yourHoles[h] + 1}`}`}> ●</span>}</>;
    }
    return { name: 'Pts', values, cells };
  };

  return (
    <div className="score-page sc-page">
      <header className="sc-top">
        <div className="sc-top-t">
          <h1>{team.team_name}</h1>
          <small>{event.name}{holesEntered > 0 ? ` · ${formatToPar(toPar)} through ${holesEntered}` : ''}</small>
        </div>
        <SyncStatusPill card={card} />
      </header>
      <StaleNote show={card.stale} />
      <AnnouncementBanner variant="phone" announcement={lbData?.event ? (lbData.event.announcement ?? null) : (event.announcement ?? null)} />
      {(event.status !== 'live' || isTeamLocked) && (
        <div className="sc-badges">
          {event.status === 'completed' && <span className="badge badge-completed">FINAL</span>}
          {event.status === 'draft' && <span className="badge badge-draft">NOT STARTED</span>}
          {isTeamLocked && <span className="badge badge-completed">✓ SUBMITTED</span>}
          {isShotgun && <span className="sc-soft">Starting hole: {startingHole}</span>}
        </div>
      )}

      {/* FL-22: before the round, this link opens to the day-of card */}
      {event.status === 'draft' && ctx.day_of && (hideDayOf ? (
        <div className="dayof-collapsed">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHideDayOf(false)}>Before you tee off</button>
        </div>
      ) : (
        <DayOfCard eventName={event.name} dayOf={ctx.day_of} peopleLabel="Your team" onHide={() => setHideDayOf(true)} />
      ))}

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

      {!isTeamLocked && (
        <>
          <section className="sc-entry" aria-label={`Hole ${selectedHole}`}>
            <HoleBar hole={selectedHole} par={currentPar} onStep={scoring.step}
              more={startingHole !== 1 ? `hole ${holeOrder.indexOf(selectedHole) + 1} of ${totalHoles} for you` : ''}>
              {here && <span className="sc-stroke-here">{here}</span>}
              {teeStyle && <span className="sc-tee" style={{ background: teeStyle.bg, color: teeStyle.color, border: teeStyle.border || 'none' }}>{teeStyle.label}</span>}
            </HoleBar>

            {!canScore ? (
              <div className="sc-readonly">{scores[selectedHole] ? scores[selectedHole].strokes : '–'}</div>
            ) : bestBall ? (
              <>
                {roster.map((name, i) => (
                  <div key={i} className="sc-player">
                    <div className="sc-player-name">{name || `Player ${i + 1}`}</div>
                    <ScorePad name={name || `Player ${i + 1}`} hole={selectedHole} par={currentPar} value={playerScores[i] ?? null}
                      waiting={waitingCells.has(playerCell(team.id, selectedHole, i))} onPick={(v) => tapPlayer(i, v)} />
                  </div>
                ))}
                <div className="sc-team-line">
                  Team score: <strong>{teamScoreFromPlayers(Object.values(playerScores), Number(event.balls_counted)) ?? '–'}</strong>
                  <span className="sc-soft">{Number(event.balls_counted) === 1 ? 'best score counts' : `best ${event.balls_counted} scores added`}</span>
                </div>
              </>
            ) : (
              <>
                <p className="sc-ask">What did {roster.length === 1 ? 'you' : 'the team'} make?</p>
                <ScorePad big name={team.team_name} hole={selectedHole} par={currentPar} value={scores[selectedHole]?.strokes ?? null}
                  waiting={!!scores[selectedHole]?.waiting} onPick={tapTeam} />
              </>
            )}
            {gaps.length > 0 && <p className="sc-blank">{gaps.length > 1 ? `Holes ${holesText(gaps)} have` : `Hole ${gaps[0]} has`} no score. Without {gaps.length > 1 ? 'them' : 'one'} {roster.length === 1 ? 'you get' : 'your team gets'} no place in stroke play.</p>}
            {stand && leaderboardUrl && (
              <a className="sc-strip" href={leaderboardUrl}><span><b>{stand.place}</b>{stand.back}</span><span className="sc-soft">Board ›</span></a>
            )}
            <HoleSponsor sponsor={ctx?.hole_sponsors?.[selectedHole]} />
          </section>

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

      {/* The card, nine holes at a time. Tap a hole to fix it. */}
      <section className="sc-full" id="sc-full" aria-label="Our card">
        <h2>Our card</h2>
        {canScore && <p className="sc-soft">Tap a hole to fix it.</p>}
        <CardTable holes={holeList} hole={canScore ? selectedHole : null} onPick={isTeamLocked ? null : goTo}
          rows={[{ name: 'Score', strokes: strokes[0]?.by, scores: Object.fromEntries(Object.entries(scores).map(([h, s]) => [h, s.strokes])), waiting: Object.fromEntries(Object.entries(scores).map(([h, s]) => [h, s.waiting])) }]}
          extra={jmEnabled ? [jmRow()] : []} />
        {strokes.map((s) => <p key={s.games[0]} className="sc-soft sc-dot-key">{strokes.length > 1 ? `${s.games.map(gameName).join(', ')}: ` : ''}{strokeSentence('Your team', s.by, totalHoles)}</p>)}
        <WaitingLegend show={anyWaiting} loose={card.rows.some((r) => r.loose)} />
      </section>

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

      <HelpLine />
      <LegalLinks />
      {(toast || canScore) && (
        <Dock toast={toast} card={card} onUndo={canScore ? scoring.undo : null}
          who={(l) => (l.route === 'players' ? roster[Number(l.cell.split(':')[4])] || '' : '')}>
          {canScore && (allHolesComplete
            ? <button type="button" className="sc-btn" onClick={() => setShowConfirm(true)}>Check and send our card</button>
            : scoring.next != null ? <button type="button" className="sc-btn" onClick={() => goTo(scoring.next)}>Go to hole {scoring.next}</button>
              : <button type="button" className="sc-btn out" onClick={seeCard}>See our card</button>)}
        </Dock>
      )}
    </div>
  );
}



