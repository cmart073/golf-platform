// FL-34: check a booking request's referral (which outing's link sent the
// visitor). Untrusted: shape-checked here and the org must exist before it is
// saved. Same rules as src/lib/referral.js.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const REF_VIA = ['lb', 'tv', 'recap', 'embed', 'grp'];

export function cleanReferral(ref, via) {
  if (typeof ref !== 'string' || typeof via !== 'string') return null;
  if (!SLUG_RE.test(ref) || !REF_VIA.includes(via)) return null;
  return { ref, via };
}

// Returns { ref_org, ref_via } for an existing organization, else nulls.
// A lookup error never blocks the booking.
export async function resolveReferral(db, ref, via) {
  const clean = cleanReferral(ref, via);
  if (!clean) return { ref_org: null, ref_via: null };
  try {
    const org = await db.prepare('SELECT slug FROM organizations WHERE slug = ?').bind(clean.ref).first();
    return org ? { ref_org: org.slug, ref_via: clean.via } : { ref_org: null, ref_via: null };
  } catch {
    return { ref_org: null, ref_via: null };
  }
}
