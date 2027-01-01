// Fixed-window rate limit kept in D1 (table rate_limits, migration 0020).
// One row per key and window. Fails open if the table is missing, so a
// missed migration never takes the booking form down.
//
//   const r = await hit(env.DB, `lead:${ip}`, 5, 600);
//   if (!r.allowed) return 429

import { err } from './_shared.js';

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP')
    || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
    || 'unknown';
}

// Keys are hashed before they are stored, so no IP address is kept in the
// database, only a one-way fingerprint that expires with its window.
async function fingerprint(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function hit(db, key, limit, windowSec) {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = nowSec - (nowSec % windowSec);
  try {
    const k = `${await fingerprint(key)}|${windowStart}`;
    const row = await db.prepare(
      `INSERT INTO rate_limits (k, n, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(k) DO UPDATE SET n = n + 1
       RETURNING n`
    ).bind(k, windowStart + windowSec).first();
    // Now and then clear out old windows.
    if (Math.random() < 0.02) {
      await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(nowSec).run();
    }
    const n = Number(row?.n || 1);
    return { allowed: n <= limit, count: n, retryAfter: windowStart + windowSec - nowSec };
  } catch (e) {
    console.error('[rate-limit]', e?.message || e);
    return { allowed: true, count: 0, retryAfter: 0 };
  }
}

// FL-106: a limit of one that remembers who took it, so the same booking asking
// again (its answer got lost) still has it. who: text only that one has.
export async function hitOnce(db, key, who, windowSec) {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = nowSec - (nowSec % windowSec);
  try {
    const mine = 1e6 + parseInt((await fingerprint(who)).slice(0, 12), 16); // far from any count hit() keeps
    const row = await db.prepare(
      `INSERT INTO rate_limits (k, n, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(k) DO UPDATE SET n = n RETURNING n`
    ).bind(`${await fingerprint(key)}|${windowStart}`, mine, windowStart + windowSec).first();
    return { allowed: Number(row?.n) === mine };
  } catch (e) {
    console.error('[rate-limit]', e?.message || e);
    return { allowed: true };
  }
}

// Same-site check for public form posts. Browsers always send Origin on a
// POST; a post from another site's page is refused. Scripts that send no
// Origin are still let through (and still rate limited).
export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try { return origin === new URL(request.url).origin; } catch { return false; }
}

// Read a JSON body no bigger than maxBytes. Returns undefined when the body
// is missing, too big or not JSON.
export async function readJson(request, maxBytes = 20000) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) return undefined;
  let text;
  try { text = await request.text(); } catch { return undefined; }
  if (text.length > maxBytes) return undefined;
  try { return JSON.parse(text, plainValues); } catch { return undefined; }
}

// Names JavaScript itself uses to turn a value into text. Nobody's form
// sends them, and with them String(value) would throw.
const plainValues = (key, value) => (key === 'toString' || key === 'valueOf' || key === 'toJSON' ? undefined : value);

// The same for a route that needs an object with fields: undefined for
// anything else (nothing, a list, plain text).
export async function readBody(request, maxBytes = 20000) {
  const body = await readJson(request, maxBytes);
  return body && typeof body === 'object' && !Array.isArray(body) ? body : undefined;
}
export const BAD_BODY = 'The request could not be read. Please try again.';

// Score saves (FL-25). Every public score write route calls this first,
// before any other database read, so a leaked link or a stuck retry loop
// costs one counter write per request instead of a full scoring pass.
// Two budgets per 5 minutes: per scorecard link, and per network (high,
// because a whole outing can share the clubhouse wifi). Phones queue a 429
// and send it again later (src/offline), so a real group never loses a score.
//
//   const limited = await limitScoreWrite(context, context.params.accessToken);
//   if (limited) return limited;
export const SCORE_WINDOW_SEC = 300;
export const SCORE_LINK_LIMIT = 300;
export const SCORE_NET_LIMIT = 3000;

function limitFromEnv(value, fallback) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return fallback;
  return Math.min(100000, Math.max(10, Math.floor(n)));
}

export function scoreLimits(env = {}) {
  return {
    link: limitFromEnv(env.SCORE_LINK_LIMIT, SCORE_LINK_LIMIT),
    net: limitFromEnv(env.SCORE_NET_LIMIT, SCORE_NET_LIMIT),
  };
}

function tooManySaves(retryAfter) {
  return err(
    'Too many saves at once. Your score is saved on this phone and will send in a moment.',
    429,
    { 'Retry-After': String(Math.max(1, Number(retryAfter) || 1)) },
  );
}

export async function limitScoreWrite(context, token) {
  const env = context?.env || {};
  const db = env.DB;
  if (!db) return null;
  const { link, net } = scoreLimits(env);
  // Network first: once a network is over its budget, each further request
  // stops after one counter write, instead of also adding a fresh per-link
  // row for every made-up link key it tries.
  const b = await hit(db, `score:net:${clientIp(context.request)}`, net, SCORE_WINDOW_SEC);
  if (!b.allowed) return tooManySaves(b.retryAfter);
  const a = await hit(db, `score:link:${String(token || '')}`, link, SCORE_WINDOW_SEC);
  if (!a.allowed) return tooManySaves(a.retryAfter);
  return null;
}
