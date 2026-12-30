// Who may see what in the two signed-in areas (FL-91).
//
// Owner area: the owner (Chris) sees everything, and nobody else gets in.
// Customer area: an organizer sees only the organizations listed for their
// email in org_members, and the events, teams, scores, seasons and courses
// under them. Nobody is owner there. An address this file does not know
// about is refused, so a new customer route is closed until it is added
// here on purpose.

import { ownerEmails } from './_secrets.js';
import { MANAGE_PATH } from './_areas.js';

const ID = '[A-Za-z0-9_-]+';

// Pure: map a customer API path + method to the check it needs.
// Returns { kind: 'any' | 'none' | 'org' | 'event' | 'course', id? }
export function routeScope(pathname, method = 'GET') {
  const p = String(pathname || '').replace(/\/+$/, '');
  const m = (re) => new RegExp(`^${MANAGE_PATH}/api${re}$`).exec(p);
  const M = String(method).toUpperCase();
  let r;
  if (m('/(me|formats)')) return { kind: 'any' };
  if (m('/courses/(catalog|scorecard|search)')) return { kind: 'any' };
  if ((r = m(`/courses/(${ID})`))) return M === 'GET' ? { kind: 'any' } : { kind: 'course', id: r[1] };
  if (m('/orgs')) return M === 'GET' ? { kind: 'any' } : { kind: 'none' };
  if ((r = m(`/orgs/(${ID})(?:/.*)?`))) return { kind: 'org', id: r[1] };
  if ((r = m(`/events/(${ID})(?:/.*)?`))) return { kind: 'event', id: r[1] };
  return { kind: 'none' };
}

// Is this person an owner? Used by the owner area only.
//
// Owners: every email in the OWNER_EMAILS secret (FL-85; ADMIN_EMAILS is
// the fallback name, see functions/_secrets.js), plus anyone with an
// admin_users row whose role is 'owner'.
//
// Bootstrap (FL-85): only on this computer (opts.allowBootstrap, which the
// lock sets for localhost alone) AND only on a brand new database
// (owner list empty, no owner row, no organizer in org_members) is the first
// person to open the owner area saved as owner, so local dev can get in. Anywhere
// else, the live site and previews included, an empty owner list with no
// owner row is refused ("Owner not set up") instead of handing owner to
// whoever signs in first.
export async function resolveOwner(db, email, env = {}, opts = {}) {
  const e = String(email || '').toLowerCase();
  const owners = ownerEmails(env);
  if (e && owners.includes(e)) return { email: e, owner: true, orgIds: [] };

  const row = e ? await db.prepare("SELECT role FROM admin_users WHERE email = ?").bind(e).first() : null;
  if (row?.role === 'owner') return { email: e, owner: true, orgIds: [] };

  let ownerMissing = false;
  if (!owners.length && e) {
    const any = await db.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'owner'").first();
    if (!Number(any?.n)) {
      const members = opts.allowBootstrap ? await db.prepare('SELECT COUNT(*) AS n FROM org_members').first() : null;
      if (!opts.allowBootstrap || Number(members?.n)) {
        console.warn('owner area: no owner set up and OWNER_EMAILS is empty; refusing to auto-claim owner');
        ownerMissing = true;
      } else {
        await db.prepare("INSERT OR IGNORE INTO admin_users (email, role) VALUES (?, 'owner')").bind(e).run();
        const again = await db.prepare("SELECT role FROM admin_users WHERE email = ?").bind(e).first();
        if (again?.role === 'owner') return { email: e, owner: true, orgIds: [], claimed: true };
      }
    }
  }

  return { email: e, owner: false, orgIds: [], ...(ownerMissing ? { ownerMissing: true } : {}) };
}

// The organizations this person organizes. Used by the customer area only,
// which never gives owner rights, whoever signs in.
export async function resolveMember(db, email) {
  const e = String(email || '').toLowerCase();
  const { results } = e
    ? await db.prepare('SELECT org_id FROM org_members WHERE email = ?').bind(e).all()
    : { results: [] };
  return { email: e, owner: false, orgIds: (results || []).map((r) => r.org_id) };
}

// Returns null when allowed, else { status, message }.
export async function checkScope(db, access, scope) {
  if (!access.orgIds.length) {
    return { status: 403, message: 'Your email is not set up for any organization yet. Ask Fairways Live to add you.' };
  }
  const deny = { status: 403, message: 'You do not have access to this.' };
  switch (scope.kind) {
    case 'any': return null;
    case 'org': return access.orgIds.includes(scope.id) ? null : deny;
    case 'event': {
      const ev = await db.prepare('SELECT org_id FROM events WHERE id = ?').bind(scope.id).first();
      if (!ev) return { status: 404, message: 'Event not found' };
      return access.orgIds.includes(ev.org_id) ? null : deny;
    }
    case 'course': {
      // Courses are a shared catalog of public scorecards. Any organizer may
      // correct pars on one (events keep their own copy of the holes, so
      // this never changes another organization's events). Renaming and
      // anything else stay with the course's own organization.
      const c = await db.prepare('SELECT org_id FROM courses WHERE id = ?').bind(scope.id).first();
      if (!c) return { status: 404, message: 'Course not found' };
      return null;
    }
    default: return { status: 404, message: 'Not found' };
  }
}
