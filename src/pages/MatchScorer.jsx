import { resultLine, shareText } from '../lib/shareResult';
import React, { useState, useEffect, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useCard, savedNote, holdsNote, overruledNote, NEWS_MS } from '../offline/useCard';
import { holeCell, yourHoleCell, gameCell, wolfCell } from '../offline/card.js';
import { NoSignal, KeptOnPhone, StaleNote, WaitingLegend } from '../components/CardStates';
import SyncStatusPill from '../components/SyncStatusPill';
import { useScoring } from '../scorecard/useScoring.js';
import { playOrder } from '../scorecard/holes.js';
import ScorePad from '../scorecard/ScorePad';
import PressSheet from '../scorecard/PressSheet';
import Standings from '../scorecard/Standings';
import Strokes, { BlankHoles } from '../scorecard/Strokes';
import { PRESS_NAMES, pressName, gameName, holesText } from '../lib/gameView.js';
import { finishWords } from '../lib/blankWords.js';
import { cardRound, skinsRiding, ridesOnLast, skinsLeft } from '../lib/cardRound.js';
import { getHoleOrder, pressesOn } from '../../functions/_game_scoring.js';
import { strokeTotal } from '../../functions/_strokes.js';
import { HoleBar, CardTable, Dock } from '../scorecard/parts';
import '../scorecard/scorecard.css';
import { EventRules } from '../components/GameGuide';
import DayOfCard, { TeeTimeEditor } from '../components/DayOfCard';
import { START_AGAIN } from '../lib/startLinks.js';
import '../styles/season.css';
import { savedFreeRound, saveFreeRound, saveGroupScorer, orgSlugFromLinks } from '../lib/freeRound';
import { keepRound } from '../group/useGroup';
import TripDays, { NextDayLink } from '../components/TripDays';
import UpgradeRequest from '../components/UpgradeRequest';
import { TallyView, StakesPanel } from '../components/PointsTally';
import { tallyGames } from '../../functions/_settle.js';
import SidesSheet from '../scorecard/SidesSheet.jsx';
import SideResult from '../components/SideResult.jsx';
import { aloneNow, aloneWords, canHaveSides, cardLines, overWords, sidesText, turnAt } from '../lib/sides.js';
import { firstDone, setSides, sidesStay } from '../../functions/_partners.js';
import { FreeExpired, FreeKeptLine, FreeHeldLine, PlanHoldLine } from '../components/FreeRetention';
import LegalLinks from '../components/LegalLinks.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function toNum(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? n : def; }

function formatToPar(v) {
  if (v === 0) return 'E';
  return v > 0 ? `+${v}` : `${v}`;
}

// Beside a name on the hole being played: how many strokes in all, and
// whether one falls here. Two games that give them differently each say so.
function StrokesHere({ plan, id, hole }) {
  const mine = plan.filter((s) => Object.keys(s.by[id] || {}).length);
  if (!mine.length) return null;
  const here = mine.filter((s) => s.by[id][hole]).map((s) => {
    const n = s.by[id][hole];
    return `${n > 0 ? (n === 1 ? 'a stroke here' : `${n} strokes here`) : 'gives one back here'}${plan.length > 1 ? ` (${s.games.map(gameName).join(', ')})` : ''}`;
  });
  return (
    <small>
      {plan.length === 1 && strokeTotal(mine[0].by[id]) > 0 && ` gets ${strokeTotal(mine[0].by[id])}`}
      {here.length > 0 && <b className="sc-here"> {plan.length === 1 && strokeTotal(mine[0].by[id]) > 0 ? '· ' : ''}{here.join(', ')}</b>}
    </small>
  );
}

// What this card needs from its holes. ctx: from useCard.
function rulesFor(ctx) {
  const teams = ctx?.teams || [];
  const games = ctx?.event?.enabled_games || [];
  const bbb = ['bingo', 'bango', 'bongo'].filter((g) => games.includes(g));
  // Partners who switch: their first match begins on the hole they start on.
  const first = ctx?.bet_config?.partners?.sides?.length === 3 && teams.every((t) => t.starting_hole === teams[0].starting_hole) ? teams[0]?.starting_hole : 1;
  return {
    order: playOrder(first || 1, ctx?.holes?.length || 18),
    isFull: (h) => teams.every((t) => t.scores[h] != null),
    hasAny: (h) => teams.some((t) => t.scores[h] != null),
    // Stay on a hole that still wants a pick after its scores.
    turns: (h) => !games.includes('jeff_martin')
      && bbb.every((g) => ctx.bbb?.[h]?.[g])
      && (!games.includes('wolf') || (ctx.wolf_picks || []).some((w) => w.hole_number === h)),
  };
}

// ── BBB hole assigner ─────────────────────────────────────────────────────────

