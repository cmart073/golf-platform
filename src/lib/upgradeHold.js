// FL-36: an open upgrade request from a Free group holds the 72-hour delete
// for up to 14 days. The admin Booking requests card shows those first, with
// the days left. The server's rule (functions/_free_retention.js) is the
// truth; this is the same 14 days counted from the request, for display.
export const HOLD_DAYS = 14;
const DAY_MS = 86400 * 1000;

export function holdDaysLeft(lead, nowMs = Date.now()) {
  if (!lead || lead.source !== 'season_upgrade' || !['new', 'contacted'].includes(lead.status)) return null;
  const t = Date.parse(lead.created_at);
  if (!Number.isFinite(t)) return null;
  const left = Math.ceil((t + HOLD_DAYS * DAY_MS - nowMs) / DAY_MS);
  return left > 0 ? left : null;
}

// Held requests first (fewest days left first), then the rest as they came.
export function sortLeadsForAdmin(leads, nowMs = Date.now()) {
  const list = (leads || []).map((l, i) => ({ l, i, d: holdDaysLeft(l, nowMs) }));
  list.sort((a, b) => {
    if ((a.d != null) !== (b.d != null)) return a.d != null ? -1 : 1;
    if (a.d != null && a.d !== b.d) return a.d - b.d;
    return a.i - b.i;
  });
  return list.map(x => x.l);
}
