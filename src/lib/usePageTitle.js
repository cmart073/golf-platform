// Browser tab title per page (FL-45).
//
// usePageTitle('Log in') sets the tab to "Log in · Fairways Live" and puts
// the default title back when the page goes away, so a results page's
// title doesn't stick to the next page. An empty title shows the default.
//
// Scorer, match and roster pages pass a fixed word ("Scorecard",
// "Team roster"), never team or player names: those tabs are seen on
// shared phones and in tab history.
import { useEffect } from 'react';

export const DEFAULT_TITLE = 'Fairways Live | Live golf scoring for outings, courses and golf groups';
export const SUFFIX = ' · Fairways Live';

export function pageTitle(title) {
  const t = String(title || '').trim();
  return t ? `${t}${SUFFIX}` : DEFAULT_TITLE;
}

// Pure helper so tests can drive it with a fake document.
export function applyTitle(doc, title) {
  if (!doc) return () => {};
  doc.title = pageTitle(title);
  return () => { doc.title = DEFAULT_TITLE; };
}

export function usePageTitle(title) {
  useEffect(() => applyTitle(typeof document === 'undefined' ? null : document, title), [title]);
}
