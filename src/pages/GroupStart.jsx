// FL-101: start a round. Last week's names and game are picked already, so
// most weeks this is one tap. /group/<key>/start, or /group/new for a group
// that came in with its code: its first round, or the next one when the
// organizer ended the links of the last (state.start is what it starts with).
import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { usePageTitle } from '../lib/usePageTitle.js';
import { STANDARD_PARS } from '../../functions/_free_start.js';
import { strokesWords } from '../../functions/_strokes.js';
import { saveFreeRound } from '../lib/freeRound';
import { List, Row } from '../eventpage/ui.jsx';
import { count } from '../eventpage/helpers.js';
import { useGroup, keepRound } from '../group/useGroup.js';
import { GAMES, FEW, canSplit, fours, sideNote, splitTitle, toggleGame } from '../group/helpers.js';
import SidesPick from '../components/SidesPick.jsx';
import { canHaveSides, canSwitch, keepSides, mustPick, NAMES_CHANGED, pickWords, startWords, STROKES_LINE } from '../lib/sides.js';
import { GroupTrouble } from './GroupHome.jsx';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import '../scorecard/scorecard.css';
import '../eventpage/eventpage.css';
import '../group/group.css';

const same = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

export default function GroupStart() {
  const { token } = useParams();
  const { data, error, load } = useGroup(token);
  usePageTitle('New round');
  if (!data) return error ? <GroupTrouble error={error} retry={load} /> : <div className="page-shell"><div className="loading">Loading...</div></div>;
  // A Free group or a trip has no next round to start here.
  if (!data.start) return <Navigate to={`/group/${token}`} replace />;
  return <Form key={token} group={data.group} plan={data.plan} start={data.start} back={`/group/${token}`} send={(b) => api.startGroupRound(token, b)} />;
}

const FIRST = { people: [], games: ['stroke_play'], skins_carryover: true, course_id: null, holes: 18, courses: [], max_players: null, groups: true, may_switch: true }; // only a group that pays gets here
export function GroupFirst() {
  const { state } = useLocation();
  usePageTitle(state?.start ? 'New round' : 'Your first round');
  if (!state?.code) return <Navigate to="/login" replace />;
  return <Form first={!state.start} group={{ name: state.group, slug: state.slug }} plan={{ name: state.plan || '' }} start={state.start || FIRST} back="/login" send={async (b) => {
    const r = await api.startFirstRound({ ...b, code: state.code });
    saveFreeRound({ scorer_url: r.scorer_url, season_url: r.season_url, leaderboard_url: r.leaderboard_url, group: state.group, group_code: state.code, players: undefined });
    return r;
  }} />;
}

