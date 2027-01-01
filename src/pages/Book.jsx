// FL-96: fairwayslive.com/book. Asks only what the plan needs, the event
// before the person, then says exactly what happens next.
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import SiteFrame from '../components/SiteFrame.jsx';
import AgreeLine from '../components/AgreeLine.jsx';
import { Field, Pick } from '../components/FormBits.jsx';
import { BOOKABLE, EMPTY, PLAN_IDS, asks, bookingBody, bookingTrouble, checkBooking, needs, nonprofitLine, planOf, playsNow, sentRows, twoSteps } from '../lib/booking.js';
import { keepBooking, readBooking } from '../lib/bookDraft.js';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { readHeldStart, saveHeldStart } from '../lib/heldStart';
import { pressDone, pressKey } from '../lib/pressKey.js';
import { readReferral } from '../lib/referral';
import { START_PATH } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { PAGE_META } from '../../functions/_seo_pages.js';

const TITLE = { group: 'Tell me about your group', trip: 'Tell me about the trip', event: 'Tell me about the event', season: 'Tell me about the course', unsure: 'Ask me anything' };
const NAMED = { group: ['What\u2019s your group called?', 'Tuesday Skins Crew'], trip: ['What\u2019s the trip called?', 'Myrtle or Bust'], event: ['What\u2019s your outing called?', 'Riverbend Charity Scramble'] };

const Mail = () => <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>;

function Boxes({ id, step, form, put, errors }) {
  const { kind, name } = BOOKABLE[id];
  const box = (k, label, rest = {}) => asks(id, step).includes(k) && (
    <Field id={k} label={label} optional={!needs(id, k)} value={form[k]} onChange={(v) => put({ [k]: v }, k)} error={errors[k]} {...rest} />
  );
  return (
    <>
      {NAMED[kind] && box('organization', NAMED[kind][0], { placeholder: NAMED[kind][1], maxLength: 160, autoComplete: 'off' })}
      {kind === 'season' && box('course', 'Course name', { maxLength: 160, autoComplete: 'off' })}
      <div className="s-two">
        {box('event_date', kind === 'trip' ? 'When do you go?' : 'When is it, or roughly when?', { placeholder: kind === 'trip' ? 'April 2027' : 'June 2027', maxLength: 40, autoComplete: 'off' })}
        {kind === 'event' && box('course', 'Course and town', { placeholder: 'Course name, town', maxLength: 160, autoComplete: 'off' })}
      </div>
      {box('teams', 'About how many teams?', { inputMode: 'numeric', maxLength: 3, autoComplete: 'off' })}
      {asks(id, step).includes('format') && (
        <>
          <Pick legend={<>Format <i>(optional)</i></>} name="format" value={form.format} onChange={(v) => put({ format: v })} options={['Scramble', 'Best ball', 'Other', 'Not sure'].map((v) => [v, v])} />
          <Pick legend={<>Start <i>(optional)</i></>} name="start" value={form.start} onChange={(v) => put({ start: v })} options={['Shotgun', 'Tee times', 'Not sure yet'].map((v) => [v, v])} />
        </>
      )}
      {box('name', 'Your name', { autoComplete: 'name', maxLength: 120 })}
      <div className="s-two">
        {box('email', 'Email', { type: 'email', inputMode: 'email', autoComplete: 'email', maxLength: 160 })}
        {box('phone', 'Phone', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 40 })}
      </div>
      {box('notes', kind === 'season' ? 'What do you run now?' : kind === 'unsure' ? 'What are you trying to do?' : 'Anything I should know?', { area: true, rows: 3, maxLength: 1900, placeholder: kind === 'season' ? 'Monday league, member-guest, two charity scrambles' : undefined })}
      {asks(id, step).includes('nonprofit') && (
        <div className="s-form">
          <label className="s-ck"><input type="checkbox" checked={form.nonprofit} onChange={(e) => put({ nonprofit: e.target.checked }, 'ein')} />
            <span>We’re a nonprofit or park district. {nonprofitLine(id)}</span></label>
          {form.nonprofit && <Field id="ein" label="EIN" optional value={form.ein} onChange={(v) => put({ ein: v }, 'ein')} error={errors.ein} inputMode="numeric" maxLength={12} autoComplete="off" placeholder="12-3456789" help="Or send your determination letter after booking." />}
        </div>
      )}
      <input className="s-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={(e) => put({ website: e.target.value })} aria-label={`${name} website`} />
    </>
  );
}

