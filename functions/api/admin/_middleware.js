// Auth gate for every /api/admin/* Pages Function.
//
// The /admin UI is protected by a Cloudflare Access application, but the
// API it calls lives under /api/admin and was reachable by anyone on the
// internet. This middleware closes that gap in code, so admin data stays
// private even if the Access policy is edited, or the request arrives on
// another hostname (e.g. the *.pages.dev deployment URL).
//
// This replaces the earlier ADMIN_KEY lock (x-admin-key header + browser
// prompt), which let every request through until the secret was set.
//
// How it works
//   Cloudflare Access adds a signed JWT to every request it lets through,
//   in the `Cf-Access-Jwt-Assertion` header (and the CF_Authorization
//   cookie). We verify that JWT against the team's public signing keys and
//   check its audience (the Access application's AUD tag), issuer and
//   expiry. No valid token → 401. It fails closed: if the env vars below are
//   missing, every admin call is refused with a 500 explaining why.
//
// Required environment variables (Pages → Settings → Variables):
//   ACCESS_TEAM_DOMAIN  e.g. "yourteam.cloudflareaccess.com"
//   ACCESS_AUD          the Application Audience (AUD) tag of the Access
//                       application that covers fairwayslive.com/admin
//                       AND fairwayslive.com/api/admin. Comma-separate
//                       several tags to also accept the Pages preview
//                       Access application.
// Both are plain values (not secrets) and are set in wrangler.toml [vars].
//   OWNER_EMAILS        comma-separated list of site owners (FL-43). A
//                       Cloudflare secret, not in wrangler.toml, because
//                       the repo is public (FL-85, functions/_secrets.js;
//                       ADMIN_EMAILS is the fallback name). Owners see
//                       everything. Anyone else Access lets in sees only
//                       the organizations listed for their email in
//                       org_members (see functions/_org_access.js).
//
// An admin_users row with role 'owner' also counts as owner. Nobody can
// claim owner while OWNER_EMAILS is set. With it empty, only a request to
// localhost on a brand new database with no organizers hands owner to the
// first person in (FL-85); the live site and previews answer 403 "Owner not
// set up" instead.
//
// Local development: set ADMIN_AUTH_DISABLED=1 in .dev.vars (never in
// production) to skip the check when running `wrangler pages dev`.

import { routeScope, resolveAccess, checkScope } from '../../_org_access.js';

const JWKS_TTL_MS = 10 * 60 * 1000;
let jwksCache = { domain: null, keys: null, fetchedAt: 0 };

function deny(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function b64urlToBytes(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlToJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

async function getSigningKeys(teamDomain, forceRefresh = false) {
  const fresh = jwksCache.domain === teamDomain
    && jwksCache.keys
    && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS;
  if (fresh && !forceRefresh) return jwksCache.keys;

  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`certs fetch failed: ${res.status}`);
  const body = await res.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { domain: teamDomain, keys, fetchedAt: Date.now() };
  return keys;
}

function readToken(request) {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header;
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export async function verifyAccessJwt(token, { teamDomain, aud }) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [h, p, s] = parts;
  const header = b64urlToJson(h);
  const payload = b64urlToJson(p);
  if (header.alg !== 'RS256') throw new Error('unexpected alg');

  let keys = await getSigningKeys(teamDomain);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Keys rotate; refresh once before giving up.
    keys = await getSigningKeys(teamDomain, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('unknown signing key');

  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) throw new Error('bad signature');

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < nowSec) throw new Error('expired');
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) throw new Error('not yet valid');
  if (payload.iss !== `https://${teamDomain}`) throw new Error('wrong issuer');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const allowed = Array.isArray(aud) ? aud : [aud];
  if (!auds.some((a) => allowed.includes(a))) throw new Error('wrong audience');
  return payload;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (env.ADMIN_AUTH_DISABLED === '1') {
    const host = new URL(request.url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      // Local testing of organizer access: send x-dev-email to act as that
      // person. Without it, the request runs as the owner.
      const devEmail = request.headers.get('x-dev-email');
      if (!devEmail) { context.data.access = { owner: true, orgIds: [], email: null }; return context.next(); }
      const access = await resolveAccess(env.DB, devEmail, { OWNER_EMAILS: env.DEV_OWNER_EMAILS || 'owner@localhost' });
      const blocked = await checkScope(env.DB, access, routeScope(new URL(request.url).pathname, request.method));
      if (blocked) return deny(blocked.status, blocked.message);
      context.data.access = access;
      return context.next();
    }
  }

  const teamDomain = (env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = (env.ACCESS_AUD || '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!teamDomain || aud.length === 0) {
    return deny(500, 'Admin API is locked: ACCESS_TEAM_DOMAIN and ACCESS_AUD are not configured.');
  }

  // Cross-site write protection: a browser always sends Origin on POST /
  // PATCH / DELETE. Refuse writes that come from another site.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== new URL(request.url).origin) {
      return deny(403, 'Cross-origin request refused');
    }
  }

  const token = readToken(request);
  if (!token) return deny(401, 'Sign in required');

  let claims;
  try {
    claims = await verifyAccessJwt(token, { teamDomain, aud });
  } catch {
    return deny(401, 'Sign in required');
  }

  const email = String(claims.email || '').toLowerCase();
  const reqHost = new URL(request.url).hostname;
  const allowBootstrap = reqHost === 'localhost' || reqHost === '127.0.0.1';
  let access;
  try {
    access = await resolveAccess(env.DB, email, env, { allowBootstrap });
  } catch (e) {
    console.error('[admin access]', e?.message || e);
    return deny(500, 'Could not check your access. Please try again.');
  }
  const blocked = await checkScope(env.DB, access, routeScope(new URL(request.url).pathname, request.method));
  if (blocked) return deny(blocked.status, blocked.message);

  context.data.adminEmail = email || null;
  context.data.access = access;
  const res = await context.next();
  // Admin responses carry scorecard tokens; never let a cache keep them.
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}
