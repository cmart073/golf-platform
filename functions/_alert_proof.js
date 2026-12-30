// Lets the fairways-ops monitor test the site's own alerts (FL-87).
//
// The monitor and the site each hold ALERT_TOPIC_SECRET. The monitor signs
// the time and a random value with it; the site checks the signature with
// its own copy. A match shows both send to the same alert name without the
// name ever being sent, stored or shown. Only someone who already knows the
// name can make a proof, so strangers can't trigger the quiet test push.
import { alertTopic } from './_secrets.js';

const FRESH_MS = 10 * 60 * 1000;
const NONCE_RE = /^(\d{13})-[a-f0-9-]{16,40}$/;

async function key(topic) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(`fairways-alert-proof:${topic}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function makeProof(topic, nowMs = Date.now()) {
  const nonce = `${nowMs}-${crypto.randomUUID()}`;
  const sig = await crypto.subtle.sign('HMAC', await key(topic), new TextEncoder().encode(nonce));
  return { nonce, mac: [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, '0')).join('') };
}

// 'match', 'no topic' (this side has no working alert name) or 'no match'.
export async function checkProof(env, proof, nowMs = Date.now()) {
  const topic = alertTopic(env);
  if (!topic) return 'no topic';
  const nonce = String(proof?.nonce || '');
  const mac = String(proof?.mac || '');
  const at = Number(NONCE_RE.exec(nonce)?.[1]);
  if (!at || Math.abs(nowMs - at) > FRESH_MS || !/^[a-f0-9]{64}$/.test(mac)) return 'no match';
  const bytes = new Uint8Array(mac.match(/../g).map((h) => parseInt(h, 16)));
  return (await crypto.subtle.verify('HMAC', await key(topic), bytes, new TextEncoder().encode(nonce))) ? 'match' : 'no match';
}
