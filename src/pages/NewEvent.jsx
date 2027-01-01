// FL-103: a new event in three questions, for customers: what, where and
// when, who. The answers set everything else, and "Change any of it" opens the
// rest. The owner keeps the step-by-step setup (EventWizard.jsx).
// The step is in the address, so the phone's Back goes one question back. The
// answers stay in this tab until the event is made, so going to a spreadsheet
// for the list and coming back loses nothing.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AREA } from '../area.js';
import { api } from '../api';
import { usePageTitle } from '../lib/usePageTitle.js';
import { validateSetup, formatTeeTime } from '../../functions/_setup_checks.js';
import { planInfo, sidesDenyBody, countPlayers, playersNote, playersUpgrade, formatReasons, outingNote, OUTING_PRESETS } from '../../functions/_plan_limits.js';
import AgreeLine from '../components/AgreeLine.jsx';
import PlanLimitNote from '../components/PlanLimitNote.jsx';
import { GuideToggle } from '../components/GameGuide.jsx';
import { placeStarts } from './wizard/RosterStep.jsx';
import { useCourse } from './wizard/useCourse.js';
import Change from '../newevent/Change.jsx';
import { Pick } from '../newevent/Pick.jsx';
import CoursePick from '../newevent/CoursePick.jsx';
import { applyKind, kinds, makeEvent, nextSaturday, rosterRows, setupWords, slugOf, today } from '../newevent/helpers.js';
import { fitHoles, pickHoles } from '../newevent/courseHoles.js';
import { CALM_LONG_MS, List, Row, useCalm } from '../eventpage/ui.jsx';
import { count, listNames } from '../eventpage/helpers.js';
import SidesPick from '../components/SidesPick.jsx';
import { canHaveSides, canSwitch, keepSides, mustPick, NAMES_CHANGED, NASSAU_LINE, pickWords, startWords } from '../lib/sides.js';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import '../scorecard/scorecard.css';
import '../eventpage/eventpage.css';
import '../group/group.css';
import '../newevent/newevent.css';

const EMPTY = {
  orgId: '', orgName: '', preset: '', rules_key: '', enabled_games: ['stroke_play'], scoring_mode: 'distributed', team_size: 4,
  balls_counted: null, use_handicaps: false, start_type: 'standard', skins_carryover: true, tee_interval: 10,
  name: '', date: '', datePicked: false, start_time: '', holes: 18, season_id: '',
  courseId: '', courseName: '', coursePars: null, courseHcp: null, parsConfirmed: false, parsDirty: false,
  sides: null, switching: false, way: 'list', wayPicked: false, teamsRaw: '', typed: [{ name: '', players: '', hcp: '' }],
  tried: {},
};
const KEEP = 'fw-new-event';
const kept = () => { try { return JSON.parse(sessionStorage.getItem(KEEP)) || null; } catch { return null; } };
const keep = (d) => { try { if (d) sessionStorage.setItem(KEEP, JSON.stringify(d)); else sessionStorage.removeItem(KEEP); } catch { /* private window */ } };

