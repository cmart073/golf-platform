// Fixed-window rate limit kept in D1 (table rate_limits, migration 0020).
// One row per key and window. Fails open if the table is missing, so a
// missed migration never takes the booking form down.
//
//   const r = await hit(env.DB, `lead:${ip}`, 5, 600);
//   if (!r.allowed) return 429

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
  try { return JSON.parse(text); } catch { return undefined; }
}
