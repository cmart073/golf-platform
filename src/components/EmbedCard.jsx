// "Put this leaderboard on your website" card (FL-20). Gives the organizer
// a copy-paste iframe snippet and a link to preview the embed. (The event
// page may not frame anything, so the preview opens in a new tab.)
import { publicOrigin } from '../area.js';
import React, { useState } from 'react';
import { embedPath, embedSnippet } from '../lib/embed';

export default function EmbedCard({ orgSlug, eventSlug }) {
  const [copied, setCopied] = useState(false);
  const path = embedPath(orgSlug, eventSlug);
  if (!path) return null;
  const snippet = embedSnippet(publicOrigin(), orgSlug, eventSlug);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this code', snippet);
    }
  };

  return (
    <div className="card god-card embed-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🖥️ Put this leaderboard on your website</h2>
      <p style={{ margin: '0 0 0.75rem', color: 'var(--slate-600)', fontSize: '0.9rem' }}>
        Paste this code into your charity, club or league site. It follows this event's leaderboard setting: if you hide the leaderboard, the embed shows nothing.
      </p>
      <textarea className="share-results-url" readOnly rows={3} value={snippet} onFocus={(e) => e.target.select()} aria-label="Embed code" />
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
        <button type="button" className="btn btn-primary" onClick={copy}>{copied ? 'Copied' : 'Copy code'}</button>
        <a className="btn btn-secondary" href={publicOrigin() + path} target="_blank" rel="noopener noreferrer">Preview</a>
      </div>
    </div>
  );
}
