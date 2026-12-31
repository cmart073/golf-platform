import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import PracticeHole from '../components/PracticeHole.jsx';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { savedFreeRound } from '../lib/freeRound';
import { START_PATH } from '../lib/startLinks.js';
import { GROUP_PLANS as PLAN_LIST } from '../../functions/_season.js';
import { FOUNDING, foundingOpen } from '../../functions/_pricing.js';

// FL-95: the four doubts that stop a group, answered in the open. Points,
// never money (FL-29).
const FAQ = [
  { q: 'Bad signal?', a: 'Scores wait on the phone and send when it comes back.' },
  { q: 'Do my buddies need an app?', a: 'No. They tap a link. Nobody signs up.' },
  { q: 'What\u2019s the catch with Free?', a: 'Up to four players, and the round is deleted 72 hours after the last score.' },
  { q: 'Does it handle money?', a: 'Never. It keeps scores and points.' },
];

const OUTING_PRICE = PLAN_LIST.outing.price;
function seasonDoor(now = new Date()) {
  const usd = (n) => `$${n.toLocaleString('en-US')}`;
  return foundingOpen(now) ? `${usd(FOUNDING.price)} for ${FOUNDING.season} if you book by March 1.` : `${usd(FOUNDING.standard)} a season.`;
}

// FL-95: this phone's own round comes first. A Free round is deleted 72 hours
// after its last score, so an old one is left alone: no button to a dead end.
const FREE_GONE_MS = 72 * 3600 * 1000;
export function roundToReturnTo(saved, nowMs = Date.now()) {
  if (!saved) return null;
  if (saved.held_until || saved.plan) return saved;
  return Number(saved.saved_at) > nowMs - FREE_GONE_MS ? saved : null;
}

function WelcomeBack({ round }) {
  const names = (round.players || []).slice(0, 4);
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
            <a className="s-door is-white" href="/courses"><strong>A season at our course</strong><span>Leagues, member events and scrambles under one price. {seasonDoor()}</span><u>See what’s covered</u></a>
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
          <p><a className="s-b s-o" href="/sample">Play with a sample board</a></p>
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
    </SiteFrame>
  );
}
