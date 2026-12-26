// FL-84: what time it is on the server, worked out on the phone.
//
// "Typed last wins" compares times from different phones, and a phone's
// clock can be minutes off. Every answer on a scorecard link carries the
// server's time (functions/api/score/_middleware.js), so the phone keeps how
// far off its own clock is and stamps each tap in the server's time. That is
// remembered between visits, because a tap with no signal needs it too.
const KEY = 'fl-clock';
const SLACK_MS = 1000;

let known = null; // { off, err }: server minus phone, and how sure that is
try { known = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* no storage */ }
if (!known || !Number.isFinite(known.off) || !Number.isFinite(known.err)) known = null;

// sentAt and gotAt are the phone's clock around one request.
export function noteServerTime(sentAt, gotAt, serverAt) {
  const s = Number(serverAt);
  const trip = gotAt - sentAt;
  if (!Number.isFinite(s) || s <= 0 || !(trip >= 0)) return;
  const next = { off: s - (sentAt + gotAt) / 2, err: trip / 2 };
  // Keep the surest reading, unless the new one can't be squared with it:
  // then the phone's clock was changed.
  const moved = known && Math.abs(next.off - known.off) > next.err + known.err + SLACK_MS;
  if (known && !moved && next.err > known.err) return;
  known = next;
  try { localStorage.setItem(KEY, JSON.stringify(known)); } catch { /* no storage */ }
}

export const clockKnown = () => !!known;

// A time on this phone's clock, as the server would have it.
export const serverTime = (phoneMs) => Math.round(phoneMs + (known ? known.off : 0));
export const serverNow = () => serverTime(Date.now());
