import React, { useState, useEffect } from 'react';
import { readReferral } from '../lib/referral';
import { compareColumns, compareRows } from '../lib/groupCompare';
import { perPlayerLine } from '../lib/plans';
import { GROUP_PLANS as PLAN_LIST } from '../../functions/_season.js';

const TRIP = PLAN_LIST.trip;
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { START_PATH } from '../lib/startLinks.js';
import { saveHeldStart, readHeldStart } from '../lib/heldStart';
import AgreeLine from '../components/AgreeLine.jsx';
import {
  foundingOpen, seasonCardNote, seasonCardPrice, seasonOption, FOUNDING_LINE, ONSITE_LINE, OUTING_INCLUDES, SEASON_INCLUDES,
  SEASON_ONSITE_LINE, NONPROFIT_LINE, nonprofitPrice,
} from '../../functions/_pricing.js';
import '../styles/season.css';

const PACKAGES = [
  {
    id: 'outing',
    name: 'Outing',
    price: '$299',
    per: 'per event',
    includes: OUTING_INCLUDES,
    blurb: 'Everything a charity scramble or club event needs, set up for you.',
    items: [
      'I build the event and load your teams',
      'Printed QR scorecard pack, one per team',
      'Live leaderboard on phones and the clubhouse TV',
      'Skins and side games alongside the scramble',
      'Sponsor logos on the leaderboard and TV',
      'Results sheet the same day',
    ],
  },
  {
    id: 'outing_onsite',
    name: 'Outing + On-site',
    price: '$499',
    per: 'per event',
    featured: true,
    includes: OUTING_INCLUDES,
    blurb: 'Same as Outing, and I am at the course with you on event day.',
    items: [
      'Everything in Outing',
      'On-site at registration and the turn',
      'TV and big-screen setup at the clubhouse',
      'Sponsor slides rotating on the TV',
      'Rules-desk fixes handled for you all day',
    ],
    note: ONSITE_LINE,
  },
  {
    id: 'season',
    name: 'Course Season',
    // FL-92: while the founding rate is on, seasonCardPrice() replaces these two.
    price: '$1,500',
    per: 'April 1 to October 31',
    includes: SEASON_INCLUDES,
    blurb: 'For courses that run their own scrambles, leagues and member events.',
    items: [
      'Unlimited club-run events at one course',
      'Your logo and colors on every board',
      'Weekly leagues, skins and match play',
      SEASON_ONSITE_LINE,
    ],
    // FL-56: the founding line shows only while booking is open (seasonCardNote).
    seasonNote: true,
  },
];


const GROUP_PLANS = [
  {
    id: 'free',
    name: 'Free',
    label: 'Group: Free',
    price: '$0',
    per: 'no card',
    who: 'You and up to 3 buddies',
    // FL-35: since FL-19 a Free round is kept 72 hours after its last score.
    items: [
      'No app, no sign-up, nothing to pay',
      'Live scorecard and leaderboard for up to 4 players',
      'Match play or stroke play, skins optional',
      'Kept 72 hours after your last score',
      'Season table and records come with Foursome',
    ],
  },
  {
    id: 'foursome',
    name: 'Foursome',
    label: 'Group: Foursome',
    price: '$29',
    per: 'per season',
    who: 'Keep your rounds all season',
    featured: true,
    items: [
      'Everything in Free, for up to 4 players',
      'Rounds kept all season',
      'Head-to-head records for every pair',
      'Best-partner records for team games',
      'Double-points rounds for your majors',
      'Every past season and all-time standings',
    ],
  },
  {
    id: 'crew',
    name: 'Crew',
    label: 'Group: Crew',
    price: '$79',
    per: 'per season',
    who: 'Up to 16 players',
    items: [
      'Everything in Foursome',
      'Room for the whole Saturday crew',
      'Your group name, logo and colors',
      'Count only your best rounds if you like',
    ],
  },
  {
    id: 'league',
    name: 'League',
    label: 'Group: League',
    price: '$149',
    per: 'per season',
    who: '17 players and up',
    items: [
      'Everything in Crew',
      'No player limit',
      'League rounds, pairs formats and side games',
      'Points by place, your way (5, 3, 2, 1 or your own)',
      'I set up your season and rules with you',
    ],
  },
];

// Every plan someone can pick, cheapest first, by the id used in ?plan=
// links. Each plan asks only for what Chris needs to set it up: the more
// a plan costs, the more it asks.
const PLAN_OPTIONS = [
  { id: 'free', label: 'Group: Free', name: 'Free', price: '$0', sub: 'Up to 4 players' },
  { id: 'foursome', label: 'Group: Foursome', name: 'Foursome', price: '$29', sub: 'Up to 4 players' },
  { id: 'crew', label: 'Group: Crew', name: 'Crew', price: '$79', sub: 'Up to 16 players' },
  { id: 'league', label: 'Group: League', name: 'League', price: '$149', sub: '17 players and up' },
  // FL-69: one trip, up to 24 players.
  { id: 'trip', label: 'Trip pass', name: 'Trip pass', price: `$${TRIP.price}`, sub: `One trip, up to ${TRIP.players} players` },
  { id: 'outing', label: 'Outing', name: 'Outing', price: '$299', sub: 'One event' },
  { id: 'outing_onsite', label: 'Outing + On-site', name: 'Outing + On-site', price: '$499', sub: 'One event, I am there' },
  // FL-54: price and line come from seasonOption() (founding $995 until March 1, 2027).
  { id: 'season', label: 'Course Season', name: 'Course Season', price: '$1,500', sub: 'April 1 to October 31', season: true },
  { id: 'unsure', label: 'Not sure yet', name: 'Not sure yet', price: '', sub: 'Ask me anything' },
];

