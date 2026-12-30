// Values that must never sit in a tracked file (FL-85). The repo is public,
// so it is a Cloudflare secret, read only here:
//
//   OWNER_EMAILS        optional: site owners, comma list (FL-43). Only
//                       needed if Chris's admin_users owner row is missing;
//                       then set on the Pages project for Production AND
//                       Preview (previews share the live database).
//
// ADMIN_EMAILS, the older name, is read only when OWNER_EMAILS is unset, so
// tests and local dev keep working. Alerts need no secret: they go by email
// to the public brand address (functions/_alert_mail.js, FL-90).
// See docs/operations.md "Secrets (FL-85)".

// Owner emails, lower case. OWNER_EMAILS wins; ADMIN_EMAILS is the fallback.
export function ownerEmails(env) {
  const src = env && env.OWNER_EMAILS != null && String(env.OWNER_EMAILS).trim() !== ''
    ? env.OWNER_EMAILS
    : env?.ADMIN_EMAILS;
  return String(src || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}