function BBBRow({ label, emoji, gameType, teams, holeNum, currentTeamId, onAssign, disabled }) {
  return (
    <div className="ms-bbb-row">
      <div className="ms-bbb-label">{emoji} {label}</div>
      <div className="ms-bbb-buttons">
        {teams.map(t => (
          <button
            key={t.id}
            className={`ms-bbb-btn ${currentTeamId === t.id ? 'ms-bbb-active' : ''}`}
            onClick={() => onAssign(gameType, currentTeamId === t.id ? null : t.id)}
            disabled={disabled}
          >
            {t.team_name}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

// FL-50: on the main scorer link, the organizer can share each group's link
// from the course.
function GroupLinks({ groups, showToast }) {
  const [open, setOpen] = useState(false);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const copy = (text, msg) => {
    navigator.clipboard.writeText(text).then(() => showToast(msg)).catch(() => window.prompt('Copy this', text));
  };
  const all = groups.map((g) => `${g.label}: ${origin}${g.scorer_url}`).join('\n');
  return (
    <div className="ms-group-links">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide group links' : `Group links (${groups.length})`}
      </button>
      {open && (
        <div className="ms-group-list">
          {groups.map((g) => (
            <div key={g.scorer_url} className="ms-group-row">
              <span>{g.label} · {g.count} {g.count === 1 ? 'player' : 'players'}</span>
              <button type="button" className="copy-btn" onClick={() => copy(`${origin}${g.scorer_url}`, `${g.label} link copied`)}>Copy</button>
              {navigator.share && (
                <button type="button" className="copy-btn" onClick={() => navigator.share({ title: g.label, url: `${origin}${g.scorer_url}` }).catch(() => {})}>Share</button>
              )}
            </div>
          ))}
          <button type="button" className="copy-btn" onClick={() => copy(all, 'All group links copied')}>Copy all links</button>
        </div>
      )}
    </div>
  );
}

export default function MatchScorer() {
  usePageTitle('Scorecard');
  const { scorerToken } = useParams();
  const [toast, setToast] = useState('');
  const [showStandings, setShowStandings] = useState(false);
  const [siding, setSiding] = useState(false); // FAIR-79: changing who plays with whom
  const [pressing, setPressing] = useState(null); // the game a press is being asked about
  const [roundBusy, setRoundBusy] = useState(false);
  const [groupCode, setGroupCode] = useState(null); // FL-14
  const [upgrading, setUpgrading] = useState(false); // FL-18 locked Rematch
  const [hideDayOf, setHideDayOf] = useState(false); // FL-22
  const [showStakes, setShowStakes] = useState(false); // FL-21
  const navigate = useNavigate();

  const toastTimer = useRef(null);
  const showToast = (msg, ms = 2500) => {
    if (!msg) return;
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(''), ms);
  };

  // FL-84: the card is the server's, plus what still waits on this phone.
  const card = useCard({
    kind: 'group',
    token: scorerToken,
    onNews: (n) => showToast(n.type === 'dropped' ? n.message
      : overruledNote(n.boxes, (b) => ctxRef.current?.teams.find((t) => t.id === b.team)?.team_name), NEWS_MS),
  });
  const { ctx } = card;
  const load = card.refresh;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const scoring = useScoring({ card, token: scorerToken, rules: rulesFor });
  const { hole: selectedHole, goTo } = scoring;

  // FL-18: a paid group's phone remembers its scorecard so the season
  // page can offer Rematch on earlier rounds.
  const paidGroup = !!(ctx?.group_round && !ctx.self_serve && !ctx.group);
  const seasonOrg = paidGroup ? orgSlugFromLinks(ctx.links) : null;
  useEffect(() => {
    if (paidGroup) saveGroupScorer(seasonOrg, `/match/${scorerToken}`);
  }, [paidGroup, seasonOrg, scorerToken]);

  // FL-86: the phone that started the trip follows it from day to day, so
  // its saved scorecard and group code stay with the newest day opened.
  const trip = ctx?.trip || null;
  const newestDay = !!trip && !trip.next?.scorer_url && card.of === scorerToken;
  const boardUrl = ctx?.links?.leaderboard_url;
  useEffect(() => {
    if (!newestDay || !seasonOrg || orgSlugFromLinks(savedFreeRound()) !== seasonOrg) return;
    saveFreeRound({ scorer_url: `/match/${scorerToken}`, ...(boardUrl ? { leaderboard_url: boardUrl } : {}) });
  }, [newestDay, seasonOrg, boardUrl, scorerToken]);

  // FL-88: so does a season group's phone. A Rematch somebody else tapped is
  // this phone's round too, once it's opened here. An old card changes nothing.
  const onNow = paidGroup && !trip && ctx.event?.status === 'live' && card.of === scorerToken;
  const whoPlays = onNow ? JSON.stringify((ctx.teams || []).map((t) => t.team_name)) : '[]';
  useEffect(() => {
    const had = savedFreeRound();
    if (!onNow || !seasonOrg || orgSlugFromLinks(had) !== seasonOrg || had.scorer_url === `/match/${scorerToken}`) return;
    keepRound(seasonOrg, { scorer_url: `/match/${scorerToken}`, leaderboard_url: boardUrl }, JSON.parse(whoPlays));
  }, [onNow, seasonOrg, boardUrl, scorerToken, whoPlays]);

  useEffect(() => { setPressing(null); }, [selectedHole]);

  if (card.state === 'loading') return <div className="score-page"><div className="loading">Loading...</div></div>;
  if (card.state === 'nosignal') return <NoSignal onRetry={card.refresh} waiting={card.rows.length} />;
  if (card.state === 'gone' && card.error?.expired) return <FreeExpired />;
  if (card.state === 'gone') return (
    <div className="score-page">
      <div className="card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⛳</div>
        <h2 style={{ color: 'var(--red-500)', marginBottom: '0.5rem' }}>Invalid Link</h2>
        <p style={{ color: 'var(--slate-500)' }}>This scorer link is not valid.</p>
        <KeptOnPhone waiting={card.rows.length} />
      </div>
    </div>
  );
  if (!ctx || selectedHole === null) return null;

  const { event, holes, teams, bbb: bbbByHole, wolf_picks: wolfPicks = [], presses = [], bet_config: betConfig = {}, jm_show_mulligans: jmShowMulligans = true } = ctx;
  const enabledGames = event.enabled_games || ['stroke_play'];
  const hasBBB = enabledGames.includes('bingo') && enabledGames.includes('bango') && enabledGames.includes('bongo');
  const hasWolf = enabledGames.includes('wolf');
  const hasJM = enabledGames.includes('jeff_martin');

  const handleSetYourHole = async (teamId, playerIndex) => {
    const answer = await card.saveBoxes('your-hole', selectedHole, { [yourHoleCell(teamId, selectedHole)]: playerIndex });
    showToast(savedNote(answer, playerIndex === null ? 'Cleared' : 'Saved ✓'));
  };

  const handleMulliganDelta = async (teamId, playerIndex, delta) => {
    const answer = await card.addOne('mulligan', { team_id: teamId, player_index: playerIndex, hole_number: selectedHole, delta }, `${teamId}:${playerIndex}`, `${teams.find((t) => t.id === teamId)?.players?.[playerIndex] || 'player'}: mulligan ${delta > 0 ? 'used' : 'taken back'}`);
    if (answer.dropped) return; // the reason is already on screen
    showToast(savedNote(answer, delta > 0 ? 'Mulligan logged ✓' : 'Mulligan removed'));
  };
  // Everything this card shows about the games, worked out like the board.
  const round = cardRound(ctx);
  const ownBy = round.ownStrokes;
  const plan = round.strokes;
  // FAIR-79: a match between sides. Golfers stand under their side.
  const between = round.results.partners || null;
  // Partners who switch: the sides are those of the hole that is showing.
  const turn = turnAt(between, selectedHole);
  const sidesNow = turn?.sides || between?.sides;
  const bySide = (game) => !!between && (between.turns ? game === 'match_play' : game !== 'skins'); // a press in it is the side's
  const inOrder = between ? [...sidesNow.flatMap((s, i) => s.ids.map((id) => ({ t: teams.find((t) => t.id === id), side: i }))).filter((x) => x.t), ...teams.filter((t) => !sidesNow.some((s) => s.ids.includes(t.id))).map((t) => ({ t, side: null }))] : teams.map((t) => ({ t, side: null }));

  // Free groups run their own round from this link: start a draft round,
  // finish it so it counts in the season, then play the next one.
  const selfServe = !!ctx.self_serve;
  const isTrip = ctx.plan?.id === 'trip'; // FL-86: days, no season table, no rematch
  // FL-18: every group plan runs its own rounds here; paid ones rematch.
  // FL-50: a group link (one foursome of a split round) scores only; the
  // main link starts, finishes and rematches the round.
  const inGroup = !!ctx.group;
  const groupRound = (selfServe || !!ctx.group_round) && !inGroup;
  const canRematch = !!ctx.plan?.rematch;
  // FL-62: a Free group held by an open upgrade request plays its next
  // round inside the same group (the server decides).
  const canPlayNext = !canRematch && !!ctx.can_play_next;
  const links = ctx.links || {};
  // FL-66: send the finished round to the group chat. The phone's share
  // sheet when there is one, else copy. Built from what this page shows.
  const shareResult = async () => {
    const short = ctx.plan?.id === 'group_free' || event.name_display === 'short';
    const url = `${window.location.origin}${links.leaderboard_url}/results`;
    const text = shareText(resultLine({ results: round.results, short }), url);
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); showToast('Result copied'); } catch { showToast(text); }
  };
  const orgSlug = orgSlugFromLinks(links);
  // FL-14: the group code that gets a group back to its round (FL-52: any
  // group plan, not only Free). Shown
  // only if this phone started the group (or made the code); otherwise the
  // scorer can make a new one, which replaces the old code.
  const saved = savedFreeRound();
  const savedCode = saved && saved.scorer_url === `/match/${scorerToken}` ? saved.group_code : (saved?.group_code && saved?.season_url && saved.season_url === links.season_url ? saved.group_code : null);
  const tripCode = trip && orgSlug && orgSlugFromLinks(saved) === orgSlug ? saved?.group_code : null; // FL-86: no season page to match on
  const shownCode = groupCode || savedCode || tripCode;
  const makeGroupCode = async () => {
    // FL-52: paid groups may already have a code on another phone, so ask
    // before replacing it. Free asks only when this phone has one.
    if (!selfServe && !savedCode && !tripCode && !window.confirm('This makes a new code and stops any older code your group has.')) return;
    if ((savedCode || tripCode) && !window.confirm('Make a new group code? Your old code will stop working.')) return;
    try {
      const r = await api.matchGroupCode(scorerToken);
      setGroupCode(r.group_code);
      saveFreeRound({ scorer_url: `/match/${scorerToken}`, season_url: links.season_url, leaderboard_url: links.leaderboard_url, players: teams.map((t) => t.team_name), group_code: r.group_code });
    } catch (e) { showToast('Error: ' + e.message); }
  };
  const handleRound = async (action) => {
    // FL-35: a Free round has no lasting season table (kept 72 hours).
    const short = holesComplete < holes.length ? ` ${holesComplete} of ${holes.length} holes have everyone's score.` : '';
    // A hole left blank is decided by the finish, the last one too: say so.
    const blank = finishWords(round).map((l) => ` ${l}`).join('');
    if (action === 'finish' && !window.confirm(`Finish the round?${short}${blank} ${selfServe || isTrip ? 'Scores lock.' : 'Scores lock and the round goes into your season table.'}`)) return;
    setRoundBusy(true);
    try {
      // Everything on this phone goes in before the round locks (FL-84).
      let off = [];
      if (action === 'finish') {
        const sent = await card.sendAll();
        if (sent.holds.length) { showToast(holdsNote(sent.holds, 'finished'), NEWS_MS); return; }
        off = sent.off;
      }
      const r = await api.matchRound(scorerToken, action);
      if (action === 'rematch' && r.scorer_url) {
        if (selfServe) saveFreeRound({ ...r, players: teams.map((t) => t.team_name) });
        else keepRound(orgSlugFromLinks(r), r, teams.map((t) => t.team_name));
        navigate(r.scorer_url);
        return;
      }
      if (r.status) card.patch((c) => ({ ...c, event: { ...c.event, status: r.status, locked_at: r.locked_at || c.event.locked_at } }));
      if (off.length) showToast("Round finished. A score for a player who isn't on the card anymore was left out.", NEWS_MS);
      else showToast(action === 'start' ? 'Round started' : 'Round finished');
      await load();
    } catch (e) {
      // The answer may have been lost on the way: show what the server has.
      const now = (await load())?.event?.status;
      if (action === 'finish' && now === 'completed') showToast('Round finished');
      else showToast(e.fromServer ? 'Error: ' + e.message : 'No signal. Try again in a moment.');
    }
    finally { setRoundBusy(false); }
  };

  const isLocked = !!event.locked_at || event.status === 'completed';
  const isNotLive = event.status !== 'live' && event.status !== 'completed';
  const currentHolePar = holes.find(h => h.hole_number === selectedHole)?.par ?? 4;
  const currentBBB = bbbByHole[selectedHole] || {};

  // Wolf state
  const wolfPickMap = {};
  wolfPicks.forEach(wp => { wolfPickMap[wp.hole_number] = wp; });
  const currentWolf = wolfPickMap[selectedHole];
  const wolfOrder = teams.length > 0 ? teams[(selectedHole - 1) % teams.length] : null;

  const handleWolfPick = async (partnerId) => {
    const answer = await card.saveBoxes('wolf', selectedHole, {
      [wolfCell(selectedHole)]: { wolf_team_id: wolfOrder.id, partner_team_id: partnerId },
    });
    showToast(savedNote(answer, partnerId ? `Wolf picked partner` : `🐺 LONE WOLF!`));
  };

  // FL-93: who pressed comes from the question, never from the first name.
  const handlePress = async (gameType, teamId) => {
    const side = !bySide(gameType) ? null : sidesNow.find((s) => s.ids.includes(teamId));
    const name = side?.name || teams.find((t) => t.id === teamId)?.team_name || '';
    // One press for a side, whoever of the two calls it (the server checks too).
    if (side && presses.some((p) => p.game_type === gameType && Number(p.hole_number) === selectedHole && side.ids.includes(p.team_id))) { showToast('Your side already pressed this.'); return; }
    const answer = await card.addOne('press', { team_id: teamId, game_type: gameType, hole_number: selectedHole }, undefined, `${name}: ${pressName(gameType)} press`);
    if (answer.dropped) return;
    showToast(savedNote(answer, `${name} pressed ${pressName(gameType)} from hole ${selectedHole}`));
  };
  // Only the bets that are on: no front nine press once the front is over.
  const pressGames = pressesOn(enabledGames, selectedHole, holes.length);

  // Count holes with all scores entered
  const holesComplete = holes.filter(h =>
    teams.every(t => t.scores[h.hole_number] != null)
  ).length;

  // Somebody on the card may never have shown up: then no hole has everyone's
  // score, and the round must still have an end (FL-101).
  const anyScore = teams.some((t) => Object.values(t.scores).some((v) => v != null));
  const anyWaiting = teams.some((t) => Object.keys(t.waiting || {}).length > 0);
  const canScore = !isLocked && !isNotLive;
  const tapScore = (teamId, v) => scoring.tap('hole', holeCell(teamId, selectedHole), v);
  const riding = skinsRiding(ctx, round.results);
  const left = riding ? null : skinsLeft(ctx, round.results);
  const orderOf = (id) => { const from = teams.find((t) => t.id === id)?.starting_hole; return from ? getHoleOrder(from, holes.length) : event.hole_order || null; };
  const playing = orderOf(teams[0]?.id) || holes.map((h) => h.hole_number);
  const placeOf = Object.fromEntries(playing.map((h, i) => [h, i]));
  const matchLines = cardLines(between, selectedHole);
  const sideNotes = !between ? [] : [
    turn?.first && !isLocked && turn.words,
    overWords(between, enabledGames, isLocked, selectedHole),
    ...aloneNow(between, selectedHole, Object.fromEntries(teams.map((t) => [t.id, t.scores])), placeOf, isLocked),
    !anyScore && ctx.settle_allowed && aloneWords(between.sides.map((s) => s.names), betConfig.values, betConfig.unit),
  ].filter(Boolean);
  // Who can change the sides: the main link, three or four single golfers, a
  // plan that has them. Hidden once the server would say no anyway.
  const maySide = !inGroup && !isLocked && ctx.sides_ok && canHaveSides(enabledGames, teams.length) && teams.every((t) => t.players.length <= 1)
    && !sidesStay({ ...event, bet_config_json: JSON.stringify(betConfig) }, teams, presses, !!between?.turns && firstDone(teams.map((t) => t.id), teams.flatMap((t) => Object.entries(t.scores).filter(([, v]) => v != null).map(([h]) => ({ team_id: t.id, hole_number: h }))), holes.length, playing));
  const saveSides = async (sides, switching) => {
    await api.saveMatchSides(scorerToken, sides, switching);
    card.patch((c) => ({ ...c, bet_config: JSON.parse(setSides(JSON.stringify(c.bet_config || {}), sides, switching)) }));
    showToast(sides ? (switching ? 'Saved. The partners switch.' : 'Saved. The match is counted with these sides.') : 'Saved. Everyone plays for themselves.');
    load();
  };
  const seeCard = () => document.getElementById('sc-full')?.scrollIntoView({ behavior: 'smooth' });
  const parOf = Object.fromEntries(holes.map((h) => [h.hole_number, h.par]));
  const toParOf = (t) => Object.entries(t.scores).reduce((n, [h, v]) => n + v - toNum(parOf[h] ?? 4), 0);

  const saveOrder = async (order) => {
    const r = await api.saveStrokeOrder(scorerToken, { order });
    card.patch((c) => ({ ...c, holes: r.holes }));
    showToast('Saved. The strokes are on your card\u2019s holes now.');
  };

  const handleBBBAssign = async (gameType, teamId) => {
    const answer = await card.saveBoxes('bbb', selectedHole, { [gameCell(selectedHole, gameType)]: teamId });
    if (!answer.sent) showToast(savedNote(answer));
  };

  return (
    <div className="ms-page sc-page">
      <header className="sc-top">
        {groupRound && <Link className="sc-back" to={`/group/${scorerToken}`} aria-label="Your group's page">‹</Link>}
        <div className="sc-top-t">
          <h1 className="ms-event-name">{event.name}</h1>
          <small className="ms-event-meta">
            {[trip && `Day ${trip.day}`, event.date, inGroup && `${ctx.group.label}, ${ctx.group.count} ${ctx.group.count === 1 ? 'player' : 'players'}`, `${holesComplete} of ${holes.length} holes in`].filter(Boolean).join(' · ')}
          </small>
        </div>
        <SyncStatusPill card={card} />
      </header>
      <StaleNote show={card.stale} />

      {/* FL-50: group link note, or the group links on the main link */}
      {inGroup && (
        <div className="ms-group-note">
          The organizer starts and finishes the round. Standings here show your group
          {links.leaderboard_url ? <>; <a href={links.leaderboard_url}>see the full leaderboard</a></> : ''}.
        </div>
      )}
      {!inGroup && Array.isArray(ctx.groups) && ctx.groups.length > 0 && (
        <GroupLinks groups={ctx.groups} showToast={showToast} />
      )}

      {/* Status banners */}
      {isLocked && (
        <div className="locked-banner">
          🔒 Round complete — scores are final
          {links.leaderboard_url && <><br /><a className="results-link" href={`${links.leaderboard_url}/results`}>See final results</a></>}
        </div>
      )}
      {isLocked && between && ['match_play', 'nassau'].map((g) => <SideResult key={g} results={round.results} game={g} />)}
      {isNotLive && (
        <div className="locked-banner" style={{ background: 'var(--slate-100)', borderColor: 'var(--slate-200)' }}>
          {groupRound || trip ? (
            <>
              Round hasn't started yet.{' '}
              <button className="btn btn-primary btn-sm" disabled={roundBusy} onClick={() => handleRound('start')}>Start the round</button>
            </>
          ) : "Round hasn't started yet. Check back soon!"}
        </div>
      )}

      {/* FL-22: before the round, the day-of card (group scorers can set the tee time) */}
      {event.status === 'draft' && ctx.day_of && (hideDayOf ? (
        <div className="dayof-collapsed">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHideDayOf(false)}>Before you tee off</button>
        </div>
      ) : (
        <DayOfCard
          eventName={event.name}
          dayOf={ctx.day_of}
          peopleLabel="Playing"
          onHide={() => setHideDayOf(true)}
          timeEditor={groupRound ? (
            <TeeTimeEditor
              value={ctx.day_of.event_time || ''}
              onSave={async (t) => { await api.matchRound(scorerToken, 'set_time', { start_time: t }); await load(); }}
            />
          ) : null}
        />
      ))}

      {/* Score entry: one tap, one saved score (FL-93) */}
      {canScore && (
        <section className="sc-entry" aria-label={`Hole ${selectedHole}`}>
          <HoleBar hole={selectedHole} par={currentHolePar} onStep={scoring.step}
            more={hasWolf && wolfOrder ? `${wolfOrder.team_name} is the wolf` : ''} />
          {turn && <p className="sc-turn">{holesText({ holes: turn.holes, from_hole: turn.holes[0], to_hole: turn.holes.at(-1) }).replace(/^h/, 'H')}: {sidesText(sidesNow.map((s) => s.names))}</p>}
          {inOrder.map(({ t, side }, at) => {
              const yourHoleIdx = (t.your_holes || {})[selectedHole];
              const teamMulligans = t.mulligans || {};
              const any = Object.keys(t.scores).length > 0;
              return (
                <React.Fragment key={t.id}>
                {side != null && inOrder[at - 1]?.side !== side && <h3 className="sc-side">{sidesNow[side].ids.length > 1 ? sidesNow[side].name : `${sidesNow[side].name}, alone`}</h3>}
                <div className="ms-score-row sc-player" data-team={t.id}>
                  <div className="sc-player-name">
                    <span>{t.team_name}<StrokesHere plan={plan} id={t.id} hole={selectedHole} /></span>
                    {any && <span className="sc-soft">{formatToPar(toParOf(t))}</span>}
                  </div>
                  <ScorePad name={t.team_name} hole={selectedHole} par={currentHolePar} value={t.scores[selectedHole] ?? null}
                    waiting={!!t.waiting?.[selectedHole]} onPick={(v) => tapScore(t.id, v)} />

                  {hasJM && t.players && t.players.length > 0 && (
                    <div style={{ marginTop: '0.4rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.85rem' }}>
                      <span style={{ color: 'var(--slate-500)' }}>Your hole:</span>
                      {t.players.map((name, idx) => (
                        <button
                          key={idx}
                          className={`btn btn-sm ${yourHoleIdx === idx ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => handleSetYourHole(t.id, yourHoleIdx === idx ? null : idx)}
                        >
                          {name || `P${idx + 1}`}
                        </button>
                      ))}
                      {jmShowMulligans && t.players.length > 0 && (
                        <details style={{ marginLeft: 'auto' }}>
                          <summary style={{ cursor: 'pointer', fontSize: '0.8rem', color: 'var(--slate-500)' }}>Mulligans</summary>
                          <div style={{ marginTop: '0.3rem', display: 'grid', gap: '0.25rem' }}>
                            {t.players.map((name, idx) => {
                              const mc = teamMulligans[idx]?.used_count || 0;
                              return (
                                <div key={idx} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.8rem' }}>
                                  <span style={{ flex: 1 }}>{name || `P${idx + 1}`}</span>
                                  <span style={{ color: 'var(--slate-500)' }}>{mc}</span>
                                  <button className="btn btn-secondary btn-sm" onClick={() => handleMulliganDelta(t.id, idx, -1)} disabled={mc === 0}>−</button>
                                  <button className="btn btn-secondary btn-sm" onClick={() => handleMulliganDelta(t.id, idx, +1)}>+</button>
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
                </React.Fragment>
              );
          })}
          {matchLines.length > 0 && <div className="sc-match" data-testid="match-line" aria-live="polite">{matchLines.map((l) => <p key={l.key}>{l.text}</p>)}</div>}
          {between && sideNotes.map((l) => <p key={l} className="sc-soft sc-side-note">{l}</p>)}
          <button type="button" className="sc-strip" aria-expanded={showStandings} onClick={() => setShowStandings((v) => !v)}>
            <span>{riding ? <><b>{riding} skins</b> on the {ridesOnLast(ctx, round.results) ? 'last' : 'next'} hole</> : left ? <><b>{left} {left === 1 ? 'skin' : 'skins'}</b> nobody won</> : <b>Standings</b>}</span>
            <span className="sc-soft">{showStandings ? 'Close' : riding ? 'Standings ›' : 'See ›'}</span>
          </button>
        </section>
      )}
      {!canScore && (
        <button type="button" className="sc-strip" aria-expanded={showStandings} onClick={() => setShowStandings((v) => !v)}>
          <span><b>Standings</b></span><span className="sc-soft">{showStandings ? 'Close' : 'See ›'}</span>
        </button>
      )}
      {/* Standings panel */}
      {showStandings && (
        <Standings results={round.results} inGroup={inGroup} />
      )}
      <BlankHoles round={round} finished={event.status === 'completed'} />
      {maySide && (
        <p className="sc-sides"><span>{between?.turns ? 'Partners switch' : between ? sidesText(between.sides.map((s) => s.names)) : 'Everyone for themselves'}</span>
          <button type="button" className="sc-link" onClick={() => setSiding(true)}>{between ? 'Change sides' : teams.length === 3 ? 'Play 1 v 2' : 'Play 2 v 2'}</button></p>
      )}
      {siding && <SidesSheet golfers={teams.map((t) => ({ id: t.id, name: t.team_name }))} sides={between?.sides.map((s) => s.ids) || null} switching={!!between?.turns} holes={holes.length} maySwitch={!!ctx.switch_ok} games={enabledGames} started={anyScore} onSave={saveSides} onClose={() => setSiding(false)} />}
      <Strokes plan={plan} teams={teams} holes={holes} open={!anyScore} onSave={!inGroup && !isLocked ? saveOrder : null} />
      {showStandings && ctx.tally && (
        <div className="pt-card"><h3>{ctx.tally.title}</h3><TallyView tally={ctx.tally} compact /></div>
      )}

      {/* BBB assignment */}
      {hasBBB && !isLocked && !isNotLive && (
        <div className="ms-bbb-card">
          <div className="ms-bbb-header">Hole {selectedHole} · Bingo Bango Bongo</div>
          <BBBRow
            label="Bingo" emoji="🟢" gameType="bingo"
            teams={teams} holeNum={selectedHole}
            currentTeamId={currentBBB.bingo || null}
            onAssign={handleBBBAssign}
          />
          <BBBRow
            label="Bango" emoji="🎯" gameType="bango"
            teams={teams} holeNum={selectedHole}
            currentTeamId={currentBBB.bango || null}
            onAssign={handleBBBAssign}
          />
          <BBBRow
            label="Bongo" emoji="🏌️" gameType="bongo"
            teams={teams} holeNum={selectedHole}
            currentTeamId={currentBBB.bongo || null}
            onAssign={handleBBBAssign}
          />
        </div>
      )}

      {/* Wolf Picker */}
      {hasWolf && !isLocked && !isNotLive && (
        <div className="ms-bbb-card" style={{ borderLeft: '3px solid #f59e0b' }}>
          <div className="ms-bbb-header">🐺 Hole {selectedHole} · Wolf</div>
          <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '0.75rem' }}>
            Wolf: <strong>{wolfOrder?.team_name || '—'}</strong>
            {currentWolf && (
              <span> → {currentWolf.partner_team_id
                ? teams.find(t => t.id === currentWolf.partner_team_id)?.team_name || '?'
                : '🐺 LONE WOLF'
              }</span>
            )}
          </div>
          {wolfOrder && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {teams.filter(t => t.id !== wolfOrder.id).map(t => (
                <button
                  key={t.id}
                  className={`ms-bbb-btn ${currentWolf?.partner_team_id === t.id ? 'ms-bbb-active' : ''}`}
                  onClick={() => handleWolfPick(t.id)}
                >
                  {t.team_name}
                </button>
              ))}
              <button
                className={`ms-bbb-btn ${currentWolf && !currentWolf.partner_team_id ? 'ms-bbb-active' : ''}`}
                style={{ background: currentWolf && !currentWolf.partner_team_id ? '#f59e0b' : undefined,
                         color: currentWolf && !currentWolf.partner_team_id ? 'white' : undefined,
                         fontWeight: 700 }}
                onClick={() => handleWolfPick(null)}
              >
                🐺 LONE WOLF
              </button>
            </div>
          )}
        </div>
      )}

      {/* Press: asks who, then confirms (FL-93) */}
      {canScore && pressGames.length > 0 && (!inGroup || presses.length > 0) && (
        <div className="ms-bbb-card">
          <div className="ms-bbb-header">Press</div>
          {!inGroup && ( // the server takes a press from the main link only
            <>
              <p className="sc-soft">Start a second game from hole {selectedHole}. It can't be taken back.</p>
              <div className="sc-pick">
                {pressGames.map((g) => <button key={g} type="button" onClick={() => setPressing(g)}>Press {PRESS_NAMES[g]}</button>)}
              </div>
            </>
          )}
          {pressing && (
            <PressSheet game={pressing} hole={selectedHole} holes={holes.length} until={turn && bySide(pressing) ? turn.holes.at(-1) : null} teams={bySide(pressing) ? sidesNow.map((s) => ({ id: s.ids.find((id) => teams.some((t) => t.id === id)), team_name: s.name })).filter((s) => s.id) : teams} orderOf={orderOf} onClose={() => setPressing(null)} onPress={(who) => handlePress(pressing, who)} />
          )}
          {presses.length > 0 && (
            <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--slate-500)' }}>
              <strong>Active presses:</strong>
              {between && between.matches.filter((m) => m.press).map((m) => <div key={m.key}>{(m.sides || between.sides)[m.pressed_by].name} pressed {pressName(m.game_type)} from hole {m.from_hole}</div>)}
              {presses.filter((p) => !bySide(p.game_type)).map((p, i) => (
                <div key={i}>{teams.find(t => t.id === p.team_id)?.team_name || '?'} pressed {pressName(p.game_type)} from hole {p.hole_number}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* The card, nine holes at a time. Tap a hole to fix it. */}
      <section className="sc-full" id="sc-full" aria-label="Full card">
        <h2>Full card</h2>
        {canScore && <p className="sc-soft">Tap a hole to fix it.</p>}
        <CardTable holes={holes} hole={canScore ? selectedHole : null} onPick={canScore ? goTo : null}
          rows={teams.map((t) => ({ id: t.id, name: t.team_name, scores: t.scores, waiting: t.waiting, strokes: plan[0]?.by[t.id] }))} />
        {plan.length > 0 && <p className="sc-soft sc-dot-key">A dot is a stroke{plan.length > 1 ? ` in ${plan[0].games.map(gameName).join(', ')}` : ''}.</p>}
        <p className="sc-totals">{teams.filter((t) => Object.keys(t.scores).length).map((t) => {
          const gross = Object.values(t.scores).reduce((x, y) => x + y, 0);
          return <span key={t.id}><b>{t.team_name}</b> {gross}{ownBy[t.id] && Object.keys(ownBy[t.id]).length ? `, net ${gross - Object.keys(t.scores).reduce((n, h) => n + (ownBy[t.id][h] || 0), 0)}` : ''}</span>;
        })}</p>
        <WaitingLegend show={anyWaiting} loose={card.rows.some((r) => r.loose)} />
      </section>

      {/* FL-21: points tally (paid groups, FL-29 switch on); Free sees it locked */}
      {!inGroup && tallyGames(enabledGames, !!between).length > 0 && (ctx.settle_allowed ? (
        <div className="pt-card" data-testid="tally-card">
          <h3>Points tally</h3>
          {ctx.tally ? <TallyView tally={ctx.tally} eventName={event.name} /> : (
            <p className="pt-note">Set a value per point and this shows who's up and who's down, with the fewest hand-offs to square up.</p>
          )}
          <div className="pt-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowStakes((v) => !v)}>
              {showStakes ? 'Close' : ctx.tally ? 'Change values' : 'Set values'}
            </button>
          </div>
          {showStakes && (
            <StakesPanel
              scorerToken={scorerToken} enabledGames={enabledGames} betConfig={betConfig} sides={between}
              onSaved={() => { setShowStakes(false); load(); }}
            />
          )}
        </div>
      ) : selfServe && orgSlug ? (
        <div className="pt-card">
          <button type="button" className="btn btn-secondary btn-sm ms-locked" onClick={() => setUpgrading(true)}>🔒 Points tally comes with Foursome</button>
        </div>
      ) : null)}

      {groupRound && (
        <div className="ms-self-serve">
          {ctx.free_held_until && <FreeHeldLine until={ctx.free_held_until} />}
          {ctx.plan_hold && <PlanHoldLine hold={ctx.plan_hold} />}
          {!ctx.free_held_until && ctx.free_expires_at && <FreeKeptLine expiresAt={ctx.free_expires_at} onUpgrade={orgSlug ? () => setUpgrading(true) : undefined} />}
          {event.status === 'live' && (
            <>
              <p>{holesComplete === holes.length ? 'Every hole is in. ' : ''}{selfServe ? "Finish the round when you're done to lock the scores." : isTrip ? `Finish the round when you're done to lock the scores.${trip && trip.day < trip.days && !trip.next?.scorer_url ? ` Then start Day ${trip.day + 1} here.` : ''}` : "Finish the round when you're done so it counts in your season table."}</p>
              <button className="btn btn-primary" disabled={roundBusy || !anyScore} onClick={() => handleRound('finish')}>Finish round</button>
            </>
          )}
          {trip && event.status === 'completed' && (
            <TripDays key={scorerToken} trip={trip} scorerToken={scorerToken} holes={holes.length} teams={teams} locked={!!ctx.plan_hold?.locked} refresh={load} />
          )}
          {trip && event.status !== 'completed' && trip.next?.status === 'live' && <NextDayLink next={trip.next} />}
          {event.status === 'completed' && canRematch && (
            <>
              <p><strong>Same time next week?</strong> Rematch starts a new round with the same players, course, pars and games.</p>
              <button className="btn btn-primary" disabled={roundBusy} onClick={() => handleRound('rematch')}>Rematch</button>
              <p><Link to={`/group/${scorerToken}/start`}>Somebody missing, or another game? Pick who's here</Link></p>
            </>
          )}
          {event.status === 'completed' && canPlayNext && (
            <>
              <p>Your upgrade request is in, so this group is kept. Play your next round here and it's kept too.</p>
              <button className="btn btn-primary" disabled={roundBusy} onClick={() => handleRound('rematch')}>Play the next round</button>
            </>
          )}
          {event.status === 'completed' && !isTrip && !canRematch && !canPlayNext && (
            <>
              <p>Playing again? Start a new free round, or upgrade to keep your group, its season and one-tap rematches.</p>
              <p className="ms-upgrade-moment">On Foursome, this round would be on your season table.</p>
              <div className="ms-round-actions">
                <a className="btn btn-primary" href={START_AGAIN}>Start a new free round</a>
                {orgSlug && (
                  <button type="button" className="btn btn-secondary ms-locked" onClick={() => setUpgrading(true)}>🔒 Rematch: upgrade to keep your group</button>
                )}
              </div>
            </>
          )}
          {event.status === 'completed' && links.leaderboard_url && (
            <div className="ms-share-result">
              <button type="button" className="btn btn-secondary" onClick={shareResult}>Share the result</button>
            </div>
          )}
          {upgrading && orgSlug && <UpgradeRequest orgSlug={orgSlug} groupName="your group" onClose={() => setUpgrading(false)} />}
          {groupRound && <div className="ms-group-code">
            {shownCode ? (
              <p>Your group code: <strong>{shownCode}</strong>. Use it on Log in to get back here from any phone.</p>
            ) : (
              <p>Want to get back here from another phone? <button type="button" className="fs-textbtn" onClick={makeGroupCode}>Get our group code</button></p>
            )}
          </div>}
          <div className="ms-self-serve-links">
            {links.leaderboard_url && <a href={links.leaderboard_url}>Leaderboard</a>}
            {links.season_url && <a href={links.season_url}>Season table</a>}
          </div>
        </div>
      )}

      <div className="ms-rules">
        <EventRules enabledGames={enabledGames} presetId={event.format_preset} skinsCarryover={betConfig.skins_carryover !== false} entries={between ? 2 : teams.length} sides={between?.turns ? 'switch' : !!between} title="How to play" intro="Tap a game to read its rules." />
      </div>

      <HelpLine />
      <LegalLinks />
      {(toast || canScore) && (
        <Dock toast={toast} card={card} onUndo={canScore ? scoring.undo : null}
          who={(l) => teams.find((t) => t.id === l.cell.split(':')[1])?.team_name || ''}>
          {canScore && (
            <>
              {groupRound && anyScore && <button type="button" className={`sc-btn${holesComplete === holes.length ? '' : ' out'}`} disabled={roundBusy} onClick={() => handleRound('finish')}>Finish</button>}
              {scoring.next != null
                ? <button type="button" className="sc-btn" onClick={() => goTo(scoring.next)}>Go to hole {scoring.next}</button>
                : <button type="button" className="sc-btn out" onClick={seeCard}>Full card</button>}
            </>
          )}
        </Dock>
      )}
    </div>
  );
}