function Form({ first, group, plan, start, back, send }) {
  const go = useNavigate();
  const [people, setPeople] = useState(start.people);
  const [on, setOn] = useState(() => start.people.filter((p) => p.here).map((p) => p.name));
  const [name, setName] = useState(null); // null: the box is closed
  const [games, setGames] = useState(start.games);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(false);
  const [strokes, setStrokes] = useState({});
  const [ties, setTies] = useState(start.skins_carryover);
  const [course, setCourse] = useState(start.course_id || (start.courses[0]?.id ?? 'new'));
  const [fresh, setFresh] = useState(''); const [pars, setPars] = useState(STANDARD_PARS);
  const [holes, setHoles] = useState(start.holes);
  const [split, setSplit] = useState(true);
  const [sides, setSides] = useState(start.sides || null); // FAIR-79: who plays with whom, by name
  const [switching, setSwitching] = useState(!!start.switching); // and the partners switch
  const [busy, setBusy] = useState(false); const [wrong, setWrong] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => guardDoubleTaps(), []); // the next page comes up under the thumb
  useEffect(() => { setWrong(''); }, [on, games, course, holes, fresh]);
  useEffect(() => { if (note && name) setNote(''); }, [name]); // eslint-disable-line react-hooks/exhaustive-deps

  const flip = (n) => setOn(on.includes(n) ? on.filter((x) => x !== n) : [...on, n]);
  // The list with the name in the box on it, or the list as it is.
  const withTyped = () => {
    const n = (name || '').trim().replace(/\s+/g, ' ');
    if (!n) return { all: people, in: on };
    const there = people.find((p) => same(p.name, n));
    return { n, all: there ? people : [...people, { name: n, players: [n], strokes: 0 }], in: on.some((x) => same(x, n)) ? on : [...on, there?.name || n] };
  };
  const add = () => { const w = withTyped(); if (!w.n) return w; setPeople(w.all); setOn(w.in); setName(''); return w; };
  const typed = !!(name || '').trim(); // a name in the box that isn't on the list yet
  const picked = people.filter((p) => on.includes(p.name));
  // In the order they were tapped: that's how the fours are made.
  const names = on.filter((n) => picked.some((p) => p.name === n));
  const heads = new Set(picked.flatMap((p) => p.players.map((x) => x.toLowerCase()))).size;
  const over = start.max_players != null && heads > start.max_players;
  const long = names.length > 4;
  // Sides for three or four golfers, one name each. Other names: pick again.
  const single = picked.every((p) => p.players.length === 1);
  // side_games: the games this group's plan plays between sides. Free has none.
  const onPlan = !start.side_games || ['match_play', 'nassau'].every((g) => !games.includes(g) || start.side_games.includes(g));
  const sidesOk = single && !typed && onPlan && canHaveSides(games, names.length);
  const between = sidesOk ? keepSides(sides, names) : null;
  const turns = switching && !!start.may_switch && canSwitch(games, names.length);
  const unpicked = sidesOk && mustPick(sides, between); // no start before they say who plays together
  const maySplit = long && start.groups && canSplit(games);
  const mine = start.courses.find((c) => c.id === course);
  const cardHoles = mine ? mine.holes : 18;
  const n = Math.min(holes, cardHoles);
  const given = picked.filter((p) => Number(strokes[p.name] ?? p.strokes));
  // Strokes meant for 18 holes all fall on nine. Say so, and where to change
  // it. Somebody who played nine last time has them for nine already.
  const onNine = n === 9 && given.some((p) => p.holes === 18);
  const isNew = course === 'new';
  const courseWords = isNew ? (fresh.trim() || (first ? 'Any course, par 72' : 'A new course')) : mine?.name;

  const toPick = () => document.querySelector('[data-testid="sides-pick"]')?.scrollIntoView({ block: 'center' });
  const begin = async () => {
    // A name still in the box plays too. When it makes a fifth, they see the
    // new list and the fours first.
    const w = withTyped();
    const order = w.in.filter((x) => w.all.some((p) => p.name === x));
    if (order.length < 2) { add(); return; } // the page says two are needed
    if (isNew && !fresh.trim() && !first) { setOpen(true); setWrong('Add the course name.'); return; }
    // The same when it changes who can play together.
    if (add().n && order.length !== names.length && (order.length > 4 || sides)) { setNote(`${w.n} is on the list now. ${sides ? 'Pick who plays together, then tap' : 'Tap'} Start again.`); return; }
    const pair = single && onPlan && canHaveSides(games, order.length) ? keepSides(sides, order) : null;
    if (single && onPlan && canHaveSides(games, order.length) && mustPick(sides, pair)) { toPick(); return; }
    setBusy(true); setWrong('');
    try {
      const r = await send({
        players: order.map((x) => { const p = w.all.find((q) => q.name === x); return { name: x, strokes: Number(strokes[x] ?? p.strokes) || 0 }; }),
        games, skins_carryover: ties, holes: n, split: maySplit && split, ...(pair ? { sides: pair, ...(switching && start.may_switch && canSwitch(games, order.length) ? { switching: true } : {}) } : {}),
        ...(isNew ? (fresh.trim() ? { course: { name: fresh.trim(), pars: pars.slice(0, holes) } } : {}) : { course_id: course }),
      });
      if (group.slug) keepRound(group.slug, r, order);
      window.scrollTo(0, 0);
      go(r.scorer_url, { replace: true });
    } catch (e) { setWrong(e.status ? e.message : 'No signal. Try again in a moment. Tapping twice won\'t make two rounds.'); setBusy(false); }
  };

  const shown = GAMES.filter(([id], i) => all || i < FEW || games.includes(id));
  const ready = (names.length > 1 || typed) && !over && games.length > 0;
  return (
    <div className="evp gh">
      <header className="ev-top"><Link className="ev-back" to={back} aria-label="Back">‹</Link><div><h1>{first ? 'Your first round' : 'New round'}</h1><p>{group.name}</p></div></header>
      <main className="ev-body">
        <h2>Who's here?</h2>
        {first && people.length === 0 && <p className="ev-soft">Add the names. Next time they'll be here to tap.</p>}
        <div className="sc-pick" role="group" aria-label="Who's here">
          {people.map((p) => <button key={p.name} type="button" className={on.includes(p.name) ? 'on' : ''} aria-pressed={on.includes(p.name)} onClick={() => flip(p.name)}>{p.name}{on.includes(p.name) ? ' ✓' : ''}</button>)}
          {name == null && <button type="button" onClick={() => setName('')}>+ Add a name</button>}
        </div>
        {name != null && (
          <form className="gh-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <input value={name} maxLength={40} aria-label="Name" placeholder="Name" autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="sc-btn ev-small" disabled={!name.trim()}>Add</button>
          </form>
        )}
        {names.length < 2 && <p className="ev-err">Pick at least two players.</p>}
        {over && <p className="ev-err">Your {plan.name} plan covers up to {start.max_players} players. You have {heads}.</p>}
        {long && !over && (maySplit ? (
          <div className="gh-now">
            <b>{split ? splitTitle(fours(names)) : 'Everyone on one card'}</b>
            {split ? <><p>{fours(names).map((g) => <span key={g.join()} className="gh-line">{g.join(', ')}</span>)}</p><p>Each group gets its own link to score.</p></> : <p>One phone keeps score for all {names.length}.</p>}
            <button type="button" className="gh-text" onClick={() => setSplit(!split)}>{split ? 'Use one card instead' : 'Split into fours'}</button>
          </div>
        ) : <div className="gh-now"><b>Everyone on one card</b><p>{start.groups ? 'These games compare every player hole by hole, so one phone keeps score for all.' : 'One phone keeps score for all.'}</p></div>)}

        <h3>Game</h3>
        <div className="sc-pick" role="group" aria-label="Game">
          {shown.map(([id, label]) => <button key={id} type="button" className={games.includes(id) ? 'on' : ''} aria-pressed={games.includes(id)} onClick={() => setGames(toggleGame(games, id))}>{label}{games.includes(id) ? ' ✓' : ''}</button>)}
          {!all && <button type="button" onClick={() => setAll(true)}>More games</button>}
        </div>
        {games.length === 0 && <p className="ev-err">Pick a game.</p>}
        {sideNote(games) && <p className="ev-soft">{sideNote(games)}</p>}
        {sidesOk && <SidesPick golfers={names.map((x) => ({ id: x, name: x }))} sides={sides} switching={switching} holes={n} maySwitch={!!start.may_switch} onPick={(s, t) => { setSides(s); setSwitching(!!t); }} games={games} />}
        {unpicked && sides.length > 0 && <p className="ev-soft" role="alert">{NAMES_CHANGED}</p>}
        {between && !open && <button type="button" className="gh-text" onClick={() => setOpen(true)}>{given.length ? `Strokes: ${strokesWords(given.map((p) => ({ name: p.name, strokes: strokes[p.name] ?? p.strokes })))}. Change them` : 'Nobody gets strokes. Add them'}</button>}

        <div className="gh-gap" />
        <List>
          <Row title="Course, holes and strokes" note={`${courseWords}, ${n} holes, ${given.length ? `${count(given.length, 'player')} with strokes` : 'no strokes'}`} open={open} onClick={() => setOpen(!open)}>
            <div className="gh-label">Course</div>
            <div className="sc-pick" role="group" aria-label="Course">
              {start.courses.map((c) => <button key={c.id} type="button" className={course === c.id ? 'on' : ''} aria-pressed={course === c.id} onClick={() => { setCourse(c.id); setHoles(c.holes); }}>{c.name}{course === c.id ? ' ✓' : ''}</button>)}
              <button type="button" className={isNew ? 'on' : ''} aria-pressed={isNew} onClick={() => setCourse('new')}>Another course{isNew ? ' ✓' : ''}</button>
            </div>
            {isNew && <label className="ev-field">Course name<input value={fresh} maxLength={80} onChange={(e) => setFresh(e.target.value)} /></label>}
            <div className="gh-label">Holes</div>
            <div className="sc-pick" role="group" aria-label="Holes">{[18, 9].filter((h) => h <= cardHoles).map((h) => <button key={h} type="button" className={n === h ? 'on' : ''} aria-pressed={n === h} onClick={() => setHoles(h)}>{h} holes{n === h ? ' ✓' : ''}</button>)}</div>
            {isNew && fresh.trim() && (
              <><div className="gh-label">Pars, {pars.slice(0, holes).reduce((a, b) => a + b, 0)} in all</div>
                <div className="gh-pars">{pars.slice(0, holes).map((p, i) => <label key={i}>{i + 1}<select aria-label={`Hole ${i + 1} par`} value={p} onChange={(e) => setPars(pars.map((x, j) => (j === i ? Number(e.target.value) : x)))}>{[3, 4, 5, 6].map((v) => <option key={v}>{v}</option>)}</select></label>)}</div></>
            )}
            {picked.length > 0 && <><div className="gh-label">Strokes they get</div>
              {between && <p className="ev-soft">{STROKES_LINE}</p>}
              {picked.map((p) => <label key={p.name} className="gh-strokes">{p.name}<input inputMode="numeric" aria-label={`${p.name} strokes`} value={strokes[p.name] ?? (p.strokes || '')} placeholder="0" maxLength={3} onChange={(e) => setStrokes({ ...strokes, [p.name]: e.target.value.replace(/[^\d-]/g, '') })} /></label>)}</>}
            {(games.includes('skins') || games.includes('net_skins')) && <><div className="gh-label">Tied skins</div>
              <div className="sc-pick" role="group" aria-label="Tied skins">{[[true, 'Carry over'], [false, 'Nobody wins it']].map(([v, l]) => <button key={l} type="button" className={ties === v ? 'on' : ''} aria-pressed={ties === v} onClick={() => setTies(v)}>{l}{ties === v ? ' ✓' : ''}</button>)}</div></>}
          </Row>
        </List>
        {onNine && (
          <div className="gh-now gh-nine">
            <b>Nine holes, and all the strokes fall on them</b>
            <p>{strokesWords(given.map((p) => ({ name: p.name, strokes: strokes[p.name] ?? p.strokes })))}.{given.some((p) => p.holes === 18 && strokes[p.name] == null) ? ' That\u2019s from 18 holes last time.' : ''}</p>
            {!open && <button type="button" className="gh-text" onClick={() => setOpen(true)}>Change the strokes</button>}
          </div>
        )}
        {note && <p className="ev-soft" role="alert">{note}</p>}
        {wrong && <p className="ev-err" role="alert">{wrong}</p>}
      </main>
      <div className="ev-dock">
        {between && <p className="ev-dock-sides" data-testid="dock-sides">{startWords(between, turns)}</p>}
        {unpicked ? <button type="button" className="sc-btn out" onClick={toPick}>{pickWords(names.length, turns)}</button>
          : <button type="button" className="sc-btn" disabled={!ready || busy} onClick={begin}>{busy ? 'Starting…' : names.length > 4 ? `Start with ${names.length}` : 'Start our round'}</button>}
      </div>
    </div>
  );
}
