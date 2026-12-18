import React from 'react';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { Link } from 'react-router-dom';

// Plain-language starting drafts. Review (ideally with a lawyer) before
// relying on them; update LAST_UPDATED whenever the text changes.
const LAST_UPDATED = 'December 18, 2026';

function LegalShell({ title, children }) {
  return (
    <div className="legal-page">
      <p><Link to="/">← Fairways Live</Link></p>
      <h1>{title}</h1>
      <div className="legal-updated">Last updated {LAST_UPDATED}</div>
      {children}
    </div>
  );
}

export function Privacy() {
  return (
    <LegalShell title="Privacy policy">
      <p>Fairways Live provides live scoring and leaderboards for golf events. This page explains what we collect when you use it and what we do with it.</p>
      <h2>What we collect</h2>
      <p><strong>Event organizers</strong> give us the event details, team names, player names, starting holes and handicaps they enter or import. <strong>Golfers</strong> enter hole scores on a scorecard link; golfers do not create accounts. If you request a booking, we keep the name, email, phone, organization and event details you send us, and we email ourselves a copy so we can reply; those emails stay in our own mailbox. Error alerts we send to our phone never include personal information.</p>
      <p>Our hosting provider, Cloudflare, processes standard request data such as IP addresses to deliver and protect the service. To stop spam on our forms, we keep a one-way fingerprint of your IP address for a short time; we never store the address itself. If you allow it, the organizer setup screen uses your device location once to suggest nearby courses; it is not stored.</p>
      <h2>What is public</h2>
      <p>Leaderboards are public web pages. Anyone with the event link can see team names, player names shown on the board, and scores. Organizers can hide a leaderboard at any time, or show first name and last initial instead of full names. Free rounds always show first name and last initial.</p>
      <p>Organizers confirm they have each player's OK, and a parent's for players under 18, before adding them. A player or parent can ask us to shorten or remove a name by emailing <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>, and we will.</p>
      <h2>How we use it</h2>
      <p>We use event data only to run the event, show results and support the organizer. We do not sell personal information and we do not use it for advertising.</p>
      <h2>How long we keep it</h2>
      <p>Event data is kept so organizers can view and export results. An organizer can ask us to delete an event and its players at any time, and we will do so within 30 days.</p>
      <p>Free rounds are deleted 72 hours after the last score, and an empty Free group with them. A Free round with no scores is deleted 72 hours after it was started. Paid plans keep their rounds.</p>
      <h2>Contact</h2>
      <p>For questions or deletion requests, email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
    </LegalShell>
  );
}

export function Terms() {
  return (
    <LegalShell title="Terms of service">
      <p>These terms apply to organizers who run events on Fairways Live and to golfers who use a scorecard or view a leaderboard. By creating an event, starting a round or using a scorecard, you agree to these terms.</p>
      <h2>The service</h2>
      <p>Fairways Live provides scoring, leaderboards and side-game tracking. Organizers are responsible for their event, its rules, prizes and any money that changes hands. Fairways Live does not hold, collect or pay out wagers or prize money.</p>
      <h2>Organizer responsibilities</h2>
      <p>Only upload information you have the right to share, keep scorecard links with the right teams, and check final results before awarding prizes. Admin access is for you and the people you authorize.</p>
      <p>When you add players, you confirm that each player has agreed to appear by name on a public leaderboard, and that a parent or guardian has agreed for any player under 18. If you don't have that OK, show first name and last initial or hide the board.</p>
      <h2>Availability</h2>
      <p>We work hard to keep scoring available during events, including saving scores on the phone when signal drops. The service is provided as is, and we are not liable for prizes, wagers or decisions made from the results shown.</p>
      <h2>Payment</h2>
      <p>Pricing, what is included and refund terms are set out in your order or invoice.</p>
      <h2>Changes</h2>
      <p>We may update these terms; the date above shows the latest version.</p>
      <h2>Contact</h2>
      <p>Questions? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
    </LegalShell>
  );
}

export function NotFound() {
  return (
    <div className="not-found">
      <img src="/brand/fairways-live-logo.svg" alt="Fairways Live" width="212" height="48" style={{ height: '48px', width: 'auto' }} />
      <h1 style={{ marginTop: '1.5rem' }}>We can't find that page</h1>
      <p style={{ color: 'var(--slate-600)' }}>If you were sent a scorecard or leaderboard link, check it with your event organizer.</p>
      <p><Link to="/">Go to the Fairways Live home page</Link></p>
    </div>
  );
}
