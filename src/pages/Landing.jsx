import React, { useState, useEffect } from 'react';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { Link } from 'react-router-dom';
import { api } from '../api';
import '../styles/season.css';

const PACKAGES = [
  {
    id: 'outing',
    name: 'Outing',
    price: '$249',
    per: 'per event',
    blurb: 'Everything a charity scramble or club event needs, set up for you.',
    items: [
      'I build the event and load your teams',
      'Printed QR scorecard pack, one per team',
      'Live leaderboard on phones and the clubhouse TV',
      'Skins, closest to the pin and long drive',
      'Sponsor logos on the leaderboard and TV',
      'Results sheet the same day',
    ],
  },
  {
    id: 'outing_onsite',
    name: 'Outing + On-site',
    price: '$399',
    per: 'per event',
    featured: true,
    blurb: 'Same as Outing, and I am at the course with you on event day.',
    items: [
      'Everything in Outing',
      'On-site at registration and the turn',
      'TV and big-screen setup at the clubhouse',
      'Sponsor slides rotating on the TV',
      'Rules-desk fixes handled for you all day',
    ],
    note: 'Peoria and Bloomington-Normal area',
  },
  {
    id: 'season',
    name: 'Course Season',
    price: '$1,500',
    per: 'April to October',
    blurb: 'For courses that run their own scrambles, leagues and member events.',
    items: [
      'Unlimited club-run events at one course',
      'Your logo and colors on every board',
      'Weekly leagues, skins and match play',
      'Three on-site event days included',
    ],
    note: 'Founding course rate $995 through March 1, 2027',
  },
];


const GROUP_PLANS = [
  {
    id: 'free',
    name: 'Free',
    label: 'Group: Free',
    price: '$0',
    per: 'forever',
    who: 'You and one buddy',
    items: [
      'Season points table for 2 players',
      'Every round counts, any game',
      'Live scoring and leaderboards',
      'Rivalries, partners and past seasons shown locked',
    ],
  },
  {
    id: 'foursome',
    name: 'Foursome',
    label: 'Group: Foursome',
    price: '$29',
    per: 'per season',
    who: 'Up to 4 players',
    featured: true,
    items: [
      'Everything in Free',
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
      'Points by place, your way (5, 3, 2, 1 or your own)',
      'I set up your season and rules with you',
    ],
  },
];

const PACKAGE_OPTIONS = ['Outing', 'Outing + On-site', 'Course Season', ...GROUP_PLANS.map((g) => g.label), 'Not sure yet'];

function initialPackage() {
  if (typeof window === 'undefined') return 'Outing + On-site';
  const plan = new URLSearchParams(window.location.search).get('plan');
  const g = GROUP_PLANS.find((x) => x.id === plan);
  return g ? g.label : 'Outing + On-site';
}


// Pick a group plan from the pricing cards: fill the form's package and
// scroll to it without reloading the page.
function pickGroupPlan(e, id) {
  e.preventDefault();
  window.history.replaceState(null, '', `?plan=${id}#book`);
  window.dispatchEvent(new CustomEvent('fl-plan', { detail: id }));
  document.getElementById('book')?.scrollIntoView({ behavior: 'smooth' });
}

