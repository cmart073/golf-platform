// Which signed-in area this copy of the app is (FL-91). The site is built
// twice from the same screens: vite.config.js makes the public site with the
// customer area, vite.owner.config.js makes the owner area. __OWNER_AREA__ is
// filled in at build time, so everything behind OWNER_AREA is left out of the
// files a customer gets.
import { MANAGE_PATH, OWNER_PATH, OWNER_HOST, SITE_ORIGIN } from '../functions/_areas.js';

/* global __OWNER_AREA__ */
export const OWNER_AREA = typeof __OWNER_AREA__ !== 'undefined' && __OWNER_AREA__;

// Address of this area's home; its API is under AREA + '/api'.
export const AREA = OWNER_AREA ? OWNER_PATH : MANAGE_PATH;
export const AREA_NAME = OWNER_AREA ? 'Owner' : 'Manage';

// Where players' and spectators' pages live. Scorecard links, QR codes and
// leaderboard links must open for people without a sign-in, so on the owner's
// own host they point to the public site.
export function publicOrigin() {
  if (typeof window === 'undefined') return '';
  return OWNER_AREA && window.location.hostname === OWNER_HOST ? SITE_ORIGIN : window.location.origin;
}
