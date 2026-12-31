// FL-71: a page people search for (golf groups, skins, match play, nassau,
// golf trips). Copy from functions/_seo_pages.js; the game rules are the
// same text the scorecard shows (functions/_game_guide.js).
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SEO_PAGES, FREE_ROUND_GAMES, FOURSOME_CTA } from '../../functions/_seo_pages.js';
import { GAME_GUIDE } from '../../functions/_game_guide.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import LegalLinks from '../components/LegalLinks.jsx';

export default function BuddyPage() {
  const { pathname } = useLocation();
  const page = SEO_PAGES[pathname.replace(/\/+$/, '')] || SEO_PAGES['/golf-groups'];
  usePageTitle(page.title);
  // FL-92: the main button opens a plan that has this page's game.
  const primary = {
    trip: { href: bookLink('trip'), label: 'Get a Trip pass' },
    foursome: { href: bookLink('foursome'), label: FOURSOME_CTA },
  }[page.cta] || { href: START_PATH, label: 'Start a free round' };
  const second = {
    trip: 'Start a free round',
    foursome: 'Start a free match play round',
  }[page.cta];
  return (
    <div className="page-shell buddy-page">
      <h1>{page.heading}</h1>
      <p className="buddy-intro">{page.intro}</p>
      {page.plan_note && <p className="buddy-plan">{page.plan_note}</p>}
      <p className="buddy-cta">
        <a className="btn btn-primary" href={primary.href}>{primary.label}</a>
        {second && <a className="btn btn-secondary" href={START_PATH}>{second}</a>}
      </p>
      {page.games.map((key) => {
        const g = GAME_GUIDE[key];
        if (!g) return null;
        return (
          <section key={key} className="card buddy-game">
            <h2>{g.title}</h2>
            {page.cta !== 'trip' && !FREE_ROUND_GAMES.includes(key) && <p className="buddy-paid">Foursome and up</p>}
            <p>{g.summary}</p>
            {g.players && <p className="muted">{g.players}</p>}
            {Array.isArray(g.scoring) && g.scoring.length > 0 && (
              <ul>{g.scoring.map((s) => <li key={s}>{s}</li>)}</ul>
            )}
          </section>
        );
      })}
      <p className="buddy-more">
        Other games: <Link to="/skins">Skins</Link> · <Link to="/match-play">Match play</Link> · <Link to="/nassau">Nassau</Link> · <Link to="/golf-trips">Golf trips</Link> · <Link to="/golf-groups">Golf groups</Link>
      </p>
      <p className="buddy-cta"><a className="btn btn-primary" href={primary.href}>{primary.label}</a></p>
      <LegalLinks />
    </div>
  );
}
