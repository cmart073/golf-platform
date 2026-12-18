// FL-34: "Live scoring by Fairways Live" link that tells the home page which
// outing sent the visitor (org slug + where the link was). No tracking ids.
import React from 'react';
import { referralHref } from '../lib/referral';
import LegalLinks from './LegalLinks.jsx';

export default function PoweredBy({ orgSlug, via, className = 'powered-by' }) {
  return (
    <div className={className}>
      <a href={referralHref(orgSlug, via)}>Live scoring by Fairways Live</a>
      <LegalLinks />
    </div>
  );
}
