import React, { useEffect, useState } from 'react';
import { highlightText } from '../../functions/_highlights.js';

// Birdie and eagle highlights (FL-9).
// variant "tv": one line at a time, rotating every 6 s, with the hole
// sponsor when there is one. variant "strip": the newest 3 as a short list.
// All text is plain text; logos are https only and sent with no referrer.

function SponsorBit({ sponsor, hole }) {
  const [logoOk, setLogoOk] = useState(true);
  if (!sponsor) return null;
  return (
    <span className="hl-sponsor">
      {sponsor.logo_url && logoOk && (
        <img src={sponsor.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={() => setLogoOk(false)} className="hl-sponsor-logo" />
      )}
      <span>Hole {hole}{sponsor.name ? <> sponsored by <strong>{sponsor.name}</strong></> : ' sponsor'}</span>
    </span>
  );
}

export default function HighlightTicker({ highlights, variant = 'tv', completed = false }) {
  const list = Array.isArray(highlights) ? highlights : [];
  const [i, setI] = useState(0);

  useEffect(() => {
    if (variant !== 'tv' || list.length <= 1) return undefined;
    const id = setInterval(() => setI((n) => n + 1), 6000);
    return () => clearInterval(id);
  }, [variant, list.length]);

  if (list.length === 0) return null;

  if (variant === 'strip') {
    return (
      <div className="hl-strip" aria-label={completed ? 'Top moments' : 'Latest highlights'}>
        <span className="hl-strip-label">{completed ? 'Top moments' : 'Latest'}</span>
        <ul>
          {list.slice(0, 3).map((h) => (
            <li key={`${h.team_name}-${h.hole}`} className={`hl-item hl-${h.kind}`}>{highlightText(h)}</li>
          ))}
        </ul>
      </div>
    );
  }

  const h = list[i % list.length];
  const big = h.kind !== 'birdie';
  return (
    <div className={`hl-ticker ${big ? 'hl-big' : ''}`} role="status" aria-live="polite">
      <span className="hl-ticker-label">{completed ? 'TOP MOMENTS' : 'HIGHLIGHTS'}</span>
      <span key={`${h.team_name}-${h.hole}-${i}`} className={`hl-ticker-line hl-${h.kind}`}>
        {highlightText(h)}
        <SponsorBit sponsor={h.sponsor} hole={h.hole} />
      </span>
    </div>
  );
}
