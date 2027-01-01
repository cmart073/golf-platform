// A press that makes something new makes it once (FL-102, FL-106).
//
// On bad signal the server can do the work while the answer never reaches the
// phone. The next press then has to get what the first one made. So the phone
// makes a long random key for what it is about to make (src/lib/pressKey.js)
// and sends the same one with every press for it. Everything the server hands
// back a second time follows from that key:
// - the row's id, so the database itself refuses a second one, also when two
//   requests arrive at the same moment or the first one arrives last
// - a booking's start link and a group's code, which are stored as a hash only
// Only the phone ever has the key. It is never stored, logged or shown, and an
// id says nothing about it. No key (a page from before): nothing is handed back.

export const ONCE_HOURS = 24; // after this nothing is handed back any more

// The key a phone sent, or null. Short or odd ones don't count.
export function cleanKey(v) {
  return typeof v === 'string' && /^[A-Za-z0-9]{32,64}$/.test(v) ? v : null;
}

async function bytes(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// The id of what this key makes. Looks like any other id (newId).
export async function idFor(prefix, key) {
  return prefix + [...await bytes(`fl-id:${prefix}:${key}`)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// The one-time start link of the booking this key made.
export async function startTokenFor(key) {
  return [...await bytes(`fl-start:${key}`)].map((b) => CHARS[b % CHARS.length]).join('');
}

// Four whole numbers for a group code. n: the next try when a code is taken.
export async function numbersFor(key, n = 0) {
  const v = new DataView((await bytes(`fl-code:${n}:${key}`)).buffer);
  return [0, 4, 8, 12].map((at) => v.getUint32(at));
}

export const isFresh = (createdAt, nowMs = Date.now()) => nowMs - Date.parse(createdAt) < ONCE_HOURS * 3600000;
export const isTaken = (e) => /UNIQUE|PRIMARY KEY/i.test(String(e?.message || e));