// Fields per plan. "req" fields must be filled; the rest are optional.
const GROUP_FIELDS = { fields: ['name', 'email', 'organization'], req: ['name', 'email', 'organization'] };
// FL-54: course and town: optional on Outing, needed on Outing + On-site to
// confirm the on-site day.
const OUTING_FIELDS = { fields: ['name', 'email', 'phone', 'organization', 'course', 'event_date', 'teams', 'notes'], req: ['name', 'email', 'phone', 'organization'] };
const ONSITE_FIELDS = { fields: OUTING_FIELDS.fields, req: [...OUTING_FIELDS.req, 'course'] };
const PLAN_FIELDS = {
  free: { fields: ['email'], req: ['email'] },
  foursome: GROUP_FIELDS,
  crew: GROUP_FIELDS,
  league: GROUP_FIELDS,
  trip: { fields: ['name', 'email', 'organization', 'event_date', 'notes'], req: ['name', 'email', 'organization'] },
  outing: OUTING_FIELDS,
  outing_onsite: ONSITE_FIELDS,
  season: { fields: ['name', 'email', 'phone', 'course', 'notes'], req: ['name', 'email', 'phone', 'course'] },
  unsure: { fields: ['name', 'email', 'notes'], req: ['name', 'email'] },
};

const GROUP_IDS = ['free', 'foursome', 'crew', 'league'];
// FL-54: the plans a nonprofit or park district can say so on.
const NONPROFIT_IDS = ['outing', 'outing_onsite', 'season'];
// The nonprofit price for the plan picked, e.g. "$249 instead of $299".
function nonprofitNote(planId) {
  const pricingId = planId === 'season' ? 'course_season' : planId;
  const price = nonprofitPrice(pricingId);
  const list = PLAN_OPTIONS.find((p) => p.id === planId)?.price;
  return price != null && list ? `$${price.toLocaleString('en-US')} instead of ${list}` : 'nonprofit price';
}

function fieldLabel(key, planId) {
  const group = GROUP_IDS.includes(planId);
  switch (key) {
    case 'name': return 'Your name';
    case 'email': return 'Email';
    case 'phone': return 'Phone';
    case 'organization': return group ? 'Group name' : 'Organization or event';
    case 'event_date': return 'Event date, or roughly when';
    case 'teams': return 'About how many teams';
    case 'course': return planId === 'season' ? 'Course name' : 'Course name and town';
    case 'notes': return 'Anything you want me to know?';
    default: return key;
  }
}

const FIELD_INPUT = {
  name: { autoComplete: 'name' },
  email: { type: 'email', autoComplete: 'email' },
  phone: { type: 'tel', autoComplete: 'tel' },
  organization: { autoComplete: 'organization' },
  event_date: { placeholder: 'May 2027' },
  teams: { type: 'number', min: 1, max: 999, inputMode: 'numeric' },
  course: {},
};

function validPlan(id) {
  return PLAN_OPTIONS.some((x) => x.id === id) ? id : null;
}

function initialPlan() {
  if (typeof window === 'undefined') return null;
  return validPlan(new URLSearchParams(window.location.search).get('plan'));
}

// Pick a plan from the pricing cards: fill the form's plan and scroll to
// it without reloading the page.
function pickPlan(e, id) {
  e.preventDefault();
  window.history.replaceState(null, '', `?plan=${id}#book`);
  window.dispatchEvent(new CustomEvent('fl-plan', { detail: id }));
  document.getElementById('book')?.scrollIntoView({ behavior: 'smooth' });
}

// FL-71: plain answers for golf groups. Points, never money (FL-29).
const FAQ = [
  { q: 'Do my buddies need an app or an account?', a: 'No. Everyone opens the same link in their phone\u2019s browser. Nobody downloads anything or signs up.' },
  { q: 'Is Free really free? What\u2019s the catch?', a: 'Free covers a round for up to four players and costs nothing. Free rounds are deleted 72 hours after the last score. Upgrade if you want to keep them.' },
  { q: 'Does it work with bad signal?', a: 'Yes. Scores wait on the phone and send when signal comes back.' },
  { q: 'Can we play net?', a: 'Yes. When you start, give one player strokes and the round is scored as net, with strokes on the hardest holes when the course card has them.' },
  { q: 'Do you handle money?', a: 'No. Fairways Live keeps scores and points only. It never holds, collects or pays out money.' },
  { q: 'How do I get our round on another phone?', a: 'Use your group code on Log in. You get the code when you start, and it brings you back to your round from any phone.' },
  { q: 'What happens when we upgrade?', a: 'Your group and its rounds are kept all season, with a season table, head-to-head records and one-tap rematch. Chris sends one invoice for the season.' },
];

