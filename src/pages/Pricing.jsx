// FL-99: /pricing. Two taps to the right plan, or the whole list.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import PlanLines from '../components/PlanLines.jsx';
import { Pick } from '../components/FormBits.jsx';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { GROUP_IDS, pickPlan, planList } from '../lib/planList.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { PAGE_META } from '../../functions/_seo_pages.js';
import { GROUP_PLANS } from '../../functions/_season.js';

const { group_free: free, crew } = GROUP_PLANS;
const WHAT = [['group', 'Our regular game'], ['trip', 'A golf trip'], ['event', 'A one-day event'], ['course', 'A season at a course']];
const MANY = [['few', `2 to ${free.players}`], ['crew', `${free.players + 1} to ${crew.players}`], ['more', `${crew.players + 1} or more`]];

export default function Pricing() {
  usePageTitle(PAGE_META['/pricing'].title);
  const [q, setQ] = useState({ what: 'group', many: 'few', keep: 'round', there: 'no' });
  const put = (k) => (v) => setQ({ ...q, [k]: v });
  const plan = planList().find((p) => p.id === pickPlan(q));
  const go = <Link className="s-b" to={plan.href}>{plan.go}</Link>;
  return (
    <SiteFrame bar={go}>
      <section className="s-sec">
        <div className="s-in s-split is-top">
          <div className="s-form">
            <h1>What are you playing?</h1>
            <Pick legend="Pick one" name="what" value={q.what} onChange={put('what')} options={WHAT} />
            {q.what === 'group' && <Pick legend="How many of you?" name="many" value={q.many} onChange={put('many')} options={MANY} />}
            {q.what === 'group' && q.many === 'few' && <Pick legend="What do you want to keep?" name="keep" value={q.keep} onChange={put('keep')} options={[['round', 'Just this round'], ['year', 'Every round this year']]} />}
            {q.what === 'event' && <Pick legend="Do you want me there?" name="there" value={q.there} onChange={put('there')} options={[['no', 'We run the day'], ['yes', 'Come and help us']]} />}
          </div>
          <div className="s-card s-yours" aria-live="polite">
            <small>Your plan</small>
            <h2>{plan.name}</h2>
            <p><b className="s-price">{plan.price}</b> {plan.per || 'no card'}</p>
            <p>{plan.plus}</p>
            <ul className="s-tick">{plan.items.slice(0, 4).map((i) => <li key={i}>{i}</li>)}</ul>
            {plan.nonprofit && <small>Nonprofits and park districts: {plan.nonprofit}.</small>}
            <p className="s-pc">{go}</p>
          </div>
        </div>
      </section>

      <section className="s-sec s-white" id="plans">
        <div className="s-in"><h2 className="s-h2">Every plan</h2>
          <div className="s-split s-in is-top">
            <div className="s-head"><h3>You and your buddies</h3><PlanLines ids={[...GROUP_IDS, 'trip']} /></div>
            <div className="s-head"><h3>Outings and courses, set up for you</h3><PlanLines ids={['outing', 'outing_onsite', 'season']} /></div>
          </div>
          <p className="s-fine">Not sure yet? Write to <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>, or <Link to="/book?plan=unsure">ask here</Link>.</p>
        </div>
      </section>

      <section className="s-sec s-greenbg">
        <div className="s-in"><h2 className="s-h2">How paying works</h2>
          <div className="s-gets">
            <div><h3>No card on this site</h3><p>You never type one in.</p></div>
            <div><h3>One invoice, by email</h3><p>Per season, per trip or per event.</p></div>
            <div><h3>Groups can play first</h3><p>Foursome, Crew and Trip pass start right after you book. An outing’s invoice is paid before event day.</p></div>
          </div></div>
      </section>
    </SiteFrame>
  );
}
