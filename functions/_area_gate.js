// The lock on both signed-in areas (FL-91). functions/manage/_middleware.js
// and functions/owner/_middleware.js run it in front of every page and
// every API call under them.
//
// Cloudflare Access asks people to sign in before a request gets here. This
// checks again in code, so an area stays shut if its Access application is
// changed or removed, or if a request comes in on another address of the
// site (*.pages.dev, an old domain):
//
//   1. The host. Each area answers only on its own (functions/_areas.js).
//   2. The sign-in. The Access token must be made for THIS area's Access
//      application. A customer's token names the customers' application, so
//      the owner area refuses it, and the other way round.
//   3. The person. The owner area lets in owners only. The customer area
//      gives nobody owner rights, the owner included: it shows a person the
//      organizations their email is listed for in org_members.
//
// It fails closed: with a setting missing, the area refuses everything.
//
// Settings, plain values in wrangler.toml [vars]:
//   ACCESS_TEAM_DOMAIN  "yourteam.cloudflareaccess.com"
//   ACCESS_AUD_MANAGE   audience (AUD) tag of the customers' application
//   ACCESS_AUD_OWNER    audience (AUD) tag of the owner's application
// OWNER_EMAILS is an optional secret (functions/_secrets.js).
//
// Local development: ADMIN_AUTH_DISABLED=1 in .dev.vars (never in
// production) skips the sign-in on localhost. The owner area then opens as
// the owner. The customer area needs to know who you are: send the header
// x-dev-email, or put DEV_ORGANIZER_EMAIL in .dev.vars.

import { areaHostOk, isApiPath, isLocalHost } from './_areas.js';
import { readToken, verifyAccessJwt } from './_access_jwt.js';
import { apiNotFound, pageNotFound } from './_not_found.js';
import { routeScope, resolveOwner, resolveMember, checkScope } from './_org_access.js';

function deny(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const tags = (v) => String(v || '').split(',').map((a) => a.trim()).filter(Boolean);

// The team and the audience tags this area accepts. Null when a setting is
// missing, or when both areas name the same tag: that would let a customer's
// sign-in open the owner area.
export function areaSettings(area, env) {
  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const manage = tags(env.ACCESS_AUD_MANAGE);
  const owner = tags(env.ACCESS_AUD_OWNER);
  const aud = area === 'owner' ? owner : manage;
  if (!teamDomain || !aud.length || owner.some((t) => manage.includes(t))) return null;
  return { teamDomain, aud };
}

export function areaGate(area) {
  return async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    const api = isApiPath(url.pathname);
    // A page never says why: it looks like any address that doesn't exist.
    const refuse = (status, message) => (api ? deny(status, message) : pageNotFound(context));

    if (!areaHostOk(area, url.hostname)) return api ? apiNotFound() : pageNotFound(context);

    let email;
    const local = isLocalHost(url.hostname);
    const signInOff = env.ADMIN_AUTH_DISABLED === '1' && local;
    if (signInOff) {
      email = request.headers.get('x-dev-email') || (area === 'manage' ? env.DEV_ORGANIZER_EMAIL : null);
      if (!email && area === 'manage') return refuse(401, 'Local: send x-dev-email to say which organizer you are');
    } else {
      const settings = areaSettings(area, env);
      if (!settings) {
        console.error(`[${area}] locked: ACCESS_TEAM_DOMAIN or this area's own Access tag is missing or shared`);
        return refuse(500, 'Sign-in is not set up. Please try again later.');
      }
      // Cross-site write protection: a browser always sends Origin on POST /
      // PATCH / DELETE. Refuse writes that come from another site.
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return refuse(403, 'Cross-origin request refused');
      }
      const token = readToken(request);
      if (!token) return refuse(401, 'Sign in required');
      try {
        email = String((await verifyAccessJwt(token, settings)).email || '').toLowerCase();
      } catch {
        return refuse(401, 'Sign in required');
      }
      if (!email) return refuse(401, 'Sign in required');
    }

    // A customer's page is the same for everyone; only the API holds data.
    // The owner's pages and files are for the owner alone.
    if (api || area === 'owner') {
      let access;
      let blocked = null;
      try {
        if (area === 'owner') {
          access = email === null
            ? { email: null, owner: true, orgIds: [] } // this computer, sign-in off
            : await resolveOwner(env.DB, email, signInOff ? { OWNER_EMAILS: env.DEV_OWNER_EMAILS || 'owner@localhost' } : env, { allowBootstrap: local && !signInOff });
          if (!access.owner) {
            blocked = access.ownerMissing
              ? { status: 403, message: 'Owner not set up. Add the owner email to the OWNER_EMAILS secret.' }
              : { status: 403, message: 'You do not have access to this.' };
          }
        } else {
          access = await resolveMember(env.DB, email);
          blocked = await checkScope(env.DB, access, routeScope(url.pathname, request.method));
        }
      } catch (e) {
        console.error(`[${area} access]`, e?.message || e);
        return refuse(500, 'Could not check your access. Please try again.');
      }
      if (blocked) return refuse(blocked.status, blocked.message);
      context.data.adminEmail = email || null;
      context.data.access = access;
    }

    const res = await context.next();
    // These answers carry scorecard links; never let a cache keep them.
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'no-store');
    return out;
  };
}
