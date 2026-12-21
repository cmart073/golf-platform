import React, { useState } from 'react';
import { api } from '../api';
import { savedFreeRound, saveFreeRound } from '../lib/freeRound';
import AgreeLine from './AgreeLine.jsx';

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
      <p>{round.players?.join(' vs ')}. Your round is live now. Open the scorecard and enter each hole as you play.</p>
      <div className="fs-ready-actions">
        <a className="lp-btn lp-btn-primary" href={round.scorer_url}>Open the scorecard</a>
        <ShareBoard path={round.leaderboard_url} />
      </div>
      <p className="lp-book-fine">The scorecard link is your key: anyone with it can enter scores, so keep it in your group.</p>
      <p className="lp-book-fine">Add this to your home screen so next week is one tap.</p>
      <details className="fs-more">
        <summary>More</summary>
        <CopyLink path={round.scorer_url} label="Scorecard link. Keep it: it's your key, and anyone with it can enter scores." />
        <CopyLink path={round.leaderboard_url} label="Leaderboard link to send your buddies (view only)" />
        {round.group_code && <GroupCode code={round.group_code} />}
      </details>
      <p className="lp-book-fine">
        When you're done, tap Finish round to lock the scores.
        Next time, start a new free round, or upgrade to keep your group and its season.
        {onAnother && <> Not your group? <button type="button" className="fs-textbtn" onClick={onAnother}>Start a different group</button>.</>}
      </p>
      {round.held_until
        ? <p className="lp-book-fine fs-retention">Your group is kept. Chris will send one invoice for the season.</p>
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

// FL-70: heldToken starts a paid group (Foursome or Crew) on its booking's
// one-time link; it plays now and is held for Chris's approval.
export default function FreeStart({ heldToken = null, planName = null } = {}) {
  // "Start a new free round" from a finished Free scorecard (FL-18) comes
  // back with ?again=1: the names come from this phone only, nothing from
  // the server, so a Free round's data still ends with that round.
  const [form, setForm] = useState(() => {
    const blank = { player1: '', player2: '', player3: '', player4: '', strokes_to: '2', strokes_count: '0', holes: '18', game: 'match_play', skins: false, skins_carryover: true, course: '', group: '', website: '' };
    try {
      if (new URLSearchParams(window.location.search).get('again') !== '1') return blank;
      const names = savedFreeRound()?.players;
      // FL-68: up to four names come back from this phone.
      if (!Array.isArray(names) || names.length < 2 || names.length > 4) return blank;
      const out = { ...blank };
      names.forEach((n, i) => { out[`player${i + 1}`] = String(n).slice(0, 40); });
      return out;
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
  const holes = form.holes === '9' ? 9 : 18;
  const shownPars = pars.slice(0, holes);
  const totalPar = shownPars.reduce((a, b) => a + b, 0);

  const submit = async (e) => {
    e.preventDefault();
    setState('sending');
    setError('');
    try {
      const body = {
        ...(heldToken ? { held_token: heldToken } : {}),
        player1: form.player1, player2: form.player2,
        ...(form.player3.trim() ? { player3: form.player3 } : {}),
        ...(form.player4.trim() ? { player4: form.player4 } : {}),
        holes, game: form.game, skins: form.skins,
        ...(form.skins && !form.skins_carryover ? { skins_carryover: false } : {}),
        course: form.course, group: form.group, website: form.website,
      };
      if (savedCourse) body.course_id = savedCourse.id;
      else if (editPars) body.pars = shownPars;
      if (Number(form.strokes_count) > 0) { body.strokes_count = Number(form.strokes_count); // Blank optional boxes are skipped on the server, so send the place among the filled names.
        const filled = [1, 2, 3, 4].filter((i) => i <= 2 || form[`player${i}`].trim());
        body.strokes_to = filled.indexOf(Number(form.strokes_to)) + 1; }
      const r = await api.startFreeRound(body);
      if (!r.scorer_url) throw new Error('Something went wrong. Please try again.');
      saveFreeRound(r);
      setSaved(r);
      setRound(r);
      setState('done');
    } catch (ex) {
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
          {saved.players?.length ? ` (${saved.players.join(' vs ')})` : ''}.
        </div>
      )}
      <fieldset className="lp-plan-step">
        <legend>2. Who's playing?</legend>
        <div className="lp-book-grid">
          <label>You *<input value={form.player1} onChange={set('player1')} required maxLength={40} autoComplete="given-name" placeholder="Mike" /></label>
          <label>Your buddy *<input value={form.player2} onChange={set('player2')} required maxLength={40} autoComplete="off" placeholder="Dave" /></label>
          <label>Third player (optional)<input value={form.player3} onChange={set('player3')} maxLength={40} autoComplete="off" placeholder="Tom" /></label>
          <label>Fourth player (optional)<input value={form.player4} onChange={set('player4')} maxLength={40} autoComplete="off" placeholder="Joe" /></label>
          <label>Game
            <select value={form.game} onChange={set('game')}>
              <option value="match_play">Match play</option>
              <option value="stroke_play">Stroke play</option>
            </select>
          </label>
          <label>Holes
            <select value={form.holes} onChange={set('holes')}>
              <option value="18">18 holes</option>
              <option value="9">9 holes</option>
            </select>
          </label>
          <label>Course (optional)<input value={form.course} onChange={set('course')} maxLength={80} placeholder="Where you're playing" /></label>
          <label>Group name (optional)<input value={form.group} onChange={set('group')} maxLength={60} placeholder="Tuesday Two" /></label>
        </div>
        <label className="fs-check"><input type="checkbox" checked={form.skins} onChange={set('skins')} /> Play skins too</label>
        {form.skins && (
          <label className="fs-check"><input type="checkbox" checked={form.skins_carryover} onChange={set('skins_carryover')} /> Ties carry over to the next hole</label>
        )}
        {/* FL-72: strokes for net */}
        <div className="fs-strokes">
          <label>Give strokes (optional)
            <select value={form.strokes_count} onChange={set('strokes_count')}>
              {Array.from({ length: 37 }, (_, n) => <option key={n} value={String(n)}>{n === 0 ? 'None' : n}</option>)}
            </select>
          </label>
          {Number(form.strokes_count) > 0 && (
            <label>to
              <select value={form.strokes_to} onChange={set('strokes_to')}>
                {[1, 2, 3, 4].filter((i) => i <= 2 || form[`player${i}`].trim()).map((i) => (
                  <option key={i} value={String(i)}>{form[`player${i}`].trim() || `Player ${i}`}</option>
                ))}
              </select>
            </label>
          )}
          {Number(form.strokes_count) > 0 && <small>Scored as net. Strokes go on the hardest holes when the course card has them, else spread evenly.</small>}
        </div>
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
        <p className="lp-book-fine">Your {planName || 'group'} plan: you get a scorecard link and a group code to keep, and your rounds stay all season. Chris will send one invoice for the season.</p>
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
