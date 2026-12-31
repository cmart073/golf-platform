// FL-99: /courses, for the pro shop or the general manager.
import React from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import { bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { EXTRA_ONSITE_DAY, FOUNDING, foundingOpen, nonprofitPrice } from '../../functions/_pricing.js';
import { PAGE_META } from '../../functions/_seo_pages.js';

const usd = (n) => `$${n.toLocaleString('en-US')}`;
const SEASON = [
  ['April to September: Monday league', 'Its own table, points your way.'],
  ['June: member-guest, two days', 'One board with a total for both days.'],
  ['July: charity scramble', 'Shotgun start, skins and hole sponsors. Your on-site day.'],
  ['September: club championship', 'Gross and net, on the clubhouse TV.'],
];
const GETS = [
  ['Your colors on every board', 'Logo and colors on phones, the TV and results pages.'],
  ['A board on your own website', 'Paste in one piece of code and the live leaderboard shows there.'],
  ['League tables that run themselves', 'A finished round adds its points. Keep outings out of the league, or let them count.'],
  ['Sponsors in view', 'Logos on the board, by hole if you like, and a report of how often it was opened.'],
  ['One day with me on site', `Pick your biggest event. Extra days are $${EXTRA_ONSITE_DAY} each.`],
  ['Your results stay', 'After October 31 everything is still there to read.'],
];

export default function Courses() {
  usePageTitle(PAGE_META['/courses'].title);
  const open = foundingOpen();
  const go = <Link className="s-b" to={bookLink('season')}>Ask about our course</Link>;
  return (
    <SiteFrame bar={go}>
      <section className="s-sec s-greenbg">
        <div className="s-in s-split">
          <div className="s-head"><h1>Every event at your course, one price for the season</h1>
            <p className="s-sub">Leagues, member events and club scrambles, live on phones and your clubhouse TV, in your colors.</p>
            <p className="s-pc"><Link className="s-b s-light" to={bookLink('season')}>Ask about our course</Link></p></div>
          <div className="s-card">
            <h2>Course Season</h2>
            <p><b className="s-price">{usd(open ? FOUNDING.price : FOUNDING.standard)}</b> {open ? `for ${FOUNDING.season}` : 'a season'}</p>
            {open && <p>If you book by March 1, {FOUNDING.season}. After that it’s {usd(FOUNDING.standard)}, and it renews at {usd(FOUNDING.standard)}.</p>}
            <small>April 1 to October 31. Nonprofits and park districts pay {usd(nonprofitPrice('course_season'))}{open ? ` at the standard rate. It doesn\u2019t add to the ${usd(FOUNDING.price)}.` : '.'}</small>
          </div>
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split is-top">
          <div className="s-head"><h2 className="s-h2">What a season could look like</h2><p className="s-sub">Run as many club events as you like at one course.</p><small>A sample calendar, not a real course.</small></div>
          <ol className="s-time">{SEASON.map(([a, b]) => <li key={a}><h3>{a}</h3><p>{b}</p></li>)}</ol>
        </div>
      </section>

      <section className="s-sec">
        <div className="s-in"><h2 className="s-h2">What you get</h2>
          <div className="s-gets">{GETS.map(([a, b]) => <div key={a}><h3>{a}</h3><p>{b}</p></div>)}</div></div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split">
          <div className="s-head"><h2 className="s-h2">See it before you ask</h2><p className="s-sub">Open the sample board on your phone, then put it on the TV in the grill.</p></div>
          <p className="s-row"><Link className="s-b" to="/sample">Open the sample board</Link><Link className="s-b s-o" to="/outings">Just one event?</Link></p>
        </div>
      </section>
    </SiteFrame>
  );
}
