import React from 'react';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';

// FL-53: one small help line where players and organizers are during an
// event (scorecard, match scorer, season page, admin home). Not on TV,
// embed or the public leaderboard header.
export default function HelpLine() {
  return (
    <p className="help-line">
      Need help? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>
    </p>
  );
}
