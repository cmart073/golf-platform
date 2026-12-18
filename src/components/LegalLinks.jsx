import React from 'react';

// FL-28: small Terms and Privacy links on scorer, leaderboard, TV and results
// pages. Plain links (not router links) so they also work in the embed and TV.
export default function LegalLinks({ className = 'legal-links' }) {
  return (
    <div className={className}>
      <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a>
    </div>
  );
}