export default function NewEvent() {
  const [params, setParams] = useSearchParams();
  const go = useNavigate();
  const [orgs, setOrgs] = useState(null);
  const [wrong, setWrong] = useState(''); // a step that failed, in words
  const [limit, setLimit] = useState(null);
  // A fresh start has no step in its address. It gets one at once, so a reload
  // of the first question keeps the answers too.
  const [data, setData] = useState(() => (params.get('step') && kept()) || { ...EMPTY, orgId: params.get('org') || '' });
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [more, setMore] = useState(false);
  const [change, setChange] = useState(false);
  const [card, setCard] = useState(false);
  const made = useRef(false);
  const top = useRef(null);
  usePageTitle('New event');
  useEffect(() => guardDoubleTaps(), []);
  useEffect(() => { if (!made.current) keep(data); }, [data]);

  const asked = Number(params.get('step')) || 1;
  const made_ = data.tried.event; // it exists; only the teams are missing
  const step = made_ ? 3 : !data.preset ? 1 : Math.min(Math.max(asked, 1), data.courseId && data.name.trim() ? 3 : 2);
  useEffect(() => { window.scrollTo(0, 0); top.current?.focus({ preventScroll: true }); setShowErrors(false); setWrong(''); setLimit(null); }, [step]);

  // Also back from the event just made: nothing is left to finish there.
  useEffect(() => { if (!params.get('step') || !kept()?.preset) setParams({ ...(params.get('org') ? { org: params.get('org') } : {}), step: 1 }, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "Make the event" comes up where Next was. On slow signal people tap Next
  // again, and that tap must not make it: until they've done something on this
  // question it rests for a second, and starts that again with every tap on it.
  const [calm, settle] = useCalm();
  const touched = useRef(false);
  useEffect(() => { touched.current = false; if (step === 3) settle(CALM_LONG_MS); }, [step, settle]);
  const touch = () => { if (!touched.current) { touched.current = true; settle(0); } };

  const loadOrgs = () => {
    setWrong('');
    api.getOrgs().then((rows) => {
      setOrgs(rows);
      const mine = rows.find((o) => o.id === data.orgId) || rows[0];
      if (mine) setData((d) => { const n = { ...d, orgId: mine.id, orgName: mine.name }; return n.preset ? n : applyKind(n, kinds(planInfo(mine.group_plan)).few[0], planInfo(mine.group_plan)); });
    }).catch((e) => setWrong(e.fromServer ? e.message : 'No signal. Try again in a moment.'));
  };
  useEffect(loadOrgs, []); // eslint-disable-line react-hooks/exhaustive-deps

  const course = useCourse({ data, setData });
  // A nine-hole course has nine holes to play.
  useEffect(() => {
    if (data.courseHoleCount && data.courseHoleCount < data.holes) setData(fitHoles);
  }, [data.courseHoleCount, data.holes]);

  const set = (more_) => setData((d) => ({ ...d, ...more_ }));
  const plan = planInfo(orgs?.find((o) => o.id === data.orgId)?.group_plan);
  const solo = Number(data.team_size) === 1;
  const who = solo ? 'player' : 'team';
  const { rows, bad } = useMemo(() => rosterRows(data), [data]);
  const roster = useMemo(() => placeStarts(rows, { ...data, first_tee_time: data.start_time }), [rows, data]);
  // FAIR-79: three or four golfers in a match or a Nassau can play as sides.
  const golfers = roster.map((r) => r.team_name);
  const sidesOk = solo && canHaveSides(data.enabled_games, golfers.length);
  const noSides = sidesOk && sidesDenyBody(plan, data.enabled_games);
  const sides = sidesOk && !noSides ? keepSides(data.sides, golfers) : null;
  const maySwitch = !sidesDenyBody(plan, data.enabled_games, true);
  const turns = data.switching && maySwitch && canSwitch(data.enabled_games, golfers.length);
  const unpicked = sidesOk && !noSides && mustPick(data.sides, sides);
  const heads = countPlayers(roster.map((r) => ({ team_name: r.team_name, players_json: r.players.length ? JSON.stringify(r.players) : null })));
  const checks = useMemo(() => validateSetup({
    name: data.name, slug: slugOf(data.name), date: data.date, today: today(), holes: data.holes,
    courseId: data.courseId, pars: data.coursePars, parsConfirmed: data.parsConfirmed, hcpIndex: data.courseHcp,
    games: data.enabled_games, scoringMode: data.scoring_mode, teamSize: data.team_size, ballsCounted: data.balls_counted,
    useHandicaps: data.use_handicaps, startType: data.start_type, firstTeeTime: data.start_time, roster, between: !!sides,
  }), [data, roster]);

  if (!orgs || (orgs.length && !data.orgName)) return <div className="page-shell">{wrong ? <div className="card" role="alert">{wrong} <button type="button" className="btn btn-secondary btn-sm" onClick={loadOrgs}>Try again</button></div> : <div className="loading">Loading...</div>}</div>;
  if (!orgs.length) return <div className="page-shell"><div className="card empty-state">Your email is not set up for an organization yet. Ask Fairways Live to add you.</div></div>;

  const of = (list, ...steps) => list.filter((e) => steps.includes(e.step)).map((e) => e.message);
  const formatOff = formatReasons(plan, { format_preset: data.preset, team_size: data.team_size, start_type: data.start_type, games: data.enabled_games }).length > 0;
  const over = plan.players != null && heads > plan.players;
  const at = {
    name: data.name.trim() ? null : 'Give it a name people will know.',
    course: !data.courseId ? 'Pick the course, so the pars are right.' : !data.coursePars ? "The scorecard isn't here yet." : of(checks.errors, 'basics').find((m) => !/^(Give the event|The event needs|The web address|Pick or add)/.test(m)) || null,
    time: of(checks.errors, 'start').find((m) => /tee time/.test(m)) ? 'Tee times need the first one, like 8:00 AM.' : null,
  };
  const errors = {
    1: [...of(checks.errors, 'games'), ...(formatOff ? [outingNote(plan)] : [])],
    2: [at.name, at.course, at.time].filter(Boolean),
    3: [...(data.way !== 'later' && !roster.length && !bad.length ? [`Add the ${who}s, or pick Later.`] : []), ...bad.map((b) => b.why), ...of(checks.errors, 'roster'), ...of(checks.errors, 'start').filter((m) => !/first tee time/.test(m)), ...(over ? [`${heads} players. ${playersNote(plan)}`] : []), ...(unpicked ? [`${pickWords(golfers.length, turns)}.`] : [])],
  }[step];
  const notes = of(checks.warnings, ...{ 1: ['games'], 2: ['basics'], 3: ['roster', 'start', 'games'] }[step])
    .filter((m) => !/You can add them later|Add them before you go live/.test(m));

  const link = (n) => `${AREA}/wizard?${new URLSearchParams({ org: data.orgId, step: n })}`;
  const saveCourse = async () => {
    if (!data.courseId || !data.coursePars) return;
    if (data.parsDirty) {
      const holes = Array.from({ length: data.holes }, (_, i) => i + 1).map((h) => ({
        hole_number: h, par: Number(data.coursePars[h]) || 4,
        hcp_index: data.courseHcp?.[h] === '' || data.courseHcp?.[h] == null ? null : Number(data.courseHcp[h]),
        ...(data.courseYards ? { yardage: data.courseYards[h] ?? null } : {}),
      }));
      await api.patchCourse(data.courseId, { holes, ...(data.courseMeta || {}) });
    } else if (data.parsConfirmed && !data.parsChecked) await api.patchCourse(data.courseId, { par_checked: true });
    else return;
    set({ parsDirty: false, parsChecked: true });
  };
  const failed = (e) => {
    if (e.planLimit) setLimit(e);
    else if (e.stands) setWrong('Your first press got through after all, with your answers from then. You can change them on its page.');
    else setWrong(e.fromServer ? e.message : e.unsure
      ? "We can't tell if that went in: no signal. Press it again when it's back. It won't be made twice."
      : 'No signal. Nothing is lost. Try again in a moment.');
  };
  const next = async () => {
    setWrong('');
    if (errors.length) { setShowErrors(true); if (at.name && step === 2) document.getElementById('ne-name')?.focus(); return; }
    if (step === 2) { setBusy(true); try { await saveCourse(); } catch (e) { failed(e); return; } finally { setBusy(false); } }
    go(link(step + 1), { state: { inner: true } });
  };
  const back = (e) => { if (window.history.state?.usr?.inner) { e.preventDefault(); go(-1); } };

  const done = () => { made.current = true; keep(null); };

  const make = async () => {
    setWrong(''); setLimit(null);
    if (errors.length) {
      setShowErrors(true);
      // The pairs to pick from can be below the button's bar: bring them up.
      if (unpicked) document.querySelector('[data-testid="sides-pick"]')?.scrollIntoView({ block: 'center' });
      return;
    }
    setBusy(true);
    const tried = { ...data.tried };
    try {
      await saveCourse();
      const event = await makeEvent({
        api, orgId: data.orgId, tried, sides, switching: turns,
        body: {
          name: data.name.trim(), date: data.date || undefined, start_time: data.start_time || undefined, holes: data.holes, course_id: data.courseId,
          enabled_games: data.enabled_games, scoring_mode: data.scoring_mode, format_preset: data.preset || undefined, team_size: data.team_size,
          balls_counted: data.balls_counted && !solo ? data.balls_counted : undefined, use_handicaps: data.use_handicaps, start_type: data.start_type,
          skins_carryover: data.skins_carryover !== false, season_id: data.season_id || undefined,
        },
        roster: roster.map((r) => ({
          team_name: r.team_name, players: r.players, handicap_strokes: data.use_handicaps ? Number(r.handicap_strokes) || 0 : 0,
          flight: r.flight || null, starting_hole: r.starting_hole || 1, tee_time: r.tee_time || null,
        })),
      });
      done();
      go(`${AREA}/event/${event.id}`, { replace: true });
    } catch (e) { set({ tried }); failed(e); setBusy(false); }
  };

  const { few, more: rest } = kinds(plan);
  const locked = (p) => plan.group && OUTING_PRESETS.includes(p.id);
  const pickKind = (p) => {
    if (locked(p)) { setLimit({ message: outingNote(plan), bookPlan: 'outing', groupPlan: true, planLimit: true }); return; }
    setLimit(null); setShowErrors(false); setData((d) => applyKind(d, p, plan)); if (p.id === 'custom') setChange(true);
  };
  const kindRow = (p) => (
    <Row key={p.id} title={p.title} note={locked(p) ? `${p.note}. Comes with the Outing plan` : p.note} mark={data.preset === p.id ? 'y' : ''} end={<span />}
      aria-pressed={data.preset === p.id} onClick={() => pickKind(p)} />
  );
  const nameless = !solo && data.scoring_mode !== 'single' && plan.id !== 'group_free' ? roster.filter((r) => !r.players.length).map((r) => r.team_name) : [];

  return (
    <div className="evp gh ne">
      <header className="ev-top">
        <Link className="ev-back" to={made_ ? `${AREA}/event/${made_.id}` : step > 1 ? link(step - 1) : `${AREA}/org/${data.orgId}`} onClick={made_ ? done : step > 1 ? back : undefined} aria-label={made_ ? 'Open the event' : step > 1 ? 'Back one question' : `Back to ${data.orgName}`}>‹</Link>
        <div><h1>New event</h1><p>Step {step} of 3{orgs.length > 1 ? ` · ${data.orgName}` : ''}</p></div>
      </header>
      <main className="ev-body" key={step} onPointerDown={touch} onInput={touch}>
        <h2 ref={top} tabIndex={-1}>{{ 1: 'What kind of day is it?', 2: 'Where and when?', 3: "Who's playing?" }[step]}</h2>

        {step === 1 && (
          <>
            {orgs.length > 1 && !params.get('org') && <label className="ev-field">For
              <select value={data.orgId} onChange={(e) => { const o = orgs.find((x) => x.id === e.target.value); const p = planInfo(o.group_plan); setData((d) => applyKind({ ...d, orgId: o.id, orgName: o.name, season_id: '' }, kinds(p).few[0], p)); }}>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select></label>}
            <List>
              {few.map(kindRow)}
              {(more || rest.some((p) => p.id === data.preset)) ? rest.map(kindRow) : <Row title="More formats" onClick={() => setMore(true)} />}
            </List>
            <PlanLimitNote error={limit} className="ev-warn" />
            <div className="gh-now live">
              <b>We'll set it up like this</b>
              <p>{setupWords(data)}</p>
              <button type="button" className="gh-text" aria-expanded={change} onClick={() => setChange(!change)}>{change ? 'Done changing' : 'Change any of it'}</button>
            </div>
            {data.rules_key && !change && <GuideToggle key={data.rules_key} guideKey={data.rules_key} label="How it's played" skinsCarryover={data.skins_carryover !== false} />}
            {change && <Change data={data} set={set} plan={plan} />}
          </>
        )}

        {step === 2 && (
          <>
            <label className={`ev-field${showErrors && at.name ? ' bad' : ''}`}>Name of the event
              <input id="ne-name" value={data.name} maxLength={120} aria-invalid={showErrors && !!at.name} onChange={(e) => set({ name: e.target.value })} /></label>
            {showErrors && at.name && <p className="ev-err" role="alert">{at.name}</p>}
            <CoursePick data={data} setData={setData} course={course} error={showErrors ? at.course : null} open={card} setOpen={setCard} />
            <div className="gh-label">Holes</div>
            <Pick label="Holes" value={data.holes} onPick={(v) => setData((d) => pickHoles(d, v))} options={[[18, '18 holes', data.courseHoleCount === 9 && !!data.courseId], [9, '9 holes']]} />
            <div className="ne-two">
              <label className="ev-field">Date<input type="date" value={data.date} onChange={(e) => set({ date: e.target.value, datePicked: true })} /></label>
              <label className={`ev-field${showErrors && at.time ? ' bad' : ''}`}>{data.start_type === 'tee_times' ? 'First tee time' : 'Start time'}
                <input type="time" value={data.start_time} aria-invalid={showErrors && !!at.time} onChange={(e) => set({ start_time: e.target.value })} /></label>
            </div>
            {showErrors && at.time && <p className="ev-err" role="alert">{at.time}</p>}
            {data.start_type === 'tee_times' && <label className="ev-field">Then one group every
              <select value={data.tee_interval} onChange={(e) => set({ tee_interval: Number(e.target.value) })}>{[7, 8, 9, 10, 12, 15].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>}
            {data.start_type !== 'tee_times' && !data.start_time && <p className="ev-soft">No time yet? Leave it empty and add it later.</p>}
            {course.leagues.length > 0 && <label className="ev-field">League
              <select value={data.season_id} onChange={(e) => set({ season_id: e.target.value })}><option value="">None</option>{course.leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
          </>
        )}

        {step === 3 && (
          <>
            <Pick label="Who's playing" value={data.way} onPick={(v) => { setShowErrors(false); set({ way: v, wayPicked: true }); }} options={[['list', 'Paste a list'], ['type', 'Type them in'], ['later', 'Later']]} />
            {data.way === 'list' && (
              <>
                <label className={`ev-field${showErrors && bad.length ? ' bad' : ''}`}>One {who} a line
                  <textarea rows={7} value={data.teamsRaw} onChange={(e) => set({ teamsRaw: e.target.value })} placeholder={solo ? 'Mike\nDave\nTom' : 'Magnolia: Mike, Dave, Tom, Joe\nCypress: Cal, Dee, Ray, Lou'} /></label>
                <details className="ne-more"><summary>From a file, or with handicaps and holes</summary>
                  <p className="ev-soft">Copy the rows from your spreadsheet, or open a .csv file. If the first row has headings, these are read: {solo ? 'Name' : 'Team, Player 1, Player 2'}, Handicap, Flight, Hole, Tee time.</p>
                  <label className="sc-btn out ev-small">Open a file<input type="file" className="sr-only" accept=".csv,text/csv,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size > 2 * 1024 * 1024) { setWrong('That file is over 2 MB. Is it the right one?'); return; } set({ teamsRaw: await f.text() }); }} /></label>
                </details>
              </>
            )}
            {data.way === 'type' && <Typed data={data} set={set} solo={solo} />}
            {data.way === 'later' ? (
              <div className="gh-now live"><b>No {who}s yet</b><p>Add them from the event page whenever you have them.</p></div>
            ) : roster.length > 0 && (
              <div className="gh-now live">
                <b>{count(roster.length, who)}{solo ? '' : `, ${count(roster.reduce((n, r) => n + r.players.length, 0), 'player')}`}</b>
                {nameless.length > 0 && <p>{listNames(nameless)} {nameless.length === 1 ? 'has' : 'have'} no names yet. You can send {nameless.length === 1 ? 'the team' : 'each team'} a link to fill them in.</p>}
                {data.start_type === 'shotgun' && <p>Starting holes are spread over the course.</p>}
                {data.start_type !== 'standard' && <details className="ne-more"><summary>Who starts where</summary>
                  {roster.slice(0, 60).map((r, i) => <p key={i}>{r.team_name}: hole {r.starting_hole}{r.group && r.group !== 'A' ? r.group : ''}{r.tee_time ? `, ${formatTeeTime(r.tee_time)}` : ''}</p>)}
                  {roster.length > 60 && <p>And {roster.length - 60} more.</p>}</details>}
              </div>
            )}
          </>
        )}

        {step === 3 && sidesOk && (noSides ? <p className="ev-soft">{NASSAU_LINE}</p> : <SidesPick golfers={golfers.map((x) => ({ id: x, name: x }))} sides={data.sides} switching={data.switching} holes={data.holes} maySwitch={maySwitch} onPick={(s, t) => set({ sides: s, switching: !!t })} games={data.enabled_games} />)}
        {step === 3 && sidesOk && !noSides && data.sides && !sides && <p className="ev-soft" role="alert">{NAMES_CHANGED}</p>}

        {notes.map((m) => <div key={m} className="ev-warn"><p>{m}</p></div>)}
        {showErrors && step !== 2 && errors.length > 0 && <div role="alert">{errors.map((m) => <p key={m} className="ev-err">{m}</p>)}</div>}
        {step === 3 && over && <PlanLimitNote error={{ message: 'More room comes with a bigger plan.', upgradePlan: playersUpgrade(plan).upgrade, currentPlan: plan.id }} className="ev-warn" orgId={data.orgId} orgName={data.orgName} />}
        {step > 1 && <PlanLimitNote error={limit} className="ev-warn" orgId={data.orgId} orgName={data.orgName} />}
        {wrong && <div className="ev-warn" role="alert"><p>{made_ && <><b>{made_.name} is made, but the {who}s aren't in yet.</b> </>}{wrong}</p>
          {made_ && <Link className="gh-text ne-link" to={`${AREA}/event/${made_.id}`} onClick={done}>Open it without them</Link>}</div>}
        {step === 3 && <AgreeLine className="ev-soft" />}
      </main>
      <div className="ev-dock" onPointerDown={() => { if (step === 3 && !calm && !touched.current) settle(CALM_LONG_MS); }}>
        {step === 3 && sides && <p className="ev-dock-sides" data-testid="dock-sides">{startWords(sides, turns)}</p>}
        {step < 3
          ? <button key={step} type="button" className="sc-btn" disabled={busy || (step === 2 && course.lookup.status === 'looking')} onClick={next}>{busy ? 'One moment…' : step === 1 ? 'Next: where and when' : "Next: who's playing"}</button>
          : <button key={step} type="button" className="sc-btn ev-yes" disabled={busy || !calm} onClick={make}>{busy ? 'Making it…' : made_ ? `Add the ${who}s again` : 'Make the event'}</button>}
      </div>
    </div>
  );
}

function Typed({ data, set, solo }) {
  const rows = data.typed;
  const last = useRef(null);
  const put = (i, more) => set({ typed: rows.map((r, j) => (j === i ? { ...r, ...more } : r)) });
  const add = () => { set({ typed: [...rows, { name: '', players: '', hcp: '' }] }); setTimeout(() => last.current?.focus(), 0); };
  return (
    <>
      {rows.map((r, i) => (
        <fieldset key={i} className="ne-team">
          <legend className="sr-only">{solo ? 'Player' : 'Team'} {i + 1}</legend>
          <label className="ev-field">{solo ? `Player ${i + 1}` : `Team ${i + 1}`}
            <input ref={i === rows.length - 1 ? last : undefined} value={r.name} maxLength={80} autoComplete="off" onChange={(e) => put(i, { name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && solo && r.name.trim()) { e.preventDefault(); add(); } }} /></label>
          {!solo && <label className="ev-field">Players, with commas between<input value={r.players} autoComplete="off" onChange={(e) => put(i, { players: e.target.value })} /></label>}
          {data.use_handicaps && <label className="ev-field ne-hcp">{solo ? 'Handicap' : 'Team handicap'}<input inputMode="numeric" value={r.hcp} placeholder="0" maxLength={3} onChange={(e) => put(i, { hcp: e.target.value.replace(/[^\d-]/g, '') })} /></label>}
        </fieldset>
      ))}
      <button type="button" className="sc-btn out ev-small" onClick={add}>Add another {solo ? 'player' : 'team'}</button>
    </>
  );
}
