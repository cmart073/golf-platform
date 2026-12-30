// Values that must never sit in a tracked file (FL-85). The repo is public,
// so these are Cloudflare secrets, read only here:
//
//   ALERT_TOPIC_SECRET  the ntfy topic error alerts are pushed to. Anyone
//                       who knows an ntfy topic can read it and post to it,
//                       so the name is the only lock: it must be long and
//                       random. Set on the golf-platform Pages project
//                       (Production) and on the fairways-ops Worker.
//   OWNER_EMAILS        optional: site owners, comma list (FL-43). Only
//                       needed if Chris's admin_users owner row is missing;
//                       then set on the Pages project for Production AND
//                       Preview (previews share the live database).
//
// The old plain settings (ALERT_NTFY_TOPIC, ADMIN_EMAILS) are not read for
// alerts at all, so a leftover old value can never send to the old public
// topic. ADMIN_EMAILS is still read for owners only when OWNER_EMAILS is
// unset, so tests and local dev keep working.
// See docs/operations.md "Secrets (FL-85)".

// ntfy topics: letters, digits, - and _, at most 64. Fewer than 24 is too
// easy to guess, so a short or odd value is treated as not set.
const TOPIC_RE = /^[A-Za-z0-9_-]{24,64}$/;
let warned = false;

// Returns the topic, or null when alerts to the phone are off. Never throws.
export function alertTopic(env) {
  const raw = env && typeof env.ALERT_TOPIC_SECRET === 'string' ? env.ALERT_TOPIC_SECRET.trim() : '';
  if (TOPIC_RE.test(raw)) return raw;
  if (!warned) {
    warned = true;
    console.warn(raw
      ? '[fairways-live] ALERT_TOPIC_SECRET is not a valid long ntfy topic; phone alerts are off'
      : '[fairways-live] ALERT_TOPIC_SECRET is not set; phone alerts are off');
  }
  return null;
}

// Owner emails, lower case. OWNER_EMAILS wins; ADMIN_EMAILS is the fallback.
export function ownerEmails(env) {
  const src = env && env.OWNER_EMAILS != null && String(env.OWNER_EMAILS).trim() !== ''
    ? env.OWNER_EMAILS
    : env?.ADMIN_EMAILS;
  return String(src || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export function _resetWarned() { warned = false; }
