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

export function FreeRoundReady({ round, onAnother }) {
  return (
    <div className="lp-book-done">
      <h3>You're on the tee.</h3>
      <p>{round.players?.join(' vs ')}. Your round is live now. Open the scorecard and enter each hole as you play.</p>
      <p><a className="lp-btn lp-btn-primary" href={round.scorer_url}>Open the scorecard</a></p>
      <CopyLink path={round.scorer_url} label="Scorecard link. Keep it: it's your key, and anyone with it can enter scores." />
      <CopyLink path={round.leaderboard_url} label="Leaderboard link to send your buddies (view only)" />
      {round.group_code && <GroupCode code={round.group_code} />}
      <p className="lp-book-fine">
        When you're done, tap Finish round to lock the scores.
        Next time, start a new free round, or upgrade to keep your group and its season.
        {onAnother && <> Not your group? <button type="button" className="fs-textbtn" onClick={onAnother}>Start a different group</button>.</>}
      </p>
      <p className="lp-book-fine fs-retention">This Free round disappears 72 hours after the last score. Upgrade to keep it.</p>
    </div>
  );
}

export default function FreeStart() {
  // "Start a new free round" from a finished Free scorecard (FL-18) comes
  // back with ?again=1: the names come from this phone only, nothing from
  // the server, so a Free round's data still ends with that round.
  const [form, setForm] = useState(() => {
    const blank = { player1: '', player2: '', player3: '', player4: '', holes: '18', game: 'match_play', skins: false, skins_carryover: true, course: '', group: '', website: '' };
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
        player1: form.player1, player2: form.player2,
        ...(form.player3.trim() ? { player3: form.player3 } : {}),
        ...(form.player4.trim() ? { player4: form.player4 } : {}),
        holes, game: form.game, skins: form.skins,
        ...(form.skins && !form.skins_carryover ? { skins_carryover: false } : {}),
        course: form.course, group: form.group, website: form.website,
      };
      if (editPars) body.pars = shownPars;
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
        <div className="fs-pars">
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
        </div>
      </fieldset>
      <input className="lp-hp" tabIndex="-1" autoComplete="off" value={form.website} onChange={set('website')} aria-hidden="true" />
      {error && <div className="lp-book-error">{error}</div>}
      <button className="lp-btn lp-btn-primary" type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Starting...' : 'Start our round'}
      </button>
      <AgreeLine />
      <p className="lp-book-fine">
        Free for up to 4 players. No email, no card and no login: you get a scorecard link and a group code to keep. Scores show on a public leaderboard
        only people with the link can find.
      </p>
      <p className="lp-book-fine fs-retention">Free rounds disappear 72 hours after the last score. Upgrade to keep them.</p>
    </form>
  );
}
