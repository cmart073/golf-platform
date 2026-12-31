// "Share results" card for a finished event (FL-5). Gives the organizer the
// public results link to send however they like. Fairways Live sends nothing.
import { publicOrigin } from '../area.js';
import React, { useState } from 'react';
import { resultsPath, shareText } from '../lib/recap';

export default function ShareResults({ orgSlug, eventSlug, eventName }) {
  const [copied, setCopied] = useState(false);
  if (!orgSlug || !eventSlug) return null;
  const url = `${publicOrigin()}${resultsPath(orgSlug, eventSlug)}`;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link', url);
    }
  };
  const share = () => {
    navigator.share({ title: shareText(eventName), text: shareText(eventName), url }).catch(() => {});
  };

  return (
    <div className="card god-card share-results" style={{ marginBottom: '1.5rem' }}>
      <h2>🏆 Share results</h2>
      <p style={{ margin: '0 0 0.75rem', color: 'var(--slate-600)', fontSize: '0.9rem' }}>
        Send this link any way you like. Anyone with it can see the results.
      </p>
      <input className="share-results-url" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Results link" />
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
        <button type="button" className="btn btn-primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        <a className="btn btn-secondary" href={url} target="_blank" rel="noopener noreferrer">Open</a>
        {canShare && <button type="button" className="btn btn-secondary" onClick={share}>Share</button>}
      </div>
    </div>
  );
}
