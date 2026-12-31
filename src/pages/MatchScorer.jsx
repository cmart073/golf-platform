import { resultLine, shareText } from '../lib/shareResult';
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useCard, useDrafts, useSaving, onTyped, savedNote, holdsNote, overruledNote, NEWS_MS } from '../offline/useCard';
import { holeCell, yourHoleCell, gameCell, wolfCell } from '../offline/card.js';
import { NoSignal, KeptOnPhone, StaleNote, WaitingLegend } from '../components/CardStates';
import SyncStatusPill from '../components/SyncStatusPill';
import { EventRules } from '../components/GameGuide';
import DayOfCard, { TeeTimeEditor } from '../components/DayOfCard';
import { START_AGAIN } from '../lib/startLinks.js';
import '../styles/season.css';
import { savedFreeRound, saveFreeRound, saveGroupScorer, orgSlugFromLinks } from '../lib/freeRound';
import TripDays, { NextDayLink } from '../components/TripDays';
import UpgradeRequest from '../components/UpgradeRequest';
import { TallyView, StakesPanel } from '../components/PointsTally';
import { TALLY_GAMES } from '../../functions/_settle.js';
import { matchPlayTitle } from '../../functions/_game_guide.js';
import { FreeExpired, FreeKeptLine, FreeHeldLine, PlanHoldLine } from '../components/FreeRetention';
import LegalLinks from '../components/LegalLinks.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';
import { matchPlayText } from '../lib/format';

// ── helpers ──────────────────────────────────────────────────────────────────

function toNum(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? n : def; }

function formatToPar(v) {
  if (v === 0) return 'E';
  return v > 0 ? `+${v}` : `${v}`;
}

// skinsCarryover false: a tied hole pays nobody (FL-26).
function computeLiveStandings(teams, holeCount, enabledGames, parByHole = {}, skinsCarryover = true) {
  const minHcp = Math.min(...teams.map(t => toNum(t.handicap_strokes)));

  // Stroke play: net score against par for the holes each team has played,
  // so a team part way round compares fairly. Teams with no scores go last.
  const strokePlay = teams.map(t => {
    const played = Object.keys(t.scores).filter(h => t.scores[h] != null);
    const gross = played.reduce((a, h) => a + t.scores[h], 0);
    const par = played.reduce((a, h) => a + toNum(parByHole[h] ?? 4), 0);
    const net = gross - par - toNum(t.handicap_strokes);
    return { team_id: t.id, team_name: t.team_name, gross, net, holes: played.length };
  }).sort((a, b) => ((b.holes > 0) - (a.holes > 0)) || a.net - b.net);

  // Skins
  let skins = null;
  if (enabledGames.includes('skins')) {
    const wins = {};
    teams.forEach(t => { wins[t.id] = 0; });
    let carry = 1;
    for (let h = 1; h <= holeCount; h++) {
      const holeScores = teams
        .map(t => {
          const s = t.scores[h];
          if (s == null) return null;
          const relHcp = toNum(t.handicap_strokes) - minHcp;
          return { team_id: t.id, team_name: t.team_name, net: s - relHcp / holeCount };
        })
        .filter(Boolean);
      if (holeScores.length < 2) continue;
      const best = Math.min(...holeScores.map(x => x.net));
      const winners = holeScores.filter(x => x.net === best);
      if (winners.length === 1) { wins[winners[0].team_id] += carry; carry = 1; }
      else if (skinsCarryover) { carry += 1; }
    }
    skins = teams.map(t => ({ team_id: t.id, team_name: t.team_name, skins: wins[t.id] }))
      .sort((a, b) => b.skins - a.skins);
  }

  // Match play
  let matchPlay = null;
  if (enabledGames.includes('match_play')) {
    const pts = {};
    teams.forEach(t => { pts[t.id] = 0; });
    for (let h = 1; h <= holeCount; h++) {
      const holeScores = teams
        .map(t => {
          const s = t.scores[h];
          if (s == null) return null;
          const relHcp = toNum(t.handicap_strokes) - minHcp;
          return { team_id: t.id, team_name: t.team_name, net: s - relHcp / holeCount };
        })
        .filter(Boolean);
      if (holeScores.length < 2) continue;
      const best = Math.min(...holeScores.map(x => x.net));
      const winners = holeScores.filter(x => x.net === best);
      const award = 1 / winners.length;
      winners.forEach(w => { pts[w.team_id] += award; });
    }
    matchPlay = teams.map(t => ({ team_id: t.id, team_name: t.team_name, points: +pts[t.id].toFixed(2) }))
      .sort((a, b) => b.points - a.points);
  }

  // BBB
  let bbb = null;
  if (enabledGames.includes('bingo') && enabledGames.includes('bango') && enabledGames.includes('bongo')) {
    const totals = {};
    teams.forEach(t => { totals[t.id] = 0; });
    bbb = { totals };
  }

  return { strokePlay, skins, matchPlay };
}