function PlanPicker({ now, onPick }) {
  return (
    <div className="s-plans" role="group" aria-label="Plans">
      {PLAN_IDS.map((id) => {
        const p = planOf(id);
        return <button key={id} type="button" aria-pressed={id === now} onClick={() => onPick(id)}><b>{p.name}</b><span>{p.price || 'Ask me anything'}</span></button>;
      })}
    </div>
  );
}

// The page is the customer's copy: we don't email them one.
function Sent({ sent }) {
  const head = useRef(null);
  useEffect(() => { window.scrollTo(0, 0); head.current?.focus({ preventScroll: true }); }, []);
  const { id, form, repeat, founding } = sent;
  const { kind } = BOOKABLE[id];
  if (repeat) {
    return (
      <div className="s-form">
        <div className="s-head"><h1 ref={head} tabIndex={-1}>You may already have a group</h1>
          <p className="s-sub">There’s already a booking from this email. If you started your group, use your group code to get back to it. If not, I’ll write to you within one business day.</p></div>
        <a className="s-b" href="/login">Get back to our round</a>
        <p className="s-fine">Questions? <Mail /></p>
      </div>
    );
  }
  const dated = kind === 'event' || kind === 'season';
  return (
    <div className="s-in s-split is-top">
      <div className="s-head">
        <h1 ref={head} tabIndex={-1}>Got it. Here’s what happens next.</h1>
        <ol className="s-time">
          <li><h2>Within one business day</h2><p>I email you at {form.email.trim()} to {dated ? 'confirm the date and details' : 'answer and get you going'}.</p></li>
          <li><h2>{dated ? 'Once we agree' : 'Then'}</h2><p>{kind === 'event' ? 'I send the invoice and build your event.' : kind === 'season' ? 'I send the invoice and set up your course.' : kind === 'unsure' ? 'You pick what fits. No payment until you do.' : 'I set you up and send one invoice.'}</p></li>
          {kind === 'event' && <li><h2>Before event day</h2><p>You get the scorecards, and captains can fill in their teams from a link.</p></li>}
        </ol>
        {kind === 'event' && <p><Link className="s-b" to="/sample">Show the committee a sample board</Link></p>}
        {founding && <p>Your founding rate of $995 for the 2027 season is noted.</p>}
      </div>
      <div className="s-card">
        <h2>What you sent</h2>
        <dl className="s-kv">{sentRows(form, id).map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
        <p className="s-fine">Save this page or take a screenshot. Something wrong? Write to <Mail />.</p>
      </div>
    </div>
  );
}

export default function Book() {
  usePageTitle(PAGE_META['/book'].title);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const id = PLAN_IDS.includes(params.get('plan')) ? params.get('plan') : null;
  const [form, setForm] = useState(readBooking);
  const [errors, setErrors] = useState({});
  const [trouble, setTrouble] = useState('');
  const [changing, setChanging] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const [held] = useState(readHeldStart); // booked in this tab, not started yet
  const busy = useRef(false);
  const top = useRef(null);
  // Step 2 is its own stop for the Back button. A link straight to it, with
  // nothing typed yet, starts at step 1.
  const two = !!id && twoSteps(id);
  const step = two && params.get('step') === '2' && !Object.keys(checkBooking(form, id, 1)).length ? 2 : 1;

  useEffect(() => { keepBooking(form); }, [form]);
  // A reload on step 2 comes back empty. Say so in the address too, or the
  // first letter typed would jump to step 2.
  const lostStep = step === 1 && params.has('step');
  useEffect(() => { if (lostStep) setParams((p) => dropStep(p), { replace: true }); }, [lostStep, setParams]);
  useEffect(() => { window.scrollTo(0, 0); }, [step, id]);

  const put = (patch, ...about) => {
    setForm((f) => ({ ...f, ...patch }));
    if (about.length) setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !about.includes(k))));
  };
  const pick = (next) => { setChanging(false); setErrors({}); setTrouble(''); setParams((p) => { const q = new URLSearchParams(p); q.set('plan', next); return dropStep(q); }, { replace: true }); };

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    setTrouble('');
    const found = checkBooking(form, id, step);
    setErrors(found);
    const key = Object.keys(found)[0];
    if (key) {
      const at = document.getElementById(key);
      at?.focus({ preventScroll: true });
      at?.scrollIntoView({ block: 'center' });
      return;
    }
    if (two && step === 1) { setChanging(false); setParams((p) => { const q = new URLSearchParams(p); q.set('step', '2'); return q; }); return; }
    busy.current = true;
    setSending(true);
    const offline = navigator.onLine === false;
    try {
      // FL-106: until an answer is in, every press is for this one booking, also
      // with a typo put right or another plan picked in between.
      const body = bookingBody(form, id, readReferral());
      const { key, changed } = pressKey('booking', JSON.stringify(body), { stick: true });
      const r = await api.submitLead({ ...body, once: key, ...(changed ? { changed } : {}) });
      pressDone('booking');
      const token = typeof r?.start_token === 'string' ? r.start_token : null;
      if (r?.duplicate) { // FL-96: the fourth in ten minutes is not saved
        setTrouble('This one wasn\u2019t saved: three requests from this email came in just now. Send it again in ten minutes.');
        busy.current = false;
        setSending(false);
        return;
      }
      keepBooking(EMPTY);
      if (token) {
        // FL-70: the group plays now, held for approval; one invoice later.
        saveHeldStart({ token, plan: r.plan || id, name: BOOKABLE[id].name });
        navigate(START_PATH);
        return;
      }
      setSent({ id, form, repeat: r?.start_note === 'repeat', founding: !!planOf(id).founding });
    } catch (ex) {
      if (ex?.status === 409) pressDone('booking');
      setTrouble(bookingTrouble(ex, { offline }));
      busy.current = false;
      setSending(false);
    }
  };

  if (sent) return <SiteFrame><section className="s-sec"><Sent sent={sent} /></section></SiteFrame>;

  const plan = id && planOf(id);
  const last = !two || step === 2;
  return (
    <SiteFrame>
      <section className="s-sec">
        <div className="s-form" ref={top}>
          {held && <p className="s-msg">You’re booked, and your group can play now. <Link to={START_PATH}>Start your first round</Link></p>}
          {!plan ? (
            <>
              <div className="s-head"><h1>What are you booking?</h1><p className="s-sub">Pick a plan and I’ll only ask what it needs. Playing just once, up to four of you? <Link to={START_PATH}>Start free</Link>.</p></div>
              <PlanPicker now={null} onPick={pick} />
              <p className="s-fine">Rather email? Write to <Mail />.</p>
            </>
          ) : (
            <form className="s-form" onSubmit={submit} noValidate>
              <div className="s-sum">
                <div><b>{plan.name}{plan.price && `, ${plan.price}`}</b><small>{plan.per && `${plan.per[0].toUpperCase()}${plan.per.slice(1)}. `}No payment now.</small></div>
                <button type="button" className="s-t" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>{changing ? 'Close' : 'Change'}</button>
              </div>
              {changing && <PlanPicker now={id} onPick={pick} />}
              <div className="s-head">
                {two && <p className="s-fine">Step {step} of 2</p>}
                <h1>{step === 2 ? 'Where do I reach you?' : TITLE[plan.kind]}</h1>
              </div>
              <Boxes id={id} step={step} form={form} put={put} errors={errors} />
              {trouble && <div className="s-msg" role="alert"><p>{trouble} What you typed is still here. You can also write to <Mail />.</p></div>}
              <button className="s-b" type="submit" disabled={sending}>{sending ? 'Sending\u2026' : !last ? 'Next: how to reach you' : playsNow(id) ? 'Book it and play' : 'Send my request'}</button>
              {step === 2 && <button type="button" className="s-t" onClick={() => setParams((p) => dropStep(p))}>Back to the {plan.kind === 'season' ? 'course' : 'event'}</button>}
              <p className="s-fine">{!last ? 'Two short steps. Nothing is sent yet.'
                : playsNow(id) ? `No payment now. You can start playing right after this${id === 'trip' ? ', or set it up for a later day' : ''}, and I send one invoice for the ${id === 'trip' ? 'trip' : 'season'}.`
                : 'No payment now. I write back within one business day.'}</p>
              {last && <AgreeLine className="s-fine" />}
            </form>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}

function dropStep(q) {
  return new URLSearchParams([...q].filter(([k]) => k !== 'step'));
}