// FL-65: what a group gets on the course. Points, never money (FL-29).
const BUDDY_FEATURES = [
  { title: 'Match status as you go', text: '"2 UP thru 11" after every hole, and skins that carry. Nassau presses and wolf picks come with Foursome and up.' },
  { title: 'Works with spotty signal', text: 'Scores wait on the phone and send when signal comes back.' },
  { title: 'No app, no account', text: 'Nobody downloads anything or signs up. The link is the scorecard.' },
  { title: 'Points tally', text: "Who's up in points at the end of the round. Points only, never money.", paid: true },
];
const GROUP_PLAN_KEY = { free: 'group_free', foursome: 'foursome', crew: 'crew', league: 'league' };

const EMPTY = { name: '', email: '', phone: '', organization: '', event_date: '', teams: '', course: '', notes: '', website: '', nonprofit: false, ein: '' };

// FL-54: the Course Season choice shows the founding rate while it's open.
function planChoices(now = new Date()) {
  return PLAN_OPTIONS.map((p) => (p.season ? { ...p, ...seasonOption(now) } : p));
}

// FL-77: a play-now link this tab already got (kept through a refresh).
function initialHeld() {
  return typeof window === 'undefined' ? null : readHeldStart();
}

// FL-78: the plans that play right after booking (one invoice later).
export const PLAY_NOW_IDS = ['foursome', 'crew', 'trip'];
export const PLAY_NOW_FINE = 'No payment now. Start playing right after this; Chris sends one invoice for the season. ';
export const PLAY_NOW_FINE_TRIP = 'No payment now. Start playing right after this, or set it up now for a later day: your week starts with your first score. Chris sends one invoice for the trip. ';
export const REPEAT_NOTE = 'Already started your group? Use your group code on Log in, or open your saved scorecard. Otherwise Chris will reach out.';

