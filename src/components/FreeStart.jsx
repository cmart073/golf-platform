// The start form: two names and a button (FL-94). Everything else has a
// sensible answer already, and the rest sits behind one line.
//
// One form for everyone who starts a round here:
// - Free (FL-68): up to four players, no email, no account.
// - A group that just booked Foursome, Crew or Trip pass (FL-70, FL-76):
//   heldToken is the booking's one-time link and heldPlan its plan id. The
//   plan sets how many names the form takes; the server checks it again.
// onReady(round) gets the server's answer; the page shows what comes next.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { savedFreeRound, saveFreeRound } from '../lib/freeRound';
import { clearHeldStart } from '../lib/heldStart';
import { pressDone, pressKey } from '../lib/pressKey.js';
import { BLANK, MAX_STROKES, STANDARD_PARS, checkStart, named, otherNames, otherSides, sameAgain, shapeOf, startBody, sidesOf, sidesOffered, sidesWanted, startTrouble, usesMore, withCourse } from '../lib/startCheck.js';
import { keepDraft, readDraft } from '../lib/startDraft.js';
import { GROUP_PLANS } from '../../functions/_season.js';
import AgreeLine from './AgreeLine.jsx';
import CourseBox from './CourseBox.jsx';
import { Err, Pick } from './FormBits.jsx';
import { ALONE_LINE, NAMES_CHANGED, sideChoices, SKINS_LINE, startWords, STROKES_LINE, switchLabel, switchNote, turnLines } from '../lib/sides.js';
import { samePairing } from '../../functions/_partners.js';
import { sidesDenyBody } from '../../functions/_plan_limits.js';

const HINTS = ['Mike', 'Dave', 'Tom', 'Joe'];
const boxLabel = (i) => ['You', 'Your buddy'][i] || <>Player {i + 1} <i>(optional)</i></>;
const inMore = (key) => key === 'strokes'; // this box sits in the closed part

