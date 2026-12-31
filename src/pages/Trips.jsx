// FL-97: /golf-trips. A trip board you can tap through, and how to set one up
// before you leave.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import { Pick } from '../components/FormBits.jsx';
import { planList } from '../lib/planList.js';
import { toParText } from '../lib/practice.js';
import { TRIP, tripBoard } from '../lib/samples.js';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { PAGE_META } from '../../functions/_seo_pages.js';
import { GROUP_PLANS } from '../../functions/_season.js';

const DAYS = [...TRIP.days, 'Total'];

export default function Trips() {
  usePageTitle(PAGE_META['/golf-trips'].title);
  const [day, setDay] = useState(DAYS[0]);
  const { trip } = GROUP_PLANS;
  const go = <Link className="s-b" to={bookLink('trip')}>Set up our trip</Link>;
  return (
    <SiteFrame bar={go}>
      <section className="s-sec">
        <div className="s-in s-split">
          <div className="s-head"><h1>One leaderboard for the whole trip</h1>
            <p className="s-sub">Up to {trip.players} players and {trip.trip_days} days. ${trip.price} for the trip, not per person.</p>
            <p className="s-pc">{go}</p></div>
          <div className="s-card">
            <p className="s-hd"><b>{TRIP.name}</b><small>Sample trip</small></p>
            <Pick legend="Show" name="day" value={day} onChange={setDay} options={DAYS.map((d) => [d, d])} />
            <ol className="s-lb" aria-live="polite">
              {tripBoard(day).map((r) => <li key={r.name}><span className="s-num">{r.pos}</span><b>{r.name}</b><small>{day === 'Total' ? '2 days' : 'F'}</small><span className={`s-num s-topar${r.toPar > 0 ? ' is-over' : ''}`}>{toParText(r.toPar)}</span></li>)}
            </ol>
          </div>
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in">
          <h2 className="s-h2">Set it up before you leave</h2>
          <ol className="s-time">
            <li><h3>Now</h3><p>Name the trip and add who’s going. You can play right after you book.</p></li>
            <li><h3>First tee, day one</h3><p>Your week starts with your first score, not the day you signed up.</p></li>
            <li><h3>Day two, three and four</h3><p>Finish the round and start the next day from the same scorecard. New course? Type it in.</p></li>
            <li><h3>Back home</h3><p>The trip stays open {trip.keep_days} days after your last day. Then it’s read-only.</p></li>
          </ol>
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split is-top">
          <div className="s-head"><h2 className="s-h2">What’s in the ${trip.price}</h2>
            <ul className="s-tick">{planList().find((p) => p.id === 'trip').items.map((i) => <li key={i}>{i}</li>)}<li>Skins next to any format</li></ul></div>
          <div className="s-head"><h3>How you pay</h3><p>Nothing now. I send one invoice for the trip.</p>
            <h3>Just a foursome for a day?</h3><p>Start free. It takes two names.</p>
            <p><Link className="s-b s-o" to={START_PATH}>Start a free round</Link></p></div>
        </div>
      </section>
    </SiteFrame>
  );
}
