import { useEffect } from 'react';

// FL-30: backup for the X-Robots-Tag header in public/_headers. Adds
// <meta name="robots" content="noindex, nofollow"> while the page is open.
export function useNoindex(on = true) {
  useEffect(() => {
    if (!on || typeof document === 'undefined') return undefined;
    const m = document.createElement('meta');
    m.name = 'robots';
    m.content = 'noindex, nofollow';
    m.setAttribute('data-fl-noindex', '1');
    document.head.appendChild(m);
    return () => { m.remove(); };
  }, [on]);
}

// Free group org slugs all start "g-" (groupSlug in functions/_free_start.js).
export function isFreeGroupSlug(slug) {
  return /^g-/.test(String(slug || ''));
}
