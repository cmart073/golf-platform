import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import PracticeHole from '../components/PracticeHole.jsx';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { roundToReturnTo, savedFreeRound } from '../lib/freeRound';
import { compareColumns, compareRows } from '../lib/groupCompare';
import { perPlayerLine } from '../lib/plans';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import { GROUP_PLANS as PLAN_LIST } from '../../functions/_season.js';
import {
  FOUNDING, foundingOpen, seasonCardNote, seasonCardPrice, ONSITE_LINE, OUTING_INCLUDES, SEASON_INCLUDES,
  SEASON_ONSITE_LINE, NONPROFIT_LINE,
} from '../../functions/_pricing.js';
import '../styles/season.css';

const TRIP = PLAN_LIST.trip;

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
  // A link to one part of this page (/#pricing from the menu). The browser's own jump runs before React has drawn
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
            <p className="s-row s-pc"><Link className="s-b" to={START_PATH}>Start a free round</Link><a className="s-b s-o" href="/outings">Plan an outing</a></p>
          </div>
          <PracticeHole />
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in">
          <h2 className="s-h2">What are you playing?</h2>
          <div className="s-three">
            <a className="s-door" href="/golf-groups"><strong>A round with my group</strong><span>The same guys every week, or a trip. Match play and skins are free for up to four.</span><u>See how groups play</u></a>
            <a className="s-door is-ink" href="/outings"><strong>An outing I’m running</strong><span>Charity, company or club event. I set it up for you, from ${OUTING_PRICE}.</span><u>See your event on the board</u></a>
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

      {/* The plans, until courses and pricing have pages of their own. */}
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
                  <a href={bookLink(p.id)}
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
            <a href={bookLink('trip')} className="lp-btn lp-btn-ghost lp-btn-trip">Get a Trip pass</a>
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
                <a href={bookLink(p.id)}
                  className={`lp-btn ${p.featured ? 'lp-btn-primary' : 'lp-btn-ghost'}`}>Get {p.name}</a>
              </div>
            ))}
          </div>
        </div>
      </section>
      </div>
    </SiteFrame>
  );
}
