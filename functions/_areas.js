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

// One address, one spelling. Cloudflare runs a Function whatever the capitals
// in the address, and other programs read %61 as "a" or // as /. A lock that
// decides by the address must not guess, so every address that anyone could
// read as an area's, and isn't written exactly as the area writes it, is
// "not found".
//
// looseArea: the area some program might read this path as. It runs on every
// request, before any sign-in, so it reads the path once from the front and
// stops at the first part that says something. No pattern with a look-ahead
// or an open end here: on a long run of dots those start over at each one
// (tests/address-speed.test.mjs).
const ENDING = /[.\s\0]/; // one character that programs drop at the end of a part
export function looseArea(path) {
  let p = String(path || '');
  for (let i = 0; i < 3 && p.includes('%'); i++) {
    p = p.replace(/%[0-9a-f]{2}/gi, (c) => String.fromCharCode(parseInt(c.slice(1), 16)));
  }
  for (const part of p.replace(/\\/g, '/').split('/')) {
    const semi = part.indexOf(';');
    let end = semi < 0 ? part.length : semi;
    while (end > 0 && ENDING.test(part[end - 1])) end -= 1;
    if (end) return areaOf(`/${part.slice(0, end).toLowerCase()}`);
  }
  return null;
}

const PLAIN = /^(\/[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*)+\/?$/;

// What a path asks of an area: 'api', 'page', or null for a spelling the area
// doesn't use.
export function areaKind(area, path) {
  if (areaOf(path) !== area || !PLAIN.test(path)) return null;
  const second = path.split('/')[2] || '';
  if (second === 'api') return 'api';
  return second.toLowerCase() === 'api' ? null : 'page';
}

// Does this area answer on this host? This computer serves both.
export function areaHostOk(area, hostname) {
  return isLocalHost(hostname) || hostname === (area === 'owner' ? OWNER_HOST : SITE_HOST);
}

// For the headers and wording of an answer only, never for who may see it.
export function isApiPath(path) {
  const p = path.toLowerCase();
  return p.startsWith('/api/') || under(p, `${MANAGE_PATH}/api`) || under(p, `${OWNER_PATH}/api`);
}
