// The two signed-in areas and where they live (FL-91). Every address the
// site, the browser code, the emails and the outage monitor use comes from
// this file.
//
//   Customers: https://fairwayslive.com/manage         API under /manage/api
//   Owner:     https://owner.fairwayslive.com/owner    API under /owner/api
//
// Each area has one path, so one Cloudflare Access application covers its
// pages and its API together. Each answers only on its own host.
//
// To rename a path: change it here, rename its folder under functions/, and
// change public/_routes.json, public/_headers and the Access application
// (tests/areas.test.mjs fails until the repo agrees with itself).
// To put the owner area on the main address instead: set OWNER_HOST to
// SITE_HOST. Nothing else in the code changes. See docs/operations.md.

export const SITE_HOST = 'fairwayslive.com';
export const OWNER_HOST = 'owner.fairwayslive.com';
export const MANAGE_PATH = '/manage';
export const OWNER_PATH = '/owner';

export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const MANAGE_URL = SITE_ORIGIN + MANAGE_PATH;
export const OWNER_URL = `https://${OWNER_HOST}${OWNER_PATH}`;

// Hosts that send real email and alerts: the live site, not a preview, not
// *.pages.dev and not this computer.
const LIVE = new Set([SITE_HOST, `www.${SITE_HOST}`, OWNER_HOST]);
export const isLiveHost = (hostname) => LIVE.has(hostname);

export const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1';

// The owner's own host. False everywhere when the owner area shares the
// main address.
export const isOwnerHost = (hostname) => OWNER_HOST !== SITE_HOST && hostname === OWNER_HOST;

const under = (path, base) => path === base || path.startsWith(`${base}/`);

// 'manage', 'owner' or null for a path.
export function areaOf(path) {
  if (under(path, MANAGE_PATH)) return 'manage';
  if (under(path, OWNER_PATH)) return 'owner';
  return null;
}

// Does this area answer on this host? This computer serves both.
export function areaHostOk(area, hostname) {
  return isLocalHost(hostname) || hostname === (area === 'owner' ? OWNER_HOST : SITE_HOST);
}

export function isApiPath(path) {
  return path.startsWith('/api/') || under(path, `${MANAGE_PATH}/api`) || under(path, `${OWNER_PATH}/api`);
}