function BookingForm() {
  const navigate = useNavigate();
  const [held0] = useState(initialHeld);
  const [plan, setPlan] = useState(() => held0?.plan || initialPlan());
  const [form, setForm] = useState(EMPTY);
  const [state, setState] = useState(held0 ? 'sent' : 'idle');
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  useEffect(() => {
    const onPlan = (e) => { const id = validPlan(e.detail); if (id) setPlan(id); };
    window.addEventListener('fl-plan', onPlan);
    return () => window.removeEventListener('fl-plan', onPlan);
  }, []);

  const choices = planChoices();
  const founding = foundingOpen();
  const choice = choices.find((x) => x.id === plan);
  const spec = plan ? PLAN_FIELDS[plan] : null;
  const paid = choice && choice.price && choice.price !== '$0';
  const nonprofitOk = NONPROFIT_IDS.includes(plan);
  const [sentFounding, setSentFounding] = useState(false);
  const [startToken, setStartToken] = useState(held0?.token || null);
  const [heldPlan, setHeldPlan] = useState(held0?.plan || null);
  const [startNote, setStartNote] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!spec) { setError('Pick a plan first.'); return; }
    setState('sending');
    setError('');
    const body = { package: choice.label, website: form.website };
    const referral = readReferral();
    if (referral) { body.ref = referral.ref; body.via = referral.via; }
    for (const k of spec.fields) body[k] = form[k];
    // FL-54: the server decides the founding rate; the form never sends it.
    if (nonprofitOk) {
      body.nonprofit = !!form.nonprofit;
      if (form.nonprofit && form.ein.trim()) body.ein = form.ein.trim();
    }
    try {
      const r = await api.submitLead(body);
      // FL-70: Foursome and Crew can start playing now (held for approval).
      // FL-76: plan is the booked plan id (sets the start form's player cap).
      // FL-77: kept in this tab so a refresh doesn't lose the link.
      const token = r && typeof r.start_token === 'string' ? r.start_token : null;
      const bookedPlan = r && ['foursome', 'crew', 'trip'].includes(r.plan) ? r.plan : (PLAY_NOW_IDS.includes(plan) ? plan : null);
      setStartToken(token);
      setHeldPlan(bookedPlan);
      setStartNote(!token && r?.start_note === 'repeat' ? 'repeat' : null);
      if (token) saveHeldStart({ token, plan: bookedPlan, name: choice?.name });
      setSentFounding(plan === 'season' && founding);
      setState('sent');
      if (token) navigate(START_PATH);
    } catch (ex) {
      setError(ex.message || 'Something went wrong. Please try again.');
      setState('idle');
    }
  };

  // FL-94: the round itself starts on /start, which reads the same link.
  if (state === 'sent' && startToken) {
    return (
      <div className="lp-book-done">
        <h3>You're set. Your group can play now.</h3>
        <p>{heldPlan === 'trip' ? 'Chris will send one invoice for the trip. You can set up your first day before the trip.' : 'Chris will send one invoice for the season.'}</p>
        <Link className="lp-btn lp-btn-primary" to={START_PATH}>Start your first round</Link>
      </div>
    );
  }

  if (state === 'sent') {
    return (
      <div className="lp-book-done">
        <h3>Thanks, you're in.</h3>
        <p>{startNote === 'repeat' ? REPEAT_NOTE : paid
          ? "I'll email you within one business day to get what I need, set you up and send the invoice."
          : "I'll email you within one business day with everything you need to get going."}</p>
        {sentFounding && <p>Your founding rate of $995 for the 2027 season is noted.</p>}
        <p>Questions before then? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
      </div>
    );
  }

  const picker = (
      <fieldset className="lp-plan-step">
        <legend>1. Which plan?</legend>
        <div className="lp-plan-pick" role="radiogroup">
          {choices.map((p) => (
            <label key={p.id} className={`lp-plan-opt ${plan === p.id ? 'is-on' : ''}`}>
              <input type="radio" name="plan" value={p.id} checked={plan === p.id} onChange={() => { setPlan(p.id); setError(''); }} />
              <span className="lp-plan-opt-name">{p.name}</span>
              <span className="lp-plan-opt-price">{p.price || ' '}</span>
              <span className="lp-plan-opt-sub">{p.sub}</span>
            </label>
          ))}
        </div>
      </fieldset>
  );

  // Free needs no booking: it has its own page.
  if (plan === 'free') {
    return (
      <div className="lp-book-form">
        {picker}
        <p>No booking needed. Type two names and your round is live, for up to four players.</p>
        <a className="lp-btn lp-btn-primary" href={START_PATH}>Start a free round</a>
      </div>
    );
  }

  return (
    <form className="lp-book-form" onSubmit={submit}>
      {picker}

      {spec && (
        <fieldset className="lp-plan-step">
          <legend>2. A few details</legend>
          <div className="lp-book-grid">
            {spec.fields.filter((k) => k !== 'notes').map((k) => (
              <label key={k} className={spec.fields.length === 1 ? 'lp-book-wide' : ''}>
                {fieldLabel(k, plan)}{spec.req.includes(k) ? ' *' : ' (optional)'}
                <input value={form[k]} onChange={set(k)} required={spec.req.includes(k)}
                  placeholder={k === 'organization' && GROUP_IDS.includes(plan) ? 'Tuesday Skins Crew'
                    : k === 'course' && plan !== 'season' ? 'Course name, town' : undefined}
                  {...FIELD_INPUT[k]} />
              </label>
            ))}
          </div>
          {plan === 'season' && founding && <p className="lp-book-fine lp-book-founding">{FOUNDING_LINE}</p>}
          {nonprofitOk && (
            <div className="lp-book-nonprofit">
              <label className="lp-book-check">
                <input type="checkbox" checked={form.nonprofit}
                  onChange={(e) => setForm((f) => ({ ...f, nonprofit: e.target.checked }))} />
                We're a nonprofit or park district ({nonprofitNote(plan)})
              </label>
              {form.nonprofit && (
                <>
                  <label>EIN (optional, like 12-3456789)
                    <input value={form.ein} onChange={set('ein')} inputMode="numeric" maxLength={12} autoComplete="off" />
                  </label>
                  <p className="lp-book-fine">Or send your determination letter after booking.</p>
                  {plan === 'season' && founding && (
                    <p className="lp-book-fine">The founding rate is lower, so you'd pay $995; the nonprofit discount doesn't add to it.</p>
                  )}
                </>
              )}
            </div>
          )}
          {spec.fields.includes('notes') && (
            <label className="lp-book-notes">{fieldLabel('notes', plan)} (optional)
              <textarea rows="2" value={form.notes} onChange={set('notes')} />
            </label>
          )}
        </fieldset>
      )}

      <input className="lp-hp" tabIndex="-1" autoComplete="off" value={form.website} onChange={set('website')} aria-hidden="true" />
      {error && <div className="lp-book-error">{error}</div>}
      {spec && (
        <button className="lp-btn lp-btn-primary" type="submit" disabled={state === 'sending'}>
          {state === 'sending' ? 'Sending...' : 'Get started'}
        </button>
      )}
      {spec && <AgreeLine />}
      <p className="lp-book-fine">
        {!spec ? 'Pick a plan and I will only ask what that plan needs. '
          : plan === 'trip' ? PLAY_NOW_FINE_TRIP
          : PLAY_NOW_IDS.includes(plan) ? PLAY_NOW_FINE
          : paid ? "No payment now. I'll email you, set you up and send an invoice once you're happy. " : "Free, no card needed. "}
        Rather email? Write to <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.
      </p>
    </form>
  );
}

