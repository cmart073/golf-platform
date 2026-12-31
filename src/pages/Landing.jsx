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
import { roundToReturnTo, savedFreeRound } from '../lib/freeRound';
import SiteFrame from '../components/SiteFrame.jsx';
import PracticeHole from '../components/PracticeHole.jsx';
import { saveHeldStart, readHeldStart } from '../lib/heldStart';
import AgreeLine from '../components/AgreeLine.jsx';
import {
  FOUNDING, foundingOpen, seasonCardNote, seasonCardPrice, seasonOption, FOUNDING_LINE, ONSITE_LINE, OUTING_INCLUDES, SEASON_INCLUDES,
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

// FL-95: the four doubts that stop a group, answered in the open. Points,
// never money (FL-29).
const FAQ = [
  { q: 'Bad signal?', a: 'Scores wait on the phone and send when it comes back.' },
  { q: 'Do my buddies need an app?', a: 'No. They tap a link. Nobody signs up.' },
  { q: 'What\u2019s the catch with Free?', a: 'Up to four players, and the round is deleted 72 hours after the last score.' },
  { q: 'Does it handle money?', a: 'Never. It keeps scores and points.' },
];

// Questions that come up once a group is choosing a plan (FL-71).
const GROUP_FAQ = [
  { q: 'Can we play net?', a: 'Yes. When you start, give one player strokes and the round is scored as net, with strokes on the hardest holes when the course card has them.' },
  { q: 'How do I get our round on another phone?', a: 'Use your group code on My round. You get the code when you start, and it brings you back to your round from any phone.' },
  { q: 'What happens when we upgrade?', a: 'Your group and its rounds are kept all season, with a season table, head-to-head records and one-tap rematch. Chris sends one invoice for the season.' },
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
export const REPEAT_NOTE = 'Already started your group? Use your group code on My round, at the top, or open your saved scorecard. Otherwise Chris will reach out.';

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
        <Link className="lp-btn lp-btn-primary" to={START_PATH}>Start a free round</Link>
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

const OUTING_PRICE = PLAN_LIST.outing.price;
function seasonDoor(now = new Date()) {
  const usd = (n) => `$${n.toLocaleString('en-US')}`;
  return foundingOpen(now) ? `${usd(FOUNDING.price)} for ${FOUNDING.season} if you book by March 1.` : `${usd(FOUNDING.standard)} a season.`;
}

// FL-95: this phone's own round comes first.
function WelcomeBack({ round }) {
  const names = (Array.isArray(round.players) ? round.players : []).slice(0, 4);
  const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return (
    <section className="s-back" aria-label="Your round">
      <div className="s-in">
        <p><strong>Welcome back{who ? `, ${who}` : ''}</strong> Your last round is saved on this phone.</p>
        <p className="s-row"><a className="s-b s-sm" href={round.scorer_url}>Keep scoring</a>
          {round.leaderboard_url && <a className="s-b s-o s-sm" href={round.leaderboard_url}>Leaderboard</a>}</p>
      </div>
    </section>
  );
}

export default function Landing() {
  const [back] = useState(() => roundToReturnTo(savedFreeRound()));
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
    <SiteFrame wide>
      {back && <WelcomeBack round={back} />}

      <section className="s-sec">
        <div className="s-in s-split">
          <div className="s-head">
            <h1>Tap a score. Everyone sees it.</h1>
            <p className="s-sub">Live scoring for your golf group or your outing, on the phones you already carry. No app, no account. Try hole 7 right here.</p>
            <p className="s-row s-pc"><Link className="s-b" to={START_PATH}>Start a free round</Link><a className="s-b s-o" href="#pricing">Plan an outing</a></p>
          </div>
          <PracticeHole />
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in">
          <h2 className="s-h2">What are you playing?</h2>
          <div className="s-three">
            <a className="s-door" href="/golf-groups"><strong>A round with my group</strong><span>The same guys every week, or a trip. Match play and skins are free for up to four.</span><u>See how groups play</u></a>
            <a className="s-door is-ink" href="#pricing"><strong>An outing I’m running</strong><span>Charity, company or club event. I set it up for you, from ${OUTING_PRICE}.</span><u>See what I do for you</u></a>
            <a className="s-door is-white" href="#pricing"><strong>A season at our course</strong><span>Leagues, member events and scrambles under one price. {seasonDoor()}</span><u>See what’s covered</u></a>
          </div>
        </div>
      </section>

      <section className="s-sec">
        <div className="s-in">
          <h2 className="s-h2">From the first tee to who won</h2>
          <ol className="s-strip" tabIndex={0} aria-label="How a round goes">
            <li><div className="s-card" aria-hidden="true"><span className="s-fake">Mike</span><span className="s-fake">Dave</span></div>
              <h3>Type your names</h3><p>Two are enough. Add two more if you have them.</p></li>
            <li><div className="s-card" aria-hidden="true"><span className="s-bubble">Leaderboard’s live. No excuses today.</span></div>
              <h3>Text the link to the group</h3><p>It opens on any phone. Nobody signs up.</p></li>
            <li><div className="s-card" aria-hidden="true"><div className="s-lb"><div><span className="s-num">1</span><b>Dave</b><small>F</small><span className="s-num s-topar is-over">+4</span></div><div><span className="s-num">2</span><b>Mike</b><small>F</small><span className="s-num s-topar is-over">+5</span></div></div></div>
              <h3>Watch it, and argue less</h3><p>Scores, skins and who’s up, hole by hole. Sample round.</p></li>
          </ol>
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in">
          <h2 className="s-h2">The four things people ask</h2>
          <dl className="s-four">
            {FAQ.map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>)}
          </dl>
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split">
          <h2 className="s-h2">Run live at a <span className="s-nowrap">full-field</span> scramble</h2>
          <div className="s-head">
            <p className="s-sub">July 2026: four-person teams, a shotgun start, QR scorecards on every cart, skins worked out on their own and the leaderboard on the clubhouse TV.</p>
            <p>I’m Chris, a golfer and software engineer. I built this for my own group. Write to me at <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
          </div>
        </div>
      </section>

      {/* The plans and the booking form, until outings, courses and pricing
          have pages of their own (FL-94's card lists the order). */}
      <div className="landing">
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
          <div className="lp-group-points">
            <div className="lp-group-point"><strong>Points after every round</strong><p>Beat the field, score points. Win and you get the most, last place gets nothing. On League you can set your own, like 5, 3, 2, 1.</p></div>
            <div className="lp-group-point"><strong>Any game counts</strong><p>Stroke play, best ball, 2-person scrambles, skins, Nassau, wolf, bingo bango bongo. You pick which game decides the round. Free rounds have match play, stroke play and skins.</p></div>
            <div className="lp-group-point"><strong>Bragging rights on record</strong><p>Head-to-head records, your best partner, form and every past season, all on one page your group can open.</p></div>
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
                {p.id === 'free' ? <Link to={START_PATH} className="lp-btn lp-btn-ghost">Start a free round</Link> : (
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
          <div className="lp-faq lp-faq-dark" id="faq">
            {GROUP_FAQ.map((f) => (
              <details key={f.q} className="lp-faq-item"><summary>{f.q}</summary><p>{f.a}</p></details>
            ))}
          </div>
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

      {/* ═══ BOOK ═══ */}
      <section id="book" className="lp-section lp-section-book">
        <div className="lp-section-inner lp-book-wrap">
          <div className="lp-section-head">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Plans and booking</div>
            <h2 className="lp-h2">Pick a plan. <em>I'll handle the rest.</em></h2>
            <p className="lp-lede lp-lede-sm">I'm Chris, a golfer and software engineer. For a free round, up to four players, all you need is <Link to={START_PATH}>two names</Link>. For a paid plan, I'll only ask what that plan needs and reach out within one business day to set you up.</p>
          </div>
          <BookingForm />
        </div>
      </section>
      </div>
    </SiteFrame>
  );
}
