import React, { useState } from 'react';

// "Sponsored by X" card under the hole header on the scoring screen (FL-1).
// Name is plain text; the link only opens https addresses.
export default function HoleSponsor({ sponsor }) {
  const [logoOk, setLogoOk] = useState(true);
  if (!sponsor || (!sponsor.logo_url && !sponsor.name)) return null;
  const href = typeof sponsor.link_url === 'string' && sponsor.link_url.startsWith('https://') ? sponsor.link_url : null;
  const body = (
    <>
      {sponsor.logo_url && logoOk && (
        <img src={sponsor.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer"
          onError={() => setLogoOk(false)} className="hole-sponsor-logo" />
      )}
      <span className="hole-sponsor-text">
        Sponsored by{sponsor.name ? <> <strong>{sponsor.name}</strong></> : ' our hole sponsor'}
      </span>
    </>
  );
  return href ? (
    <a className="hole-sponsor" href={href} target="_blank" rel="noopener noreferrer">{body}</a>
  ) : (
    <div className="hole-sponsor">{body}</div>
  );
}
