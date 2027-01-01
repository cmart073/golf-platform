// A long random key for what a button is about to make, so pressing again
// after a lost answer gives what the first press made and never a second one.
// The server's half is functions/_once.js.
//
// what: the kind of thing ('start', 'booking'). content: what goes along, as
// text. The same content has the same key until pressDone(what). Something else
// is a new key, or with stick the same one, and changed says so: a booking with
// a typo put right is still that booking.
//
// Kept in this tab only, so a phone that reloads the page still has it. Next to
// it stands a short sum of the content, never the content itself.
const KEEP_MS = 12 * 3600 * 1000;
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const memory = new Map(); // for a browser that refuses to store anything

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(40)), (b) => CHARS[b % CHARS.length]).join('');

// Tells two texts apart. Not a secret.
export function sumOf(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of String(text)) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${String(text).length}`;
}

const box = () => { try { return window.sessionStorage; } catch { return null; } };
const at = (what) => `fl-press-${what}`;

function kept(what, nowMs) {
  let v = memory.get(what);
  try { v = JSON.parse(box()?.getItem(at(what)) || 'null') || v; } catch { /* not readable */ }
  return v && /^[A-Za-z0-9]{40}$/.test(v.key) && v.at <= nowMs && nowMs - v.at < KEEP_MS ? v : null;
}

export function pressKey(what, content, { stick = false, nowMs = Date.now() } = {}) {
  const sum = sumOf(content);
  const had = kept(what, nowMs);
  const mine = had && (had.sum === sum || stick);
  const v = mine ? { ...had, changed: had.changed || had.sum !== sum } : { key: newKey(), sum, at: nowMs, changed: false };
  memory.set(what, v);
  try { box()?.setItem(at(what), JSON.stringify(v)); } catch { /* memory has it */ }
  return { key: v.key, changed: v.changed };
}

// The answer is in: the next press makes something new.
export function pressDone(what) {
  memory.delete(what);
  try { box()?.removeItem(at(what)); } catch { /* nothing kept */ }
}