// ── Standings sidebar ─────────────────────────────────────────────────────────

function Standings({ teams, holes, enabledGames, bbbByHole, skinsCarryover = true }) {
  const holeCount = holes.length;
  const parByHole = Object.fromEntries(holes.map(h => [h.hole_number, h.par]));
  const { strokePlay, skins, matchPlay } = computeLiveStandings(teams, holeCount, enabledGames, parByHole, skinsCarryover);

  // BBB totals from bbbByHole
  const bbbTotals = {};
  teams.forEach(t => { bbbTotals[t.id] = 0; });
  if (enabledGames.includes('bingo')) {
    Object.values(bbbByHole).forEach(hole => {
      ['bingo', 'bango', 'bongo'].forEach(g => {
        if (hole[g] && bbbTotals[hole[g]] !== undefined) bbbTotals[hole[g]] += 1;
      });
    });
  }
  const bbbRows = teams
    .map(t => ({ team_id: t.id, team_name: t.team_name, points: bbbTotals[t.id] || 0 }))
    .sort((a, b) => b.points - a.points);

  const hasBBB = enabledGames.includes('bingo') && enabledGames.includes('bango') && enabledGames.includes('bongo');
  const hasStroke = enabledGames.includes('stroke_play');
  const hasNassau = enabledGames.includes('nassau');
  const hasNinePoints = enabledGames.includes('nine_points');

  // Nassau — compute front/back/overall inline (same logic as match play but segmented)
  let nassauFront = null, nassauBack = null, nassauOverall = null;
  if (hasNassau) {
    const minHcp = Math.min(...teams.map(t => toNum(t.handicap_strokes)));
    const front9End = Math.min(9, holeCount);
    const computeRange = (start, end) => {
      const pts = {};
      teams.forEach(t => { pts[t.id] = 0; });
      for (let h = start; h <= end; h++) {
        const hs = teams.map(t => {
          const s = t.scores[h];
          if (s == null) return null;
          const relHcp = toNum(t.handicap_strokes) - minHcp;
          return { team_id: t.id, team_name: t.team_name, net: s - relHcp / holeCount };
        }).filter(Boolean);
        if (hs.length < 2) continue;
        const best = Math.min(...hs.map(x => x.net));
        const winners = hs.filter(x => x.net === best);
        winners.forEach(w => { pts[w.team_id] += 1 / winners.length; });
      }
      return teams.map(t => ({ team_id: t.id, team_name: t.team_name, points: +pts[t.id].toFixed(2) }))
        .sort((a, b) => b.points - a.points);
    };
    nassauFront = computeRange(1, front9End);
    if (holeCount > 9) nassauBack = computeRange(10, holeCount);
    nassauOverall = computeRange(1, holeCount);
  }

  // Nine Points
  let ninePointsResults = null;
  if (hasNinePoints) {
    const minHcp = Math.min(...teams.map(t => toNum(t.handicap_strokes)));
    const pts = {};
    teams.forEach(t => { pts[t.id] = 0; });
    for (let h = 1; h <= holeCount; h++) {
      const hs = teams.map(t => {
        const s = t.scores[h];
        if (s == null) return null;
        return { team_id: t.id, net: s - (toNum(t.handicap_strokes) - minHcp) / holeCount };
      }).filter(Boolean);
      if (hs.length < 2) continue;
      hs.sort((a, b) => a.net - b.net);
      if (hs.length === 2) { pts[hs[0].team_id] += 6; pts[hs[1].team_id] += 3; }
      else if (hs.length === 3) {
        const allSame = hs[0].net === hs[2].net;
        if (allSame) hs.forEach(x => { pts[x.team_id] += 3; });
        else if (hs[0].net === hs[1].net) { hs.slice(0,2).forEach(x => { pts[x.team_id] += 4; }); pts[hs[2].team_id] += 1; }
        else if (hs[1].net === hs[2].net) { pts[hs[0].team_id] += 5; hs.slice(1).forEach(x => { pts[x.team_id] += 2; }); }
        else { pts[hs[0].team_id] += 5; pts[hs[1].team_id] += 3; pts[hs[2].team_id] += 1; }
      } else {
        const share = 9 / hs.length;
        hs.forEach(x => { pts[x.team_id] += share; });
      }
    }
    ninePointsResults = teams.map(t => ({ team_id: t.id, team_name: t.team_name, points: +pts[t.id].toFixed(1) }))
      .sort((a, b) => b.points - a.points);
  }

  const StandingBlock = ({ title, rows, valKey = 'points', suffix = 'pts', render }) => (
    <div className="ms-standing-block">
      <div className="ms-standing-title">{title}</div>
      {rows.map((r, i) => (
        <div key={r.team_id} className="ms-standing-row">
          <span className="ms-standing-pos">{i + 1}</span>
          <span className="ms-standing-name">{r.team_name}</span>
          <span className="ms-standing-val even">{render ? render(r[valKey]) : `${r[valKey]} ${suffix}`}</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="ms-standings">
      {hasStroke && (
        <div className="ms-standing-block">
          <div className="ms-standing-title">⛳ Stroke Play</div>
          {strokePlay.map((r, i) => (
            <div key={r.team_id} className="ms-standing-row">
              <span className="ms-standing-pos">{i + 1}</span>
              <span className="ms-standing-name">{r.team_name}</span>
              <span className={`ms-standing-val ${r.net < 0 ? 'under' : r.net > 0 ? 'over' : 'even'}`}>
                {r.holes > 0 ? formatToPar(r.net) : '—'}
              </span>
            </div>
          ))}
        </div>
      )}

      {matchPlay && <StandingBlock title={`🥊 ${matchPlayTitle(matchPlay.length)}`} rows={matchPlay} render={matchPlayText} />}
      {skins && <StandingBlock title="🏆 Skins" rows={skins} valKey="skins" suffix="🏆" />}

      {hasNassau && nassauFront && (
        <div className="ms-standing-block">
          <div className="ms-standing-title">💰 Nassau</div>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--slate-400)', marginBottom: '0.25rem' }}>FRONT 9</div>
          {nassauFront.map((r, i) => (
            <div key={r.team_id} className="ms-standing-row">
              <span className="ms-standing-pos">{i + 1}</span>
              <span className="ms-standing-name">{r.team_name}</span>
              <span className="ms-standing-val even">{r.points} pts</span>
            </div>
          ))}
          {nassauBack && (
            <>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--slate-400)', margin: '0.5rem 0 0.25rem' }}>BACK 9</div>
              {nassauBack.map((r, i) => (
                <div key={r.team_id} className="ms-standing-row">
                  <span className="ms-standing-pos">{i + 1}</span>
                  <span className="ms-standing-name">{r.team_name}</span>
                  <span className="ms-standing-val even">{r.points} pts</span>
                </div>
              ))}
            </>
          )}
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--slate-400)', margin: '0.5rem 0 0.25rem' }}>OVERALL</div>
          {nassauOverall.map((r, i) => (
            <div key={r.team_id} className="ms-standing-row">
              <span className="ms-standing-pos">{i + 1}</span>
              <span className="ms-standing-name">{r.team_name}</span>
              <span className="ms-standing-val even">{r.points} pts</span>
            </div>
          ))}
        </div>
      )}

      {ninePointsResults && <StandingBlock title="🎯 9 Points" rows={ninePointsResults} />}

      {hasBBB && <StandingBlock title="🎲 Bingo Bango Bongo" rows={bbbRows} />}
    </div>
  );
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
  const [selectedHole, setSelectedHole] = useState(1);
  const [holeErrors, setHoleErrors] = useState({}); // { team_id: message } for boxes that need fixing
  const [toast, setToast] = useState('');
  const [showStandings, setShowStandings] = useState(false);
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
  const holeRef = useRef(selectedHole);
  holeRef.current = selectedHole;
  const drafts = useDrafts(scorerToken);
  const saving = useSaving(drafts);

  // FL-86: another round's card (the trip's next day) opens on hole 1.
  useEffect(() => { setSelectedHole(1); }, [scorerToken]);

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

  useEffect(() => { setHoleErrors({}); drafts.dropBlanks(selectedHole); }, [selectedHole]); // eslint-disable-line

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
  if (!ctx) return null;

  const { event, holes, teams, bbb: bbbByHole, wolf_picks: wolfPicks = [], presses = [], bet_config: betConfig = {}, jm_show_mulligans: jmShowMulligans = true } = ctx;
  const enabledGames = event.enabled_games || ['stroke_play'];
  const hasBBB = enabledGames.includes('bingo') && enabledGames.includes('bango') && enabledGames.includes('bongo');
  const hasWolf = enabledGames.includes('wolf');
  const hasNassau = enabledGames.includes('nassau');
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
    const parByHole = Object.fromEntries(holes.map((h) => [h.hole_number, h.par]));
    const st = computeLiveStandings(teams, holes.length, enabledGames, parByHole);
    const short = ctx.plan?.id === 'group_free' || event.name_display === 'short';
    const url = `${window.location.origin}${links.leaderboard_url}/results`;
    const text = shareText(resultLine({ matchPlay: st.matchPlay, strokePlay: st.strokePlay, short }), url);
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
    if (action === 'finish' && !window.confirm(selfServe || isTrip ? 'Finish the round? Scores lock.' : 'Finish the round? Scores lock and the round goes into your season table.')) return;
    if (action === 'finish') {
      const unsaved = unsavedHoles();
      if (unsaved.length) {
        setSelectedHole(unsaved[0]);
        showToast(`Hole ${unsaved[0]} has a score you typed but didn't save.`);
        return;
      }
    }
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
        else saveGroupScorer(orgSlugFromLinks(r), r.scorer_url);
        setSelectedHole(1);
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

  // Press handler
  const handlePress = async (gameType) => {
    const pressTeam = teams[0]; // first team presses by default — could be expanded
    const answer = await card.addOne('press', { team_id: pressTeam.id, game_type: gameType, hole_number: selectedHole });
    if (answer.dropped) return;
    showToast(savedNote(answer, `🔥 PRESS on ${gameType.replace('_', ' ')}!`));
  };

  // Count holes with all scores entered
  const holesComplete = holes.filter(h =>
    teams.every(t => t.scores[h.hole_number] != null)
  ).length;

  // What each box shows: what's typed and not saved yet, else the score.
  const savedText = (t, h) => (t.scores[h] != null ? String(t.scores[h]) : '');
  const textOf = (t) => drafts.get(selectedHole, t.id) ?? savedText(t, selectedHole);
  const unsavedHoles = () => drafts.holes().filter((h) => teams.some((t) => {
    const text = drafts.latest(h)[t.id];
    return text != null && text !== '' && text !== savedText(t, h);
  }));
  const isSaving = saving.on(selectedHole);
  const notSaved = !isSaving && unsavedHoles().includes(selectedHole);
  const anyWaiting = teams.some((t) => Object.keys(t.waiting || {}).length > 0);

  // After a save, move on, unless the scorer already did or is still typing.
  const moveOn = (hole) => {
    if (holeRef.current !== hole || Object.keys(drafts.latest(hole)).length) return;
    setSelectedHole((hole % holes.length) + 1);
  };

  const handleSaveHole = async () => {
    // Check every box before saving. A blank box is fine (partial hole); a
    // 0, 21 or typo is shown on its box and nothing is saved.
    // Only boxes this phone changed are saved: several carts share one
    // scorer link (Crew, Trip), and resending a value loaded earlier would
    // undo another cart's newer correction on this hole. The number already
    // there, typed again, does count: another phone may hold an older one.
    const hole = selectedHole;
    const texts = drafts.latest(hole);
    const boxes = {};
    const errors = {};
    let filled = 0;
    for (const t of teams) {
      const raw = String(texts[t.id] ?? savedText(t, hole)).trim();
      if (raw === '') continue;
      filled++;
      if (texts[t.id] == null) continue;
      const n = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
      if (!(n >= 1 && n <= 20)) { errors[t.id] = 'Enter 1 to 20'; continue; }
      boxes[holeCell(t.id, hole)] = n;
    }
    if (Object.keys(errors).length > 0) {
      setHoleErrors(errors);
      const first = teams.find(t => errors[t.id]);
      showToast(`Fix ${first ? first.team_name + "'s" : 'the'} score (1 to 20)`);
      return;
    }
    setHoleErrors({});
    if (Object.keys(boxes).length === 0) {
      if (filled === 0) { showToast('Enter at least one score'); return; }
      drafts.saved(hole, texts);
      showToast(`Hole ${hole} has no changes`);
      moveOn(hole);
      return;
    }
    const answer = await saving.run(hole, () => card.saveBoxes('hole', hole, boxes));
    drafts.saved(hole, texts);
    showToast(savedNote(answer, `Hole ${hole} saved ✓`));
    if (!answer.refused) moveOn(hole);
  };

  const handleBBBAssign = async (gameType, teamId) => {
    const answer = await card.saveBoxes('bbb', selectedHole, { [gameCell(selectedHole, gameType)]: teamId });
    if (!answer.sent) showToast(savedNote(answer));
  };

  return (
    <div className="ms-page">
      <SyncStatusPill card={card} />
      <StaleNote show={card.stale} />
      {/* Header */}
      <div className="ms-header">
        <div className="ms-header-left">
          <div className="ms-event-name">{event.name}</div>
          <div className="ms-event-meta">
            {trip && <span>Day {trip.day}</span>}
            {event.date && <span>{event.date}</span>}
            <span>{holesComplete}/{holes.length} holes complete</span>
            {event.status === 'live' && <span className="badge badge-live" style={{ fontSize: '0.65rem' }}>● LIVE</span>}
            {event.status === 'completed' && <span className="badge badge-completed">FINAL</span>}
            {inGroup && <span>{ctx.group.label} · {ctx.group.count} {ctx.group.count === 1 ? 'player' : 'players'}</span>}
          </div>
        </div>
        <button
          className={`ms-standings-toggle ${showStandings ? 'active' : ''}`}
          onClick={() => setShowStandings(s => !s)}
        >
          {showStandings ? '✕ Close' : '📊 Standings'}
        </button>
      </div>

      {/* Standings panel */}
      {showStandings && (
        <Standings
          teams={teams}
          holes={holes}
          enabledGames={enabledGames}
          bbbByHole={bbbByHole}
          skinsCarryover={betConfig.skins_carryover !== false}
        />
      )}
      {showStandings && ctx.tally && (
        <div className="pt-card"><h3>{ctx.tally.title}</h3><TallyView tally={ctx.tally} compact /></div>
      )}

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
      {isNotLive && (
        <div className="locked-banner" style={{ background: 'var(--slate-100)', borderColor: 'var(--slate-200)' }}>
          {selfServe || trip ? (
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

      {/* Hole selector */}
      <div className="hole-selector">
        {holes.map(h => {
          const complete = teams.every(t => t.scores[h.hole_number] != null);
          return (
            <button
              key={h.hole_number}
              className={`hole-btn ${selectedHole === h.hole_number ? 'active' : ''} ${complete ? 'has-score' : ''}`}
              onClick={() => setSelectedHole(h.hole_number)}
            >
              {h.hole_number}
            </button>
          );
        })}
      </div>

      {/* Score entry card */}
      {!isLocked && !isNotLive && (
        <div className="ms-score-card">
          <div className="ms-hole-header">
            <span className="ms-hole-label">Hole {selectedHole}</span>
            <span className="ms-par-label">Par {currentHolePar}</span>
          </div>

          <div className="ms-score-grid">
            {teams.map(t => {
              const val = textOf(t);
              const strokes = parseInt(val);
              const diff = !isNaN(strokes) && strokes > 0 ? strokes - currentHolePar : null;
              const yourHoleIdx = (t.your_holes || {})[selectedHole];
              const teamMulligans = t.mulligans || {};
              return (
                <div key={t.id} className="ms-score-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <div className="ms-player-name">{t.team_name}</div>
                    {t.handicap_strokes > 0 && (
                      <div className="ms-hcp-badge">HCP {t.handicap_strokes}</div>
                    )}
                    <div className="ms-input-wrap" style={{ marginLeft: 'auto' }}>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        inputMode="numeric"
                        aria-label={`${t.team_name} strokes`}
                        aria-invalid={holeErrors[t.id] ? 'true' : undefined}
                        aria-describedby={holeErrors[t.id] ? `ms-err-${t.id}` : undefined}
                        value={val}
                        {...onTyped((v) => {
                          drafts.set(selectedHole, t.id, v);
                          if (holeErrors[t.id]) setHoleErrors(prev => { const n = { ...prev }; delete n[t.id]; return n; });
                        })}
                        onKeyDown={e => e.key === 'Enter' && handleSaveHole()}
                        className={`ms-score-input${holeErrors[t.id] ? ' ms-score-input-error' : ''}`}
                        placeholder="—"
                      />
                      {diff !== null && (
                        <span className={`ms-score-diff ${diff < 0 ? 'under' : diff > 0 ? 'over' : 'even'}`}>
                          {diff === 0 ? 'E' : diff > 0 ? `+${diff}` : diff}
                        </span>
                      )}
                    </div>
                  </div>

                  {holeErrors[t.id] && (
                    <div id={`ms-err-${t.id}`} className="ms-score-error" role="alert">{holeErrors[t.id]}</div>
                  )}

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
              );
            })}
          </div>

          <button
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '0.75rem', padding: '0.7rem', fontSize: '1rem' }}
            onClick={handleSaveHole}
            disabled={isSaving}
          >
            {isSaving ? 'Saving...' : `Save Hole ${selectedHole}`}
          </button>
          {notSaved && <div className="unsaved-note">Not saved yet. Tap Save Hole {selectedHole}.</div>}
        </div>
      )}

      {/* Locked view — show entered scores read-only */}
      {(isLocked || isNotLive) && (
        <div className="ms-score-card">
          <div className="ms-hole-header">
            <span className="ms-hole-label">Hole {selectedHole}</span>
            <span className="ms-par-label">Par {currentHolePar}</span>
          </div>
          <div className="ms-score-grid">
            {teams.map(t => {
              const s = t.scores[selectedHole];
              const diff = s != null ? s - currentHolePar : null;
              return (
                <div key={t.id} className="ms-score-row">
                  <div className="ms-player-name">{t.team_name}</div>
                  <div className="ms-input-wrap">
                    <span className="ms-score-readonly">{s ?? '—'}</span>
                    {diff !== null && (
                      <span className={`ms-score-diff ${diff < 0 ? 'under' : diff > 0 ? 'over' : 'even'}`}>
                        {diff === 0 ? 'E' : diff > 0 ? `+${diff}` : diff}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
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

      {/* Press Buttons */}
      {!isLocked && !isNotLive && (hasNassau || enabledGames.includes('match_play') || enabledGames.includes('skins')) && (
        <div className="ms-bbb-card" style={{ borderLeft: '3px solid #ef4444' }}>
          <div className="ms-bbb-header">🔥 Press</div>
          <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginBottom: '0.75rem' }}>
            Double down from hole {selectedHole} forward. No take-backs.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {hasNassau && (
              <>
                <button className="btn btn-sm" style={{ background: '#dc2626', color: 'white', border: 'none' }}
                  onClick={() => handlePress('nassau_front')}>
                  Press Front 9
                </button>
                {holes.length > 9 && (
                  <button className="btn btn-sm" style={{ background: '#dc2626', color: 'white', border: 'none' }}
                    onClick={() => handlePress('nassau_back')}>
                    Press Back 9
                  </button>
                )}
                <button className="btn btn-sm" style={{ background: '#dc2626', color: 'white', border: 'none' }}
                  onClick={() => handlePress('nassau_overall')}>
                  Press Overall
                </button>
              </>
            )}
            {enabledGames.includes('match_play') && (
              <button className="btn btn-sm" style={{ background: '#dc2626', color: 'white', border: 'none' }}
                onClick={() => handlePress('match_play')}>
                Press Match Play
              </button>
            )}
            {enabledGames.includes('skins') && (
              <button className="btn btn-sm" style={{ background: '#dc2626', color: 'white', border: 'none' }}
                onClick={() => handlePress('skins')}>
                Press Skins
              </button>
            )}
          </div>
          {presses.length > 0 && (
            <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--slate-500)' }}>
              <strong>Active presses:</strong>
              {presses.map((p, i) => (
                <div key={i}>🔥 {teams.find(t => t.id === p.team_id)?.team_name || '?'} pressed {p.game_type.replace(/_/g, ' ')} from hole {p.hole_number}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Scorecard summary */}
      <div className="ms-summary-card">
        <div className="ms-summary-title">Scorecard</div>
        <div style={{ overflowX: 'auto' }}>
          <table className="ms-scorecard-table">
            <thead>
              <tr>
                <th>Hole</th>
                {holes.map(h => (
                  <th
                    key={h.hole_number}
                    className={selectedHole === h.hole_number ? 'ms-sc-active-hole' : ''}
                    onClick={() => setSelectedHole(h.hole_number)}
                    style={{ cursor: 'pointer' }}
                  >
                    {h.hole_number}
                  </th>
                ))}
                <th>TOT</th>
              </tr>
              <tr className="ms-sc-par-row">
                <td>Par</td>
                {holes.map(h => <td key={h.hole_number}>{h.par}</td>)}
                <td>{holes.reduce((s, h) => s + h.par, 0)}</td>
              </tr>
            </thead>
            <tbody>
              {teams.map(t => {
                const gross = Object.values(t.scores).reduce((a, b) => a + b, 0);
                const net = gross - toNum(t.handicap_strokes);
                return (
                  <tr key={t.id}>
                    <td className="ms-sc-player">{t.team_name}</td>
                    {holes.map(h => {
                      const s = t.scores[h.hole_number];
                      const diff = s != null ? s - h.par : null;
                      return (
                        <td
                          key={h.hole_number}
                          className={`ms-sc-cell ${selectedHole === h.hole_number ? 'ms-sc-active-hole' : ''} ${diff !== null ? (diff < 0 ? 'birdie' : diff > 0 ? 'bogey' : '') : ''}`}
                          onClick={() => setSelectedHole(h.hole_number)}
                          style={{ cursor: 'pointer' }}
                        >
                          {t.waiting?.[h.hole_number] ? <span className="score-waiting">{s}</span> : (s ?? '—')}
                        </td>
                      );
                    })}
                    <td className="ms-sc-total">
                      {gross > 0 ? (
                        <>
                          <span>{gross}</span>
                          {t.handicap_strokes > 0 && (
                            <span style={{ fontSize: '0.7rem', color: 'var(--slate-400)', display: 'block' }}>
                              net {net}
                            </span>
                          )}
                        </>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <WaitingLegend show={anyWaiting} loose={card.rows.some((r) => r.loose)} />
      </div>

      {/* FL-21: points tally (paid groups, FL-29 switch on); Free sees it locked */}
      {!inGroup && TALLY_GAMES.some((g) => enabledGames.includes(g)) && (ctx.settle_allowed ? (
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
              scorerToken={scorerToken} enabledGames={enabledGames} betConfig={betConfig}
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
              <button className="btn btn-primary" disabled={roundBusy || holesComplete === 0} onClick={() => handleRound('finish')}>Finish round</button>
            </>
          )}
          {trip && event.status === 'completed' && (
            <TripDays key={scorerToken} trip={trip} scorerToken={scorerToken} holes={holes.length} locked={!!ctx.plan_hold?.locked} refresh={load} />
          )}
          {trip && event.status !== 'completed' && trip.next?.status === 'live' && <NextDayLink next={trip.next} />}
          {event.status === 'completed' && canRematch && (
            <>
              <p><strong>Same time next week?</strong> Rematch starts a new round with the same players, course, pars and games.</p>
              <button className="btn btn-primary" disabled={roundBusy} onClick={() => handleRound('rematch')}>Rematch</button>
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
        <EventRules enabledGames={enabledGames} presetId={event.format_preset} skinsCarryover={betConfig.skins_carryover !== false} entries={teams.length} title="How to play" intro="Tap a game to read its rules." />
      </div>

      {toast && <div className="toast">{toast}</div>}
      <HelpLine />
      <LegalLinks />
    </div>
  );
}
