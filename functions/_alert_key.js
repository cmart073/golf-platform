// Lets the fairways-ops monitor test the site's own alerts (FL-87, FL-90).
//
// The monitor and the site share one database. The monitor makes a random
// one-time key, keeps only its fingerprint in rate_limits, and sends the key
// to the site. The site takes the fingerprint out again: found means the
// request is really from the monitor. Good once, for 10 minutes, so nobody
// else can make the site send its test email. No secret is needed.
const FRESH_SEC = 600;
const KEY_RE = /^[a-f0-9-]{36}$/;

async function row(key) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fairways-alert-test:${key}`));
  return `alert-test:${[...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

// Throws when it can't be saved: then no test is sent.
export async function makeKey(db, nowMs = Date.now()) {
  const key = crypto.randomUUID();
  await db.prepare('INSERT INTO rate_limits (k, n, expires_at) VALUES (?, 0, ?)').bind(await row(key), Math.floor(nowMs / 1000) + FRESH_SEC).run();
  return key;
}

export async function useKey(db, key, nowMs = Date.now()) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) return false;
  try {
    const r = await db.prepare('DELETE FROM rate_limits WHERE k = ? AND expires_at >= ?').bind(await row(key), Math.floor(nowMs / 1000)).run();
    return r?.meta?.changes === 1;
  } catch { return false; }
}
