// FL-96: fairwayslive.com/outings. The organizer sees their own event on the
// clubhouse TV, then asks for their date. What they typed goes along.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import TvBoard, { SAMPLE_EVENT, TV_COLORS } from '../components/TvBoard.jsx';
import { Field, Pick } from '../components/FormBits.jsx';
import { carryEvent, readBooking } from '../lib/bookDraft.js';
import { planOf } from '../lib/booking.js';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { nonprofitPrice, ONSITE_LINE } from '../../functions/_pricing.js';
import { PAGE_META } from '../../functions/_seo_pages.js';

const PLANS = [
  { id: 'outing', head: 'We\u2019ve got it from here', items: ['I build the event and load your teams', 'Printed QR scorecards, one per team', 'Leaderboard on phones and the clubhouse TV', 'Skins and side games next to the scramble', 'Sponsor logos on the board', 'Results sheet the same day'] },
  { id: 'outing_onsite', head: 'Yes, be there with us', items: ['Everything in Outing', 'I\u2019m at registration and at the turn', 'I set up the TV or big screen', 'Score fixes handled for you all day'], note: ONSITE_LINE },
];

// In the Terms' own rules (sections on cancellations and payment).
const ASKED = [
  ['What if it rains?', 'If the round is cancelled for weather, your plan moves to a new date within 12 months at no charge, once.'],
  ['Can we cancel?', 'Cancel 14 or more days before the event for a full refund. Inside 14 days, I move your plan to a new date within 12 months, once, or refund 50%.'],
  ['When do we pay?', 'Nothing now. You get an invoice once your date is confirmed, and it\u2019s paid before event day.'],
  ['What about dead spots on the course?', 'Scores wait on the phone and send when signal comes back. Keep a paper card as a backup when results matter.'],
  ['What do golfers need?', 'One phone per team with a camera and a browser. No app and no account.'],
];

export default function Outings() {
  usePageTitle(PAGE_META['/outings'].title);
  const [event, setEvent] = useState(() => { const b = readBooking(); return { name: b.organization, color: b.color }; });
  const put = (patch) => { const next = { ...event, ...patch }; next.color ||= TV_COLORS[0][0]; /* the one the board shows */ setEvent(next); carryEvent(next); };
  const outing = planOf('outing');
  const ask = <Link className="s-b" to={bookLink('outing')}>Ask for our date</Link>;
  return (
    <SiteFrame bar={ask}>
      <section className="s-sec">
        <div className="s-in s-split">
          <div className="s-form">
            <div className="s-head"><h1>Your outing, live on every phone and the clubhouse TV</h1>
              <p className="s-sub">You bring the teams. I build the event, make the scorecards and have the board running for the first tee shot. {outing.price}, or ${nonprofitPrice('outing')} for nonprofits.</p></div>
            <Field id="event" label="What’s your outing called?" value={event.name} onChange={(name) => put({ name })} placeholder={SAMPLE_EVENT} maxLength={80} autoComplete="off" />
            <Pick legend="Your color" name="color" value={event.color || 'Gold'} onChange={(color) => put({ color })} options={TV_COLORS.map(([n, hex]) => [n, <React.Fragment key={n}><i className="s-dot" style={{ background: hex }} />{n}</React.Fragment>])} />
            <p className="s-pc">{ask}</p>
          </div>
          <TvBoard name={event.name} color={event.color} />
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in">
          <h2 className="s-h2">I do the setup. You run the day.</h2>
          <div className="s-split s-in is-top">
            <div className="s-head"><h3>What I do</h3><ul className="s-tick"><li>Build the event: course, format, starting holes and games</li><li>Print the QR scorecards, one per team</li><li>Put your sponsors on the board and the TV</li><li>Send the results sheet the same day</li></ul></div>
            <div className="s-head"><h3>What you do</h3><ul className="s-tick"><li>Send me the teams, or give each captain a link to add their own players</li><li>Send me sponsor logos</li><li>Hand out the cards at registration</li><li>Tell people to look at the TV</li></ul></div>
          </div>
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split is-top">
          <div className="s-head"><h2 className="s-h2">How it goes</h2><p className="s-sub">No app for anyone. Each team scans one card and taps in one score per hole.</p>
            <p><Link className="s-b s-o" to="/sample">Open a sample board</Link></p></div>
          <ol className="s-time">
            <li><h3>You ask for your date</h3><p>I write back within one business day.</p></li>
            <li><h3>We set it up</h3><p>I load the teams and get your scorecards ready. The invoice is due before event day.</p></li>
            <li><h3>Event day</h3><p>Scores come in from the carts. Skins work themselves out. The TV shows every lead change.</p></li>
            <li><h3>That evening</h3><p>You get the results sheet and a results page to share with players and sponsors.</p></li>
          </ol>
        </div>
      </section>

      <section className="s-sec">
        <div className="s-in">
          <h2 className="s-h2">Do you want me there?</h2>
          <div className="s-split s-in is-top">
            {PLANS.map((p) => {
              const plan = planOf(p.id);
              return (
                <div key={p.id} className="s-card">
                  <h3>{p.head}</h3>
                  <p><b className="s-price">{plan.price}</b> an event</p>
                  <small>{plan.name}. Nonprofits and park districts: ${nonprofitPrice(plan.nonprofit)}.</small>
                  <ul className="s-tick">{p.items.map((i) => <li key={i}>{i}</li>)}</ul>
                  {p.note && <small>{p.note}</small>}
                  <Link className="s-b" to={bookLink(p.id)}>Ask for our date</Link>
                </div>
              );
            })}
          </div>
          <p className="s-fine">One event at one course, even if it runs two days.</p>
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in"><h2 className="s-h2">One sponsor can cover it</h2>
          <p className="s-sub">One leaderboard sponsor can cover the price. Their logo is in front of the whole field all day, on the phones and on the TV.</p></div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in">
          <h2 className="s-h2">What the committee will ask</h2>
          <div className="s-qa">{ASKED.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
          <p className="s-fine">The full rules are in the <a href="/terms">Terms</a>.</p>
          <p>I’m Chris, a golfer and software engineer. I built this for my own group. Write to me at <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
        </div>
      </section>
    </SiteFrame>
  );
}
