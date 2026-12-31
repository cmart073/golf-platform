import React, { useState } from 'react';
import { api } from '../api';
import { savedFreeRound, saveFreeRound } from '../lib/freeRound';
import AgreeLine from './AgreeLine.jsx';
import { clearHeldStart } from '../lib/heldStart';
import { GROUP_PLANS } from '../../functions/_season.js';

// FL-76: who's playing, shown short. Up to four names read "A vs B"; a
// bigger group or Trip pass teams read as a count.
export function whoLine(r) {
  if (Array.isArray(r?.teams) && r.teams.length) return `${r.teams.length} teams`;
  const p = Array.isArray(r?.players) ? r.players : [];
  return p.length > 4 ? `${p.length} players` : p.join(' vs ');
}

// FL-76: the start form's labels for each name box.
export function playerLabel(i) {
  return ['You *', 'Your buddy *', 'Third player (optional)', 'Fourth player (optional)'][i] || `Player ${i + 1} (optional)`;
}

// Free group start: two to four names and go (FL-68). The round is made on the spot and
// the scorecard link is their key, so we keep it on this device too.
const STANDARD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
// The saved round helpers live in src/lib/freeRound.js (shared with /login).
export { savedFreeRound };

function absolute(path) {
  return typeof window === 'undefined' ? path : window.location.origin + path;
}

function CopyLink({ path, label }) {
  const [copied, setCopied] = useState(false);
  const url = absolute(path);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  };
  const share = async () => {
    try { await navigator.share({ title: 'Fairways Live', url }); } catch {}
  };
  return (
    <div className="fs-link">
      <div className="fs-link-label">{label}</div>
      <div className="fs-link-row">
        <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={label} />
        <button type="button" className="lp-btn lp-btn-ghost fs-small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        {typeof navigator !== 'undefined' && navigator.share && (
          <button type="button" className="lp-btn lp-btn-ghost fs-small" onClick={share}>Share</button>
        )}
      </div>
    </div>
  );
}

// FL-14: the group's code, shown once at start. It's the way back to the
// round on another phone (Log in on the home page).
export function GroupCode({ code }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  };
  return (
    <div className="fs-link fs-code">
      <div className="fs-link-label">Your group code. Use it on Log in to get back to your round from any phone. Keep it to yourselves.</div>
      <div className="fs-link-row">
        <input readOnly value={code} onFocus={(e) => e.target.select()} aria-label="Your group code" />
        <button type="button" className="lp-btn lp-btn-ghost fs-small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}

// FL-72: the ready screen leads with two things (open the scorecard, send
// the leaderboard); the copy boxes and the group code sit under More.
function ShareBoard({ path }) {
  const [done, setDone] = useState('');
  const url = absolute(path);
  const send = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: 'Our round on Fairways Live', url }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); setDone('Link copied'); setTimeout(() => setDone(''), 2000); } catch {}
  };
  return (
    <button type="button" className="lp-btn lp-btn-ghost" onClick={send}>{done || 'Send your buddies the leaderboard'}</button>
  );
}

export function FreeRoundReady({ round, onAnother }) {
  return (
    <div className="lp-book-done">
      <h3>You're on the tee.</h3>
      <p>{whoLine(round)}. Your round is live now. Open the scorecard and enter each hole as you play.</p>
      <div className="fs-ready-actions">
        <a className="lp-btn lp-btn-primary" href={round.scorer_url}>Open the scorecard</a>
        <ShareBoard path={round.leaderboard_url} />
      </div>
      <p className="lp-book-fine">The scorecard link is your key: anyone with it can enter scores, so keep it in your group.</p>
      {round.plan !== 'trip' && <p className="lp-book-fine">Add this to your home screen so next week is one tap.</p>}
      <details className="fs-more">
        <summary>More</summary>
        <CopyLink path={round.scorer_url} label="Scorecard link. Keep it: it's your key, and anyone with it can enter scores." />
        <CopyLink path={round.leaderboard_url} label="Leaderboard link to send your buddies (view only)" />
        {round.group_code && <GroupCode code={round.group_code} />}
      </details>
      <p className="lp-book-fine">
        When you're done, tap Finish round to lock the scores.{' '}
        {round.plan === 'trip'
          ? 'Then start the next day from the same scorecard, up to 4 days within one week. Playing later? Your week starts with your first score.'
          : round.held_until
            ? 'Your rounds stay all season. Next time, tap Rematch on the same scorecard.'
            : 'Next time, start a new free round, or upgrade to keep your group and its season.'}
        {onAnother && <> Not your group? <button type="button" className="fs-textbtn" onClick={onAnother}>Start a different group</button>.</>}
      </p>
      {round.held_until
        ? <p className="lp-book-fine fs-retention">{round.plan === 'trip' ? 'Your trip is kept. Chris will send one invoice for the trip.' : 'Your group is kept. Chris will send one invoice for the season.'}</p>
        : <p className="lp-book-fine fs-retention">This Free round disappears 72 hours after the last score. Upgrade to keep it.</p>}
    </div>
  );
}

