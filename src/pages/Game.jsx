// FL-98: /skins, /match-play and /nassau. One layout: six holes to step
// through, the rules in three lines, and the button for a plan that has it.
import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import { STEPS } from '../lib/samples.js';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { FOURSOME_CTA, FREE_ROUND_GAMES, PAGE_META } from '../../functions/_seo_pages.js';

export default function Game() {
  const path = useLocation().pathname.replace(/\/+$/, '');
  return <GamePage key={path} path={STEPS[path] ? path : '/skins'} />;
}

function GamePage({ path }) {
  usePageTitle(PAGE_META[path].title);
  const g = STEPS[path];
  const [at, setAt] = useState(0);
  const free = FREE_ROUND_GAMES.includes(g.game);
  const last = at === g.holes.length - 1;
  const go = free ? <Link className="s-b" to={START_PATH}>Start a free round</Link> : <Link className="s-b" to={bookLink('foursome')}>{FOURSOME_CTA}</Link>;
  return (
    <SiteFrame bar={go}>
      <section className="s-sec">
        <div className="s-in">
          <nav className="s-tabs" aria-label="Games">
            {Object.entries(STEPS).map(([to, x]) => <Link key={to} className="s-chip" to={to} aria-current={to === path ? 'page' : undefined}>{x.tab}</Link>)}
          </nav>
          <div className="s-split">
            <div className="s-head"><h1>{g.h1}</h1><p className="s-sub">{g.sub}</p></div>
            <div className="s-card s-step">
              <p className="s-hd"><b>{g.who}</b><small>Sample</small></p>
              <ol className="s-holes">
                {g.holes.map(([who, state], i) => (
                  <li key={i} className={i === at ? 'is-now' : i > at ? 'is-next' : undefined} aria-current={i === at ? 'step' : undefined}>
                    <small><span className="s-vh">Hole </span>{i + g.first}</small>{i <= at && <><b>{who}</b><span>{state}</span></>}
                  </li>
                ))}
              </ol>
              <p className="s-msg" role="status">{g.say[at]}</p>
              <button type="button" className="s-b s-o" onClick={() => setAt(last ? 0 : at + 1)}>{last ? 'Start over' : 'Play the next hole'}</button>
            </div>
          </div>
        </div>
      </section>

      <section className="s-sec s-white">
        <div className="s-in s-split is-top">
          <div className="s-head"><h2 className="s-h2">The rules, short</h2><ul className="s-tick">{g.rules.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div className="s-head"><h2 className="s-h2">Play it this week</h2>
            <p className="s-sub">{free ? 'Free for up to 4 players. No app, no account.' : 'Nassau comes with the paid group plans. Book now, and you can pick it once I\u2019ve set your group up.'}</p>
            <p>{go}</p>
            {!free && <p>Free rounds have match play, stroke play and skins. <Link to={START_PATH}>Start a free round</Link></p>}
          </div>
        </div>
      </section>
    </SiteFrame>
  );
}
