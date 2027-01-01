import Groups from './pages/Groups.jsx';
import Trips from './pages/Trips.jsx';
import Game from './pages/Game.jsx';
import React from 'react';
import { BrowserRouter, Routes, Route, Link, Navigate, useLocation } from 'react-router-dom';
import ManageHome from './pages/ManageHome';
import { areaRoutes } from './AreaRoutes.jsx';
import ScoreEntry from './pages/ScoreEntry';
import MatchScorer from './pages/MatchScorer';
import Leaderboard from './pages/Leaderboard';
import TVMode from './pages/TVMode';
import Landing from './pages/Landing';
import Start from './pages/Start.jsx';
import Outings from './pages/Outings.jsx';
import Book from './pages/Book.jsx';
import SeasonStandings from './pages/SeasonStandings';
import Login from './pages/Login';
import GroupHome from './pages/GroupHome';
import GroupStart, { GroupFirst } from './pages/GroupStart';
import ResultsRecap from './pages/ResultsRecap';
import RosterFill from './pages/RosterFill';
import EmbedLeaderboard from './pages/EmbedLeaderboard';
import { Privacy, Terms } from './pages/Legal';
import NotFound from './pages/NotFound.jsx';
import Courses from './pages/Courses.jsx';
import Pricing from './pages/Pricing.jsx';
import Sample from './pages/Sample.jsx';
import { captureReferral } from './lib/referral.js';
import { PLAN_IDS } from './lib/booking.js';
import { BOOK_PATH, START_PATH, bookFromOldLink, movedSection, startFromOldLink } from './lib/startLinks.js';

// FL-34: catch ?ref=&via= from our own "Live scoring by" links before any
// page rewrites the address. Runs once, on whichever page the link opens.
if (typeof window !== 'undefined') captureReferral();

// Viewer pages (leaderboard, season) link the logo home. Scoring pages
// keep it plain so a player can't leave a round by a stray tap.
function PublicBar({ home = false }) {
  const logo = <img src="/brand/fairways-live-logo-dark.svg" alt="Fairways Live" width="186" height="42" style={{ height: '42px', width: 'auto' }} />;
  return (
    <div className="top-bar no-print">
      {home ? <Link to="/" style={{ display: 'flex', alignItems: 'center' }}>{logo}</Link> : logo}
    </div>
  );
}

// The home page. Old links to a form that used to be on it go on to the start
// page (/?plan=free#book, FL-94) or the booking page (/?plan=crew#book,
// FL-96), and its old sections are pages of their own (/#pricing, FL-99). The
// part after # never reaches the server, so it is done here. replace: Back leaves the site, it doesn't bounce.
function Home() {
  const { search, hash } = useLocation();
  const to = startFromOldLink(search) || bookFromOldLink(search, hash, PLAN_IDS) || movedSection(hash, search);
  return to ? <Navigate to={to} replace /> : <Landing />;
}

// missing: the server said there is nothing here (functions/_not_found.js).
export default function App({ missing = false }) {
  if (missing) return <BrowserRouter><NotFound /></BrowserRouter>;
  return (
    <BrowserRouter>
      <Routes>
        {/* Marketing landing page — no shared chrome */}
        <Route path="/" element={<Home />} />
        <Route path={START_PATH} element={<Start />} />
        <Route path="/outings" element={<Outings />} />
        <Route path="/courses" element={<Courses />} />
        <Route path="/pricing" element={<Pricing />} />
        <Route path="/sample" element={<Sample />} />
        <Route path={BOOK_PATH} element={<Book />} />

        {/* TV mode — no chrome at all */}
        <Route path="/o/:orgSlug/e/:eventSlug/tv" element={<TVMode />} />

        {/* Leaderboard embed for organizers' own sites (FL-20) — no chrome */}
        <Route path="/embed/o/:orgSlug/e/:eventSlug" element={<EmbedLeaderboard />} />

        {/* The customer area (FL-91). The owner area is an app of its own: src/owner */}
        {areaRoutes(<ManageHome />)}

        {/* The way in: groups by code or saved round; organizers go on to the customer area */}
        <Route path="/login" element={<><PublicBar home /><Login /></>} />

        {/* Public routes — clean public nav */}
        <Route path="/score/:accessToken" element={<><PublicBar /><ScoreEntry /></>} />
        <Route path="/match/:scorerToken" element={<><PublicBar /><MatchScorer /></>} />
        <Route path="/group/new" element={<><PublicBar /><GroupFirst /></>} />
        <Route path="/group/:token" element={<><PublicBar /><GroupHome /></>} />
        <Route path="/group/:token/start" element={<><PublicBar /><GroupStart /></>} />
        <Route path="/roster/:token" element={<><PublicBar /><RosterFill /></>} />
        <Route path="/o/:orgSlug/season" element={<><PublicBar home /><SeasonStandings /></>} />
        <Route path="/o/:orgSlug/e/:eventSlug/results" element={<><PublicBar home /><ResultsRecap /></>} />
        <Route path="/o/:orgSlug/e/:eventSlug" element={<><PublicBar home /><Leaderboard /></>} />
        <Route path="/o/:orgSlug/e/:eventSlug/leaderboard" element={<><PublicBar home /><Leaderboard /></>} />

        {/* Legal */}
        {/* FL-71: pages for buddy searches */}
        <Route path="/golf-groups" element={<Groups />} />
        <Route path="/golf-trips" element={<Trips />} />
        {['/skins', '/match-play', '/nassau'].map((p) => (
          <Route key={p} path={p} element={<Game />} />
        ))}
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />

        {/* Unknown URLs get a real 404 page instead of the landing page */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
