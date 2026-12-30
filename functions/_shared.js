// Shared utilities for Pages Functions
// Cloudflare Pages Functions don't support npm imports easily,
// so we use crypto.randomUUID and a custom token generator.

export function newId(prefix = '') {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

export function newToken(length = 32) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

// Every API reply goes through json()/err() here, so a header fix is one
// edit. Extra headers (e.g. Cache-Control) are merged over Content-Type.
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function err(message, status = 400, headers = {}) {
  return json({ error: message }, status, headers);
}

// For a route whose replies all carry the same extra headers:
//   const { json, err } = replyWith({ 'Cache-Control': 'no-store' });
export function replyWith(headers) {
  const fixed = { ...headers };
  return {
    json: (data, status = 200, extra = {}) => json(data, status, { ...fixed, ...extra }),
    err: (message, status = 400, extra = {}) => err(message, status, { ...fixed, ...extra }),
  };
}

// An id or a short name from a request: text, not empty, not huge. The
// database refuses anything else with an error, so check before asking it.
export function isText(v, max = 100) {
  return typeof v === 'string' && v !== '' && v.length <= max;
}

export function now() {
  return new Date().toISOString();
}

// URL-safe slug: lower case letters, digits and dashes. Returns '' when
// nothing usable is left, so callers can refuse it.
export function cleanSlug(v) {
  return String(v || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

// A web address we are willing to show or link to: http or https only,
// no spaces, a sane length. Anything else (javascript:, data:) is refused.
export function cleanUrl(v, max = 1000) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (s.length > max || /\s/.test(s)) return undefined;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}