// typed: the pars typed by hand, or null for the standard card.
function Pars({ typed, holes, onChange }) {
  const pars = (typed || STANDARD_PARS).slice(0, holes);
  const editing = !!typed;
  return (
    <div className="s-f">
      <span>Par {pars.reduce((a, b) => a + b, 0)} card{editing ? '' : ', a standard layout'}.{' '}
        <button type="button" className="s-t" onClick={() => onChange(editing ? null : STANDARD_PARS)}>{editing ? 'Use the standard card' : 'Type in your course\u2019s pars'}</button></span>
      {editing && (
        <div className="s-pars">
          {pars.map((p, i) => (
            <label key={i}>{i + 1}
              <select aria-label={`Hole ${i + 1} par`} value={p} onChange={(e) => onChange(typed.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                {[3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function firstForm() {
  const draft = readDraft();
  if (draft) return draft;
  try {
    // "Start a new free round" from a finished scorecard (FL-18): the names
    // come from this phone only, nothing from the server.
    const again = new URLSearchParams(window.location.search).get('again') === '1' && sameAgain(savedFreeRound());
    if (again) return { ...BLANK, players: again };
  } catch { /* no address to read */ }
  return BLANK;
}

export default function FreeStart({ heldToken = null, planName = null, heldPlan = null, onReady, onFree }) {
  const cap = heldToken ? (GROUP_PLANS[heldPlan]?.players || 4) : GROUP_PLANS.group_free.players;
  const isTrip = !!heldToken && heldPlan === 'trip';
  const planId = heldToken ? heldPlan : 'group_free';
  const plan = heldToken ? `Your ${planName || 'plan'}` : 'Free';
  const [form, setForm] = useState(firstForm);
  const [custom, setCustom] = useState(false); // "Other" strokes
  // Open when they come back to something they put in it.
  const [moreOpen, setMoreOpen] = useState(() => usesMore(form));
  const [errors, setErrors] = useState({});
  const [trouble, setTrouble] = useState(null); // { text, gone } from the server
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const box = useRef(null);
  const focusName = useRef(-1);

  useEffect(() => { keepDraft(form); }, [form]);
  useEffect(() => {
    if (focusName.current < 0) return;
    document.getElementById(`p${focusName.current}`)?.focus();
    focusName.current = -1;
  }, [form.players.length]);

  // Changing anything clears the message about it.
  const put = (patch, ...about) => {
    setForm((f) => ({ ...f, ...patch }));
    if (about.length) setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !about.includes(k))));
  };
  const putName = (i, v) => put({ players: form.players.map((x, j) => (j === i ? v : x)) }, `p${i}`, 'teams', 'strokes');
  const addPlayer = () => { focusName.current = form.players.length; put({ players: [...form.players, ''] }, 'teams'); };
  const shape = shapeOf(form, { isTrip });
  const names = named(form.players);
  const holes = form.holes === '9' ? 9 : 18;
  const strokes = Number(form.strokes_count) || 0;
  const quick = holes === 9 ? [1, 2] : [2, 4];
  const other = custom || (strokes > 0 && !quick.includes(strokes));
  const pickStrokes = (v) => {
    setCustom(v === 'other');
    const n = v === 'other' ? strokes || quick[1] + 1 : Number(v);
    // Most often the second player is the one who gets them.
    const to = names.some((p) => String(p.box) === form.strokes_to) ? form.strokes_to : (names[1] || names[0] || { box: '' }).box;
    put({ strokes_count: n, strokes_to: n ? String(to) : '' }, 'strokes');
  };

  // FAIR-79: two against two, or one against two. Strokes for one golfer picked
  // before come along into that golfer's box.
  const sidesOk = sidesOffered(form, { isTrip, planId }); // not on Free
  const sides = sidesOf(form, { isTrip, planId }); // as picked, or null
  const wanted = sidesWanted(form, { isTrip, planId }); // asked for, maybe not picked yet
  const boxName = (b) => names.find((p) => String(p.box) === b).name;
  const maySwitch = !sidesDenyBody(planId, [shape.game], true);
  const turns = wanted && form.switching && maySwitch && shape.count === 4;
  const splits = sidesOk ? sideChoices(names.map((p) => String(p.box)), boxName) : [];
  const pickSides = (next) => put({ sides: next, ...(next && !form.sides && strokes && form.strokes_to !== '' ? { each: { ...form.each, [form.strokes_to]: String(strokes) } } : {}) }, 'strokes', 'sides');

  const show = (found) => {
    setErrors(found);
    const key = Object.keys(found)[0];
    if (inMore(key)) setMoreOpen(true);
    // After React has drawn the message (and opened the part it sits in).
    requestAnimationFrame(() => {
      const at = box.current?.querySelector({ strokes: '#strokes-to', sides: '[name="sides"]', teams: '[name="teams"]:checked' }[key] || `#${key}`);
      at?.focus({ preventScroll: true });
      at?.scrollIntoView({ block: 'center' });
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    setTrouble(null);
    const found = checkStart(form, { cap, planName: plan, planId, isTrip });
    if (Object.keys(found).length) { show(found); return; }
    setErrors({});
    busy.current = true;
    setSending(true);
    const offline = navigator.onLine === false;
    try {
      const body = startBody(form, { isTrip, heldToken, planId });
      // FL-102: a booking's link starts one group, whatever is changed on the
      // form between two presses. FL-106: a Free round with something changed is
      // another round.
      const once = pressKey('start', heldToken ? `held ${heldToken}` : JSON.stringify(body)).key;
      const { existing, ...r } = await api.startFreeRound({ ...body, once });
      if (!r.scorer_url) throw new Error('Something went wrong. Please try again.');
      pressDone('start');
      clearHeldStart();
      saveFreeRound(r);
      keepDraft(null);
      onReady(!existing ? r : otherNames(body.players, r.players) ? { ...r, first_names: true } : otherSides(body, r) ? { ...r, first_sides: true } : r);
    } catch (ex) {
      // FL-77: a used or expired link is gone for good; stop showing it.
      if (ex?.status === 410) clearHeldStart();
      if (ex?.status === 409 || ex?.status === 410) pressDone('start');
      setTrouble({ text: startTrouble(ex, { offline, held: !!heldToken }), gone: ex?.status === 410 });
      busy.current = false;
      setSending(false);
    }
  };

  return (
    <form className="s-form" onSubmit={submit} noValidate ref={box}>
      <div className="s-names">
        {form.players.map((v, i) => (
          <div key={i} className={errors[`p${i}`] ? 's-f is-bad' : 's-f'}>
            <label htmlFor={`p${i}`}>{boxLabel(i)}</label>
            <input id={`p${i}`} value={v} onChange={(e) => putName(i, e.target.value)} maxLength={40} placeholder={HINTS[i] || ''}
              autoComplete={i === 0 ? 'given-name' : 'off'} autoCapitalize="words" enterKeyHint="go"
              aria-invalid={errors[`p${i}`] ? 'true' : undefined} aria-describedby={errors[`p${i}`] ? `p${i}-err` : undefined} />
            <Err id={`p${i}`} text={errors[`p${i}`]} />
          </div>
        ))}
      </div>
      {form.players.length < cap && (
        <p className="s-add"><button type="button" className="s-t" onClick={addPlayer}>Add a player</button>{cap > 4 && <small>Up to {cap} on your {planName || 'plan'}</small>}</p>
      )}

      {isTrip && <Pick legend="Play as teams?" name="teams" value={form.teams} onChange={(v) => put({ teams: v }, 'teams', 'strokes')} error={errors.teams}
        options={[['1', 'No'], ['2', 'Teams of 2'], ['3', 'Teams of 3'], ['4', 'Teams of 4']]} />}
      {shape.teams ? <p className="s-fine">A scramble, one score per team. Teams go in the order you typed the names. You can rename them once you sign in as the organizer.</p>
        : shape.matchOk ? <Pick legend="Game" name="game" value={form.game} onChange={(v) => put({ game: v })} options={[['match_play', 'Match play'], ['stroke_play', 'Stroke play']]} />
        : <p className="s-fine">More than four players play stroke play.</p>}
      {sidesOk && <Pick legend="Who plays whom?" name="between" value={turns ? 'switch' : wanted ? 'sides' : 'each'} onChange={(v) => { pickSides(v === 'each' ? null : sides || []); put({ switching: v === 'switch' }); }}
        options={[['each', 'Everyone for themselves'], ['sides', shape.count === 3 ? '1 v 2' : '2 v 2'], ...(shape.count === 4 && maySwitch ? [['switch', switchLabel(holes)]] : [])]} />}
      {wanted && !sides && form.sides.length > 0 && <p className="s-fine" role="alert">{NAMES_CHANGED}</p>}
      {wanted && (
        <>
          <Pick legend={shape.count === 3 ? 'Who plays alone?' : turns ? 'Who starts together?' : 'Who plays together?'} name="sides" value={sides ? splits.find((c) => samePairing(c.sides, sides)).key : ''} error={errors.sides}
            onChange={(k) => pickSides(splits.find((c) => c.key === k).sides)} options={splits.map((c) => [c.key, c.label])} />
          {turns && sides && <ul className="s-turns">{turnLines(sides, holes, boxName).map((l) => <li key={l}>{l}</li>)}</ul>}
          <p className="s-fine">{shape.count === 3 ? ALONE_LINE : 'Everyone plays their own ball. The better score of each side counts.'}{form.skins ? ` ${SKINS_LINE}` : ''}{switchNote([shape.game], shape.count, maySwitch) && ` ${switchNote([shape.game], shape.count, maySwitch)}`}</p>
          <fieldset className="s-pick s-each">
            <legend>Strokes each golfer gets</legend>
            <div>{names.map((p) => (
              <div key={p.box} className="s-f"><label htmlFor={`each-${p.box}`}>{p.name}</label>
                <input id={`each-${p.box}`} inputMode="numeric" maxLength={2} placeholder="0" autoComplete="off" value={form.each?.[p.box] || ''}
                  onChange={(e) => { const n = e.target.value.replace(/\D/g, ''); put({ each: { ...form.each, [p.box]: Number(n) > MAX_STROKES ? String(MAX_STROKES) : n } }); }} /></div>
            ))}</div>
          </fieldset>
          <p className="s-fine">{STROKES_LINE}</p>
        </>
      )}
      {shape.matchOk && form.game === 'match_play' && shape.count > 2 && !wanted && (
        <p className="s-fine">With 3 or 4 players, match play counts who wins the most holes outright.</p>
      )}
      <label className="s-ck"><input type="checkbox" checked={form.skins} onChange={(e) => put({ skins: e.target.checked })} />
        <span>Play skins too. {form.skins_carryover ? 'Ties ride to the next hole.' : 'Nobody gets a tied hole.'}</span></label>

      <details className="s-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>Course, holes, strokes and group name</summary>
        <div className="s-form">
          <CourseBox value={form.course} onType={(v) => put({ ...(form.picked ? withCourse(form, null) : {}), course: v })} picked={form.picked} onPick={(c) => put(withCourse(form, c))} />
          <Pick legend="Holes" name="holes" value={form.holes} onChange={(v) => put({ holes: v })}
            options={[['18', '18', form.picked?.holes === 9], ['9', '9']]} />
          {!form.picked && <Pars typed={form.pars} holes={holes} onChange={(p) => put({ pars: p })} />}
          {!shape.teams && !wanted && (
            <div className="s-form">
              <Pick legend="Give someone strokes?" name="strokes" value={other ? 'other' : String(strokes)} onChange={pickStrokes}
                options={[['0', 'None'], ...quick.map((n) => [String(n), n === 1 ? '1 stroke' : `${n} strokes`]), ['other', 'Other']]} />
              {(strokes > 0 || other) && (
                <div className="s-two">
                  {other && (
                    <div className="s-f"><label htmlFor="strokes-n">How many?</label>
                      <select id="strokes-n" value={strokes} onChange={(e) => put({ strokes_count: Number(e.target.value) })}>
                        {Array.from({ length: MAX_STROKES }, (_, n) => <option key={n} value={n + 1}>{n + 1}</option>)}
                      </select></div>
                  )}
                  <div className={errors.strokes ? 's-f is-bad' : 's-f'}><label htmlFor="strokes-to">Who gets them?</label>
                    <select id="strokes-to" value={names.some((p) => String(p.box) === form.strokes_to) ? form.strokes_to : ''} onChange={(e) => put({ strokes_to: e.target.value }, 'strokes')}
                      aria-describedby={errors.strokes ? 'strokes-err' : undefined}>
                      <option value="">Pick a player</option>
                      {names.map((p) => <option key={p.box} value={String(p.box)}>{p.name}</option>)}
                    </select>
                    <Err id="strokes" text={errors.strokes} /></div>
                </div>
              )}
              {strokes > 0 && <p className="s-fine">For the whole round, scored as net. Your scorecard says on which holes, and you can change them there.</p>}
            </div>
          )}
          {form.skins && <Pick legend="Skins: when a hole is tied" name="ties" value={form.skins_carryover ? 'ride' : 'dead'} onChange={(v) => put({ skins_carryover: v === 'ride' })}
            options={[['ride', 'The skin rides'], ['dead', 'Nobody gets it']]} />}
          <div className="s-f"><label htmlFor="group">Group name <i>(optional)</i></label>
            <input id="group" value={form.group} onChange={(e) => put({ group: e.target.value })} maxLength={60} placeholder="Tuesday Skins Crew" autoComplete="off" /></div>
        </div>
      </details>

      <input className="s-hp" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => put({ website: e.target.value })} aria-hidden="true" />
      {trouble && (
        <div className="s-msg" role="alert">
          <p>{trouble.text} Your names are still here.</p>
          {trouble.gone && <p><a href="/login">Get back to our round</a> or <button type="button" className="s-t" onClick={() => { setTrouble(null); put({ teams: '1' }); onFree?.(); }}>Start a free round instead</button></p>}
        </div>
      )}
      {sides && <p className="s-sides" data-testid="dock-sides">{startWords(sides.map((s) => s.map(boxName)), turns)}</p>}
      <button className="s-b" type="submit" disabled={sending}>{sending ? 'Starting your round\u2026' : 'Start our round'}</button>
      <AgreeLine className="s-fine" />
    </form>
  );
}