function BookingForm() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', organization: '', event_name: '', event_date: '', course: '', teams: '', format: initialPackage().startsWith('Group') ? 'Golf group season' : 'Scramble', package: initialPackage(), notes: '', website: '' });
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  useEffect(() => {
    const onPlan = (e) => {
      const g = GROUP_PLANS.find((x) => x.id === e.detail);
      if (g) setForm((f) => ({ ...f, package: g.label, format: 'Golf group season' }));
    };
    window.addEventListener('fl-plan', onPlan);
    return () => window.removeEventListener('fl-plan', onPlan);
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setState('sending');
    setError('');
    try {
      await api.submitLead(form);
      setState('sent');
    } catch (ex) {
      setError(ex.message || 'Something went wrong. Please try again.');
      setState('idle');
    }
  };

  if (state === 'sent') {
    return (
      <div className="lp-book-done">
        <h3>Thanks, your date is in.</h3>
        <p>I'll reach out within one business day to confirm the details and send a quote.</p>
        <p>Questions before then? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
      </div>
    );
  }

  return (
    <form className="lp-book-form" onSubmit={submit}>
      <div className="lp-book-grid">
        <label>Your name *<input required value={form.name} onChange={set('name')} autoComplete="name" /></label>
        <label>Email *<input required type="email" value={form.email} onChange={set('email')} autoComplete="email" /></label>
        <label>Phone<input value={form.phone} onChange={set('phone')} autoComplete="tel" /></label>
        <label>Organization or charity<input value={form.organization} onChange={set('organization')} /></label>
        <label>Event name<input value={form.event_name} onChange={set('event_name')} placeholder="Spring Charity Scramble" /></label>
        <label>Event date<input type="date" value={form.event_date} onChange={set('event_date')} /></label>
        <label>Course<input value={form.course} onChange={set('course')} /></label>
        <label>Number of teams<input type="number" min="1" value={form.teams} onChange={set('teams')} /></label>
        <label>Format
          <select value={form.format} onChange={set('format')}>
            {['Scramble', 'Best ball', 'Stroke play', 'Match play', 'League', 'Golf group season', 'Not sure yet'].map((f) => <option key={f}>{f}</option>)}
          </select>
        </label>
        <label>Package
          <select value={form.package} onChange={set('package')}>
            {PACKAGE_OPTIONS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
      </div>
      <label className="lp-book-notes">Anything else? Side games, sponsors, shotgun start
        <textarea rows="3" value={form.notes} onChange={set('notes')} />
      </label>
      <input className="lp-hp" tabIndex="-1" autoComplete="off" value={form.website} onChange={set('website')} aria-hidden="true" />
      {error && <div className="lp-book-error">{error}</div>}
      <button className="lp-btn lp-btn-primary" type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending...' : 'Request my date'}
      </button>
      <p className="lp-book-fine">No payment now. I'll confirm availability and send an invoice once you're happy with the plan. Rather email? Write to <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
    </form>
  );
}

export default function Landing() {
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
            <a href="/admin">Organizer login</a>
            <a href="#book" className="lp-nav-cta">Book an outing</a>
          </div>
        </div>
      </nav>

      {/* ═══ HERO ═══ */}
      <header className="lp-hero">
        <div className="lp-hero-grid-bg" aria-hidden="true"></div>
        <div className="lp-hero-inner">
          <div className="lp-hero-copy">
            <div className="lp-eyebrow">
              <span className="lp-dot"></span> Live scoring for golf outings · Peoria, IL
            </div>
            <h1 className="lp-h1">
              Live scoring,<br />
              <em>beautifully</em> done.
            </h1>
            <p className="lp-lede">
              Fairways Live is a boutique scoring platform for the events that deserve more than a paper scorecard. Real-time leaderboards, custom games, and course-branded everything — from the QR code on the cart to the screen in the clubhouse.
            </p>
            <div className="lp-cta-row">
              <a href="#book" className="lp-btn lp-btn-primary">
                Book your outing
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 12h14M13 5l7 7-7 7"/></svg>
              </a>
              <a href="#pricing" className="lp-btn lp-btn-ghost">See pricing</a>
            </div>
            <div className="lp-trust">
              <div className="lp-trust-item"><strong>18</strong><span>holes, hole-by-hole</span></div>
              <div className="lp-trust-divider"></div>
              <div className="lp-trust-item"><strong>Live</strong><span>updates, no refresh</span></div>
              <div className="lp-trust-divider"></div>
              <div className="lp-trust-item"><strong>QR</strong><span>one tap to score</span></div>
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
                <div className="lp-mini-sub">carries $40</div>
              </div>
            </div>
            <div className="lp-preview-decor lp-preview-decor-2" aria-hidden="true">
              <div className="lp-mini-card">
                <div className="lp-mini-label">Closest to pin · 14</div>
                <div className="lp-mini-value">J. Marten</div>
                <div className="lp-mini-sub">4′ 2″</div>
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
              <p>Skins, Wolf, match play, Nassau, side bets, closest-to-the-pin — run them alongside the main event without a spreadsheet in sight.</p>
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
              <h3>Build the event</h3>
              <p>Drop in your course, bulk-import teams, wire up the games. Ten minutes, tops.</p>
            </div>
            <div className="lp-step-conn" aria-hidden="true"></div>
            <div className="lp-step">
              <div className="lp-step-num">02</div>
              <h3>Print the QR pack</h3>
              <p>One card per team. Hand them out at registration and head for the starter.</p>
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
                Stroke play is just the headline. Run skins and a Nassau alongside the scramble, or Wolf and Nine Points for the Saturday group — all in one event, all scored live.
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
                <div className="lp-game-pot">Pot: $80 · carried from 8</div>
              </div>
              <div className="lp-game-card lp-game-card-2">
                <div className="lp-game-card-head"><span className="lp-game-tag lp-game-tag-alt">MATCH</span><span className="lp-game-hole">Redbud v. Hickory</span></div>
                <div className="lp-game-match">
                  <div><span>Redbud</span><strong>2 UP</strong></div>
                  <div className="lp-game-thru">thru 11</div>
                </div>
              </div>
              <div className="lp-game-card lp-game-card-3">
                <div className="lp-game-card-head"><span className="lp-game-tag lp-game-tag-gold">CTP</span><span className="lp-game-hole">Hole 14 · Par 3</span></div>
                <div className="lp-game-winner">
                  <div className="lp-game-name">J. Marten</div>
                  <div className="lp-game-score">4′ 2″</div>
                </div>
                <div className="lp-game-pot">1st to post · 6 groups remaining</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ PROOF ═══ */}
      <section className="lp-proof">
        <div className="lp-section-inner">
          <p className="lp-proof-quote">Run live in July 2026 at a full-field four-person shotgun scramble in Peoria: QR scorecards on every cart, tee-box assignments by hole, skins settled automatically and the leaderboard on the clubhouse TV.</p>
        </div>
      </section>

      {/* ═══ PRICING ═══ */}
      <section id="pricing" className="lp-section">
        <div className="lp-section-inner">
          <div className="lp-section-head lp-section-head-center">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Simple pricing</div>
            <h2 className="lp-h2">One price per outing. <em>Set up for you.</em></h2>
            <p className="lp-lede lp-lede-sm">Most outings cover it with one leaderboard sponsor. Nonprofits get 20% off. You pay by invoice once your date is confirmed. Questions about pricing? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
          </div>
          <div className="lp-price-grid">
            {PACKAGES.map((p) => (
              <div key={p.id} className={`lp-price ${p.featured ? 'lp-price-featured' : ''}`}>
                {p.featured && <div className="lp-price-tag">Most booked</div>}
                <h3>{p.name}</h3>
                <div className="lp-price-amt">{p.price}<span>{p.per}</span></div>
                <p className="lp-price-blurb">{p.blurb}</p>
                <ul className="lp-feat-list">
                  {p.items.map((i) => <li key={i}>{i}</li>)}
                </ul>
                {p.note && <div className="lp-price-note">{p.note}</div>}
                <a href="#book" className={`lp-btn ${p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'}`}>Request a date</a>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ GOLF GROUPS ═══ */}
      <section id="groups" className="lp-section lp-section-dark">
        <div className="lp-section-inner">
          <div className="lp-section-head lp-section-head-center">
            <div className="lp-eyebrow"><span className="lp-dot"></span> For golf groups</div>
            <h2 className="lp-h2">Your golf group's clubhouse. <em>One link, your games, your season.</em></h2>
            <p className="lp-lede lp-lede-sm" style={{ color: 'var(--lp-cream)' }}>
              Two buddies every Tuesday, a Saturday foursome, a 2v2 scramble one week and stroke play the next. Every round you play goes on one season table, whatever the game.
            </p>
          </div>
          <div className="lp-group-points">
            <div className="lp-group-point"><strong>Points after every round</strong><p>Beat the field, score points. Win and you get the most, last place gets nothing. Or set your own, like 5, 3, 2, 1.</p></div>
            <div className="lp-group-point"><strong>Any game counts</strong><p>Stroke play, scrambles, skins, Nassau, wolf, bingo bango bongo. You pick which game decides the round.</p></div>
            <div className="lp-group-point"><strong>Bragging rights on record</strong><p>Head-to-head records, your best partner, form and every past season, all on one page your group can open.</p></div>
          </div>
          <div className="lp-group-grid">
            {GROUP_PLANS.map((p) => (
              <div key={p.id} className={`lp-price ${p.featured ? 'lp-price-featured' : ''}`}>
                {p.featured && <div className="lp-price-tag">Most groups</div>}
                <h3>{p.name}</h3>
                <div className="lp-group-who">{p.who}</div>
                <div className="lp-price-amt">{p.price}<span>{p.per}</span></div>
                <ul className="lp-feat-list">
                  {p.items.map((i) => <li key={i}>{i}</li>)}
                </ul>
                <a href={`?plan=${p.id}#book`} onClick={(e) => pickGroupPlan(e, p.id)}
                  className={`lp-btn ${p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'}`}>
                  {p.price === '$0' ? 'Start free' : `Get ${p.name}`}
                </a>
              </div>
            ))}
          </div>
          <p className="lp-lede lp-lede-sm" style={{ color: 'var(--lp-cream)', textAlign: 'center', marginTop: '2rem' }}>
            Tell me about your group below and I'll set it up for you. Paid plans are invoiced once a season.
          </p>
        </div>
      </section>

      {/* ═══ BOOK ═══ */}
      <section id="book" className="lp-section lp-section-book">
        <div className="lp-section-inner lp-book-wrap">
          <div className="lp-section-head">
            <div className="lp-eyebrow lp-eyebrow-dark"><span className="lp-dot"></span> Book an outing</div>
            <h2 className="lp-h2">Tell me about <em>your event.</em></h2>
            <p className="lp-lede lp-lede-sm">I'm Chris, a Peoria golfer and software engineer. I build every event myself and answer my own phone. Send your date and I'll get back to you within one business day.</p>
          </div>
          <BookingForm />
        </div>
      </section>

      {/* ═══ CTA ═══ */}
      <section className="lp-cta-section">
        <div className="lp-cta-inner">
          <h2 className="lp-h2">Your next event <em>deserves this.</em></h2>
          <p>Member-guests, charity outings, Saturday skins games — if there's a scorecard, there's a case for doing it live.</p>
          <div className="lp-cta-row lp-cta-row-center">
            <a href="#book" className="lp-btn lp-btn-primary">Book your outing</a>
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
            <a href="#book">Book an outing</a>
            <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <a href="/admin">Organizer login</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