export default function Landing() {
  // A link to one part of this page (/?plan=outing#book, /#pricing from the
  // start page's menu). The browser's own jump runs before React has drawn
  // the page, so it lands on the hero; scroll here. Once more when the fonts
  // are in: they change the height of everything above. Never after they have
  // started to scroll themselves.
  useEffect(() => {
    const part = window.location.hash.slice(1);
    if (!part) return;
    const theirs = ['wheel', 'touchstart', 'keydown'];
    let mine = true;
    const stop = () => { mine = false; };
    const go = () => { if (mine) document.getElementById(part)?.scrollIntoView(); };
    theirs.forEach((n) => window.addEventListener(n, stop, { once: true, passive: true }));
    const id = requestAnimationFrame(() => { go(); document.fonts?.ready.then(go); });
    return () => { stop(); cancelAnimationFrame(id); theirs.forEach((n) => window.removeEventListener(n, stop)); };
  }, []);

  return (
    <div className="landing">
      {/* ═══ NAV ═══ */}
      <nav className="lp-nav">
        <div className="lp-nav-inner">
          <Link to="/" className="lp-brand">
            <img src="/brand/fairways-live-logo.svg" alt="Fairways Live" width="177" height="40" style={{ height: '40px', width: 'auto' }} />
          </Link>
          <div className="lp-nav-links">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#pricing">Pricing</a>
            <a href="#groups">Golf groups</a>
            <a href="/login" className="lp-nav-keep">Log in</a>
            <a href={START_PATH} className="lp-nav-keep lp-nav-free">Start free</a>
            <a href="#book" className="lp-nav-cta">Get started</a>
          </div>
        </div>
      </nav>

      {/* ═══ HERO ═══ */}
      <header className="lp-hero">
        <div className="lp-hero-grid-bg" aria-hidden="true"></div>
        <div className="lp-hero-inner">
          <div className="lp-hero-copy">
            <div className="lp-eyebrow">
              <span className="lp-dot"></span> Live golf scoring for outings and golf groups
            </div>
            <h1 className="lp-h1">
              Live scoring,<br />
              <em>beautifully</em> done.
            </h1>
            <p className="lp-lede">
              Real-time leaderboards for the games you play. Match play and skins are free for your golf buddies, and I set up outings, leagues and courses for you.
            </p>
            <div className="lp-audience">
              <a href="#pricing" className="lp-aud">
                <strong>Outings and tournaments</strong>
                <span>Charity, company and club events. From $299.</span>
              </a>
              <a href="#pricing" className="lp-aud">
                <strong>Golf courses</strong>
                <span>Leagues and member events all season.</span>
              </a>
              <a href={START_PATH} className="lp-aud">
                <strong>Golf groups and buddies</strong>
                <span>Live match play and skins for your group. Free, no app, no sign-up.</span>
              </a>
            </div>
            <div className="lp-cta-row">
              <a href="#book" className="lp-btn lp-btn-primary">
                Get started
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 12h14M13 5l7 7-7 7"/></svg>
              </a>
              <a href={START_PATH} className="lp-btn lp-btn-ghost lp-btn-free">Start a free round</a>
            </div>
          </div>

          {/* ═══ Leaderboard preview card ═══ */}
          <div className="lp-hero-visual">
            <div className="lp-preview-window">
              <div className="lp-preview-chrome">
                <span></span><span></span><span></span>
                <div className="lp-preview-url">fairwayslive.com / your-course / spring-scramble</div>
              </div>
              <div className="lp-preview-body">
                <div className="lp-preview-header">
                  <div>
                    <div className="lp-preview-eyebrow">LIVE · THRU 12</div>
                    <div className="lp-preview-title">Spring Invitational</div>
                  </div>
                  <div className="lp-preview-pill"><span className="lp-pulse"></span> Updating</div>
                </div>
                <div className="lp-lb">
                  {[
                    { pos: '1', name: 'Team Magnolia', score: '−9', thru: '12' },
                    { pos: '2', name: 'Team Cypress', score: '−7', thru: '12' },
                    { pos: 'T3', name: 'Team Redbud', score: '−5', thru: '11' },
                    { pos: 'T3', name: 'Team Dogwood', score: '−5', thru: '13' },
                    { pos: '5', name: 'Team Hickory', score: '−2', thru: '12' },
                  ].map((r, i) => (
                    <div className={`lp-lb-row ${i === 0 ? 'lp-lb-lead' : ''}`} key={i} style={{ animationDelay: `${0.15 + i * 0.08}s` }}>
                      <span className="lp-lb-pos">{r.pos}</span>
                      <span className="lp-lb-name">{r.name}</span>
                      <span className="lp-lb-thru">thru {r.thru}</span>
                      <span className="lp-lb-score">{r.score}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="lp-preview-decor lp-preview-decor-1" aria-hidden="true">
              <div className="lp-mini-card">
                <div className="lp-mini-label">Skins · Hole 7</div>
                <div className="lp-mini-value">Magnolia</div>
                <div className="lp-mini-sub">carries 2 skins</div>
              </div>
            </div>
            <div className="lp-preview-decor lp-preview-decor-2" aria-hidden="true">
              <div className="lp-mini-card">
                <div className="lp-mini-label">Birdie · Hole 14</div>
                <div className="lp-mini-value">J. Marten</div>
                <div className="lp-mini-sub">on the TV ticker</div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ═══ FEATURES ═══ */}
      <section id="features" className="lp-section">
        <div className="lp-section-inner">
          <div className="lp-section-head">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> What's on the card</div>
            <h2 className="lp-h2">Everything an event needs.<br /><em>Nothing it doesn't.</em></h2>
          </div>

          <div className="lp-feature-grid">
            <div className="lp-feature lp-feature-lg">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 21V5l9-2 9 2v16"/>
                  <path d="M3 21h18M8 9h.01M12 9h.01M16 9h.01M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"/>
                </svg>
              </div>
              <h3>Live leaderboards</h3>
              <p>Hole-by-hole scores push to the board the moment they're entered. Big-screen TV mode for the clubhouse, a mobile view for every golfer in the field.</p>
              <ul className="lp-feat-list">
                <li>Gross, net, and team scoring</li>
                <li>Ties broken by matching cards</li>
                <li>TV mode for bar-side viewing</li>
              </ul>
            </div>

            <div className="lp-feature">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="3" width="7" height="7" rx="1"/>
                  <rect x="14" y="3" width="7" height="7" rx="1"/>
                  <rect x="3" y="14" width="7" height="7" rx="1"/>
                  <path d="M14 14h3v3h-3zM18 14h3M14 18h3M18 18v3"/>
                </svg>
              </div>
              <h3>QR scorecards</h3>
              <p>Print a pack, hand them out at the first tee. One scan, one tap per hole. No app, no account.</p>
            </div>

            <div className="lp-feature">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M12 2l2.5 6.5L21 9l-5 4.5L17.5 21 12 17.5 6.5 21 8 13.5 3 9l6.5-.5z"/>
                </svg>
              </div>
              <h3>Custom games</h3>
              <p>Skins alongside the main event. Wolf, match play, Nassau and bingo bango bongo for a group on one card. No spreadsheet in sight.</p>
            </div>

            <div className="lp-feature">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <circle cx="12" cy="12" r="9"/>
                  <path d="M12 3a15 15 0 010 18M3 12h18"/>
                </svg>
              </div>
              <h3>Course branded</h3>
              <p>Your logo, your colors, your course name — on the leaderboard, the scorecard, the shareable link. Boutique by default.</p>
            </div>

            <div className="lp-feature">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="4" width="18" height="16" rx="2"/>
                  <path d="M3 10h18M8 14h4"/>
                </svg>
              </div>
              <h3>Rules-desk control</h3>
              <p>Override a locked card, fix a fat-fingered score, reopen a hole at the turn. The pro shop has every key on the ring.</p>
            </div>

            <div className="lp-feature">
              <div className="lp-feature-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M21 15a4 4 0 01-4 4H7l-4 4V6a4 4 0 014-4h10a4 4 0 014 4v9z"/>
                </svg>
              </div>
              <h3>Locks &amp; attestation</h3>
              <p>Golfers lock their own card when it's signed. Cards stay immutable until an admin says otherwise — just like a real rules committee.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ HOW IT WORKS ═══ */}
      <section id="how" className="lp-section lp-section-dark">
        <div className="lp-section-inner">
          <div className="lp-section-head lp-section-head-center">
            <div className="lp-eyebrow lp-eyebrow-light"><span className="lp-dot"></span> From first tee to final putt</div>
            <h2 className="lp-h2 lp-h2-light">Three steps. <em>That's the round.</em></h2>
          </div>
          <div className="lp-steps">
            <div className="lp-step">
              <div className="lp-step-num">01</div>
              <h3>Tell me about your event</h3>
              <p>Send me your course, teams and games. On the outing plans I build the event and load your teams.</p>
            </div>
            <div className="lp-step-conn" aria-hidden="true"></div>
            <div className="lp-step">
              <div className="lp-step-num">02</div>
              <h3>Hand out the QR pack</h3>
              <p>One printed card per team. Give them out at registration and head for the starter.</p>
            </div>
            <div className="lp-step-conn" aria-hidden="true"></div>
            <div className="lp-step">
              <div className="lp-step-num">03</div>
              <h3>Watch it unfold</h3>
              <p>Scores stream to the leaderboard. The TV in the grill is already showing the lead change.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ GAMES ═══ */}
      <section id="games" className="lp-section">
        <div className="lp-section-inner">
          <div className="lp-games-split">
            <div className="lp-games-copy">
              <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Games &amp; side action</div>
              <h2 className="lp-h2">However you like to <em>play it.</em></h2>
              <p className="lp-lede lp-lede-sm">
                Stroke play is just the headline. Run skins and net skins alongside the scramble, or Nassau, Wolf and Nine Points for the Saturday group. All scored live.
              </p>
              <div className="lp-chips">
                {['Stroke play', 'Match play', 'Scramble', 'Skins', 'Nassau', 'Wolf', 'Nine Points', 'Bingo Bango Bongo', 'Net & gross', 'Shotgun starts'].map(g => (
                  <span className="lp-chip" key={g}>{g}</span>
                ))}
              </div>
            </div>
            <div className="lp-games-visual">
              <div className="lp-game-card lp-game-card-1">
                <div className="lp-game-card-head"><span className="lp-game-tag">SKINS</span><span className="lp-game-hole">Hole 9 · Par 4</span></div>
                <div className="lp-game-winner">
                  <div className="lp-game-name">Cypress</div>
                  <div className="lp-game-score">3 <span>(−1)</span></div>
                </div>
                <div className="lp-game-pot">Worth 2 skins · carried from 8</div>
              </div>
              <div className="lp-game-card lp-game-card-2">
                <div className="lp-game-card-head"><span className="lp-game-tag lp-game-tag-alt">MATCH</span><span className="lp-game-hole">Redbud v. Hickory</span></div>
                <div className="lp-game-match">
                  <div><span>Redbud</span><strong>2 UP</strong></div>
                  <div className="lp-game-thru">thru 11</div>
                </div>
              </div>
              <div className="lp-game-card lp-game-card-3">
                <div className="lp-game-card-head"><span className="lp-game-tag lp-game-tag-gold">BIRDIE</span><span className="lp-game-hole">Hole 14 · Par 3</span></div>
                <div className="lp-game-winner">
                  <div className="lp-game-name">J. Marten</div>
                  <div className="lp-game-score">2 <span>(−1)</span></div>
                </div>
                <div className="lp-game-pot">Live on the leaderboard and TV</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ PROOF ═══ */}
      <section className="lp-proof">
        <div className="lp-section-inner">
          <p className="lp-proof-quote">Run live in July 2026 at a full-field four-person shotgun scramble: QR scorecards on every cart, tee-box assignments by hole, skins worked out automatically and the leaderboard on the clubhouse TV.</p>
        </div>
      </section>

      {/* ═══ GOLF GROUPS ═══ */}
      <section id="groups" className="lp-section lp-section-dark">
        <div className="lp-section-inner">
          <div className="lp-section-head lp-section-head-center">
            <div className="lp-eyebrow"><span className="lp-dot"></span> For golf groups</div>
            <h2 className="lp-h2">Your golf group's clubhouse. <em>One link, your games, your season.</em></h2>
            <p className="lp-lede lp-lede-sm" style={{ color: 'var(--lp-cream)' }}>
              Two buddies every Tuesday, a Saturday foursome, a 2v2 scramble one week and stroke play the next. On a paid plan, every round you play goes on one season table, whatever the game.
            </p>
          </div>
          {/* FL-65: how it works for a group */}
          <ol className="lp-buddy-steps">
            <li><strong>Type your names</strong><span>Up to four on Free. No app, no account for anyone.</span></li>
            <li><strong>Text your buddies the leaderboard link</strong><span>It opens on any phone.</span></li>
            <li><strong>Scores, skins and who's up, live on every phone</strong><span>Enter each hole as you play.</span></li>
          </ol>
          <div className="lp-group-points">
            <div className="lp-group-point"><strong>Points after every round</strong><p>Beat the field, score points. Win and you get the most, last place gets nothing. On League you can set your own, like 5, 3, 2, 1.</p></div>
            <div className="lp-group-point"><strong>Any game counts</strong><p>Stroke play, best ball, 2-person scrambles, skins, Nassau, wolf, bingo bango bongo. You pick which game decides the round.</p></div>
            <div className="lp-group-point"><strong>Bragging rights on record</strong><p>Head-to-head records, your best partner, form and every past season, all on one page your group can open.</p></div>
          </div>
          <div className="lp-buddy-features">
            {BUDDY_FEATURES.map((f) => (
              <div key={f.title} className="lp-buddy-feature">
                <strong>{f.title}</strong>{f.paid && <span className="lp-paid-tag">Foursome and up</span>}
                <p>{f.text}</p>
              </div>
            ))}
          </div>
          <div className="lp-group-grid">
            {GROUP_PLANS.map((p) => (
              <div key={p.id} className={`lp-price ${p.featured ? 'lp-price-featured' : ''}`}>
                <h3>{p.name}</h3>
                <div className="lp-group-who">{p.who}</div>
                <div className="lp-price-amt">{p.price}<span>{p.per}</span></div>
                {perPlayerLine(GROUP_PLAN_KEY[p.id]) && <div className="lp-per-player">{perPlayerLine(GROUP_PLAN_KEY[p.id])}</div>}
                <ul className="lp-feat-list">
                  {p.items.map((i) => <li key={i}>{i}</li>)}
                </ul>
                {p.id === 'free' ? <a href={START_PATH} className="lp-btn lp-btn-ghost">Start free</a> : (
                  <a href={`?plan=${p.id}#book`} onClick={(e) => pickPlan(e, p.id)}
                    className={`lp-btn ${p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'}`}>Get {p.name}</a>
                )}
              </div>
            ))}
          </div>
          <div className="lp-compare-wrap" role="region" aria-label="Compare golf group plans" tabIndex={0}>
            <table className="lp-compare">
              <thead><tr><th scope="col"></th>{compareColumns().map((c) => <th key={c.id} scope="col">{c.name}</th>)}</tr></thead>
              <tbody>
                {compareRows().map((row) => (
                  <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((c, n) => <td key={n}>{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="lp-lede lp-lede-sm" style={{ color: 'var(--lp-cream)', textAlign: 'center', marginTop: '2rem' }}>
            Free takes two names and a minute, with no email or card. A season runs Jan 1 to Dec 31. Start in December and the rest of December is free. No card on the site: Chris sends one invoice for the season.
          </p>
          <p className="lp-lede lp-lede-sm lp-group-trust" style={{ color: 'var(--lp-cream)', textAlign: 'center', marginTop: '0.75rem' }}>
            No ads. Free rounds are deleted 72 hours after the last score. I'm Chris, a golfer and software engineer, and I built this for my own group.
          </p>
          {/* FL-69: golf trips */}
          <div className="lp-trip-block" id="trips">
            <div>
              <strong>Golf trips</strong>
              <p>Bachelor party, buddies trip, member-guest weekend: one leaderboard for the whole trip. ${TRIP.price}.</p>
              <p className="lp-trip-fine">Up to {TRIP.players} players and up to {TRIP.trip_days} days within one week. Scrambles, teams and shotgun starts are in. Kept {TRIP.keep_days} days after your last day.</p>
            </div>
            <a href="?plan=trip#book" onClick={(e) => pickPlan(e, 'trip')} className="lp-btn lp-btn-ghost lp-btn-trip">Get a Trip pass</a>
          </div>
          <p className="lp-lede lp-lede-sm lp-group-outing-note" style={{ color: 'var(--lp-cream)', textAlign: 'center', marginTop: '0.75rem' }}>
            Group plans are for your regular group and league: match play, side games and pairs formats. Charity scrambles and shotgun outings are on the Outing plan. A buddies trip with a scramble day fits the Trip pass.
          </p>
        </div>
      </section>

      {/* ═══ PRICING ═══ */}
      <section id="pricing" className="lp-section">
        <div className="lp-section-inner">
          <div className="lp-section-head lp-section-head-center">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> For outings and courses</div>
            <h2 className="lp-h2">One price per outing. <em>Set up for you.</em></h2>
            <p className="lp-lede lp-lede-sm">One leaderboard sponsor can cover the price. {NONPROFIT_LINE} You pay by invoice once your date is confirmed. Questions about pricing? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
          </div>
          <div className="lp-price-grid">
            {PACKAGES.map((p) => (p.seasonNote ? { ...p, ...seasonCardPrice() } : p)).map((p) => (
              <div key={p.id} className={`lp-price ${p.featured ? 'lp-price-featured' : ''}`}>
                <h3>{p.name}</h3>
                <div className="lp-price-amt">{p.price}<span>{p.per}</span></div>
                {p.includes && <div className="lp-plan-includes">{p.includes}</div>}
                <p className="lp-price-blurb">{p.blurb}</p>
                <ul className="lp-feat-list">
                  {p.items.map((i) => <li key={i}>{i}</li>)}
                </ul>
                {(p.seasonNote ? seasonCardNote() : p.note) && (
                  <div className="lp-price-note">{p.seasonNote ? seasonCardNote() : p.note}</div>
                )}
                <a href={`?plan=${p.id}#book`} onClick={(e) => pickPlan(e, p.id)}
                  className={`lp-btn ${p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'}`}>Get {p.name}</a>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ FAQ (FL-71) ═══ */}
      <section id="faq" className="lp-section lp-faq-section">
        <div className="lp-section-inner lp-faq">
          <div className="lp-section-head">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Questions from golf groups</div>
            <h2 className="lp-h2">Before your first round</h2>
          </div>
          {FAQ.map((f) => (
            <details key={f.q} className="lp-faq-item">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
          <p className="lp-faq-more">More on the games: <a href="/skins">skins</a>, <a href="/match-play">match play</a>, <a href="/nassau">Nassau</a>, <a href="/golf-trips">golf trips</a>.</p>
        </div>
      </section>

      {/* ═══ BOOK ═══ */}
      <section id="book" className="lp-section lp-section-book">
        <div className="lp-section-inner lp-book-wrap">
          <div className="lp-section-head">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Get started</div>
            <h2 className="lp-h2">Pick a plan. <em>I'll handle the rest.</em></h2>
            <p className="lp-lede lp-lede-sm">I'm Chris, a golfer and software engineer. For a free round, up to four players, all you need is <a href={START_PATH}>two names</a>. For a paid plan, I'll only ask what that plan needs and reach out within one business day to set you up.</p>
          </div>
          <BookingForm />
        </div>
      </section>

      {/* ═══ CTA ═══ */}
      <section className="lp-cta-section">
        <div className="lp-cta-inner">
          <h2 className="lp-h2">Your next round <em>deserves this.</em></h2>
          <p>Charity outings, course leagues, the Tuesday skins game. If there's a scorecard, there's a case for doing it live.</p>
          <div className="lp-cta-row lp-cta-row-center">
            <a href="#book" className="lp-btn lp-btn-primary">Get started</a>
            <a href={START_PATH} className="lp-btn lp-btn-ghost lp-btn-free">Start a free round</a>
          </div>
        </div>
      </section>

      {/* ═══ FOOTER ═══ */}
      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <img src="/brand/fairways-live-logo-dark.svg" alt="Fairways Live" className="lp-footer-logo" width="177" height="40" style={{ height: '40px', width: 'auto' }} />
          <div className="lp-footer-meta">
            <span>© {new Date().getFullYear()} Fairways Live</span>
            <span className="lp-footer-dot">·</span>
            <span>Built for the pro shop, the starter, and everyone in between.</span>
          </div>
          <div className="lp-footer-links">
            <a href="#book">Get started</a>
            <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <a href="/login">Log in</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