// FL-72: pick a saved course so the pars are real. Our own list only.
function CoursePicker({ picked, onPick }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [msg, setMsg] = useState('');
  const search = async () => {
    setMsg('');
    if (q.trim().length < 3) { setMsg('Type at least 3 letters of the course name.'); return; }
    try {
      const r = await api.searchCourses(q.trim());
      setHits(r.courses || []);
      if (!(r.courses || []).length) setMsg('No saved course matches. Use the standard card or enter your pars.');
    } catch (e) { setMsg(e.message || 'Search failed. Try again.'); }
  };
  if (picked) {
    return (
      <div className="fs-pars">
        <span>Course: <strong>{picked.name}</strong>, par {picked.par}, {picked.holes} holes.</span>{' '}
        <button type="button" className="fs-textbtn" onClick={() => onPick(null)}>Use a different card</button>
      </div>
    );
  }
  return (
    <div className="fs-pars">
      <label>Find your course (optional)
        <span className="fs-link-row">
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder="Course name"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} />
          <button type="button" className="lp-btn lp-btn-ghost fs-small" onClick={search}>Search</button>
        </span>
      </label>
      {msg && <small>{msg}</small>}
      {hits.length > 0 && (
        <ul className="fs-course-hits">
          {hits.map((c) => (
            <li key={c.id}><button type="button" onClick={() => { onPick(c); setHits([]); }}>
              {c.name}{c.city ? `, ${c.city}` : ''}{c.state ? ` ${c.state}` : ''} (par {c.par}, {c.holes} holes)
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

// FL-70: heldToken starts a paid group (Foursome, Crew or Trip pass) on its
// booking's one-time link; it plays now and is held for Chris's approval.
// FL-76: heldPlan (the plan id the booking answered) sets how many name
// boxes the form offers; the server checks the cap again from the lead.
export default function FreeStart({ heldToken = null, planName = null, heldPlan = null } = {}) {
  const cap = heldToken ? (GROUP_PLANS[heldPlan]?.players || 4) : 4;
  const isTrip = !!heldToken && heldPlan === 'trip';
  // "Start a new free round" from a finished Free scorecard (FL-18) comes
  // back with ?again=1: the names come from this phone only, nothing from
  // the server, so a Free round's data still ends with that round.
  const [form, setForm] = useState(() => {
    const blank = { players: ['', '', '', ''], strokes_to: '1', strokes_count: '0', holes: '18', game: 'match_play', skins: false, skins_carryover: true, teams: false, team_size: '2', course: '', group: '', website: '' };
    try {
      if (heldToken || new URLSearchParams(window.location.search).get('again') !== '1') return blank;
      const names = savedFreeRound()?.players;
      // FL-68: up to four names come back from this phone.
      if (!Array.isArray(names) || names.length < 2 || names.length > 4) return blank;
      const players = ['', '', '', ''];
      names.forEach((n, i) => { players[i] = String(n).slice(0, 40); });
      return { ...blank, players };
    } catch { return blank; }
  });
  const [editPars, setEditPars] = useState(false);
  const [savedCourse, setSavedCourse] = useState(null);
  const [pars, setPars] = useState(STANDARD_PARS);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const [round, setRound] = useState(null);
  const [saved, setSaved] = useState(savedFreeRound);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setPlayer = (i) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, players: f.players.map((x, j) => (j === i ? v : x)) })); };
  const addPlayer = () => setForm((f) => (f.players.length < cap ? { ...f, players: [...f.players, ''] } : f));
  const holes = form.holes === '9' ? 9 : 18;
  const shownPars = pars.slice(0, holes);
  const totalPar = shownPars.reduce((a, b) => a + b, 0);
  // Boxes with a name (the first two count even while empty, as on the server).
  const named = form.players.map((n, i) => ({ i, n: n.trim() })).filter((x) => x.i < 2 || x.n);
  const filled = named.filter((x) => x.n).length;
  const teamMode = isTrip && form.teams;
  const teamSize = Number(form.team_size) || 2;
  const entries = teamMode ? Math.ceil(filled / teamSize) : filled;
  // FL-76: match play is for up to 4 entries; bigger groups play stroke play.
  const matchOk = !teamMode && entries <= 4;
  const game = matchOk ? form.game : 'stroke_play';

  const submit = async (e) => {
    e.preventDefault();
    setState('sending');
    setError('');
    try {
      const body = {
        ...(heldToken ? { held_token: heldToken } : {}),
        players: form.players.map((n) => n.slice(0, 40)),
        holes, game, skins: form.skins,
        ...(form.skins && !form.skins_carryover ? { skins_carryover: false } : {}),
        ...(teamMode ? { team_size: teamSize } : {}),
        course: form.course, group: form.group, website: form.website,
      };
      if (savedCourse) body.course_id = savedCourse.id;
      else if (editPars) body.pars = shownPars;
      if (!teamMode && Number(form.strokes_count) > 0) {
        body.strokes_count = Number(form.strokes_count);
        // Blank optional boxes are skipped on the server, so send the place among the filled names.
        body.strokes_to = named.findIndex((x) => String(x.i) === form.strokes_to) + 1;
      }
      const r = await api.startFreeRound(body);
      if (!r.scorer_url) throw new Error('Something went wrong. Please try again.');
      clearHeldStart();
      saveFreeRound(r);
      setSaved(r);
      setRound(r);
      setState('done');
    } catch (ex) {
      // FL-77: a used or expired link is gone for good; stop showing it.
      if (ex?.status === 410) clearHeldStart();
      setError(ex.message || 'Something went wrong. Please try again.');
      setState('idle');
    }
  };

  if (round) return <FreeRoundReady round={round} onAnother={() => { setRound(null); setState('idle'); }} />;

  return (
    <form className="lp-book-form" onSubmit={submit}>
      {saved && (
        <div className="fs-saved">
          Already playing? <a href={saved.scorer_url}>Open your last scorecard</a>
          {saved.players?.length ? ` (${whoLine(saved)})` : ''}.
        </div>
      )}
      <fieldset className="lp-plan-step">
        <legend>2. Who's playing?</legend>
        <div className="lp-book-grid">
          {form.players.map((n, i) => (
            <label key={i}>{playerLabel(i)}<input value={n} onChange={setPlayer(i)} required={i < 2} maxLength={40}
              autoComplete={i === 0 ? 'given-name' : 'off'} placeholder={['Mike', 'Dave', 'Tom', 'Joe'][i] || ''} /></label>
          ))}
          {form.players.length < cap && (
            <div className="lp-book-wide">
              <button type="button" className="lp-btn lp-btn-ghost fs-small" onClick={addPlayer}>Add a player</button>{' '}
              <small>Up to {cap} players on your {planName || 'plan'}.</small>
            </div>
          )}
          {isTrip && (
            <label className="fs-check lp-book-wide"><input type="checkbox" checked={form.teams} onChange={set('teams')} /> Play as teams (scramble)</label>
          )}
          {teamMode ? (
            <label>Team size
              <select value={form.team_size} onChange={set('team_size')}>
                {[2, 3, 4].map((k) => <option key={k} value={String(k)}>Teams of {k}</option>)}
              </select>
            </label>
          ) : (
            <label>Game
              <select value={game} onChange={set('game')}>
                {matchOk && <option value="match_play">Match play</option>}
                <option value="stroke_play">Stroke play</option>
              </select>
            </label>
          )}
          <label>Holes
            <select value={form.holes} onChange={set('holes')}>
              <option value="18">18 holes</option>
              <option value="9">9 holes</option>
            </select>
          </label>
          <label>Course (optional)<input value={form.course} onChange={set('course')} maxLength={80} placeholder="Where you're playing" /></label>
          <label>Group name (optional)<input value={form.group} onChange={set('group')} maxLength={60} placeholder="Tuesday Two" /></label>
        </div>
        {teamMode && filled > 0 && (
          <p className="lp-book-fine">Scramble, one score per team. Teams go in the order typed: {Array.from({ length: entries }, (_, t) => `Team ${t + 1}`).join(', ')}. You can rename them once you sign in as the organizer.</p>
        )}
        {!teamMode && !matchOk && <p className="lp-book-fine">Match play is for up to 4 players, so bigger groups play stroke play.</p>}
        {/* FL-78: match play among 3 or 4 doesn't read like a 1v1 match. */}
        {matchOk && game === 'match_play' && (filled === 3 || filled === 4) && (
          <p className="lp-book-fine">With 3 or 4 players, match play counts who wins the most holes outright.</p>
        )}
        <label className="fs-check"><input type="checkbox" checked={form.skins} onChange={set('skins')} /> Play skins too</label>
        {form.skins && (
          <label className="fs-check"><input type="checkbox" checked={form.skins_carryover} onChange={set('skins_carryover')} /> Ties carry over to the next hole</label>
        )}
        {/* FL-72: strokes for net */}
        {!teamMode && <div className="fs-strokes">
          <label>Give strokes (optional)
            <select value={form.strokes_count} onChange={set('strokes_count')}>
              {Array.from({ length: 37 }, (_, n) => <option key={n} value={String(n)}>{n === 0 ? 'None' : n}</option>)}
            </select>
          </label>
          {Number(form.strokes_count) > 0 && (
            <label>to
              <select value={form.strokes_to} onChange={set('strokes_to')}>
                {named.map((x) => (
                  <option key={x.i} value={String(x.i)}>{x.n || `Player ${x.i + 1}`}</option>
                ))}
              </select>
            </label>
          )}
          {Number(form.strokes_count) > 0 && <small>Scored as net. Strokes go on the hardest holes when the course card has them, else spread evenly.</small>}
        </div>}
        <CoursePicker picked={savedCourse} onPick={setSavedCourse} />
        {!savedCourse && <div className="fs-pars">
          <span>Pars: par {totalPar} card{editPars ? '' : ' (a standard layout)'}.</span>{' '}
          <button type="button" className="fs-textbtn" onClick={() => setEditPars((v) => !v)}>{editPars ? 'Use the standard card' : 'Enter your course\u2019s pars'}</button>
          {editPars && (
            <div className="fs-par-grid">
              {shownPars.map((p, i) => (
                <label key={i}>{i + 1}
                  <select value={p} onChange={(e) => setPars((all) => all.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                    {[3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
        </div>}
      </fieldset>
      <input className="lp-hp" tabIndex="-1" autoComplete="off" value={form.website} onChange={set('website')} aria-hidden="true" />
      {error && <div className="lp-book-error">{error}</div>}
      <button className="lp-btn lp-btn-primary" type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Starting...' : 'Start our round'}
      </button>
      <AgreeLine />
      {heldToken ? (
        isTrip
          ? <p className="lp-book-fine">Your Trip pass: you get a scorecard link and a group code to keep for the whole trip. Chris will send one invoice for the trip.</p>
          : <p className="lp-book-fine">Your {planName || 'group'} plan: you get a scorecard link and a group code to keep, and your rounds stay all season. Chris will send one invoice for the season.</p>
      ) : (
        <>
          <p className="lp-book-fine">
            Free for up to 4 players. No email, no card and no login: you get a scorecard link and a group code to keep. Scores show on a public leaderboard
            only people with the link can find.
          </p>
          <p className="lp-book-fine fs-retention">Free rounds disappear 72 hours after the last score. Upgrade to keep them.</p>
        </>
      )}
    </form>
  );
}
