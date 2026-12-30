// POST /api/public/client-error: a browser reports a crash on a player or
// admin page. Logged and passed to the error alert.
import { reportError } from '../../_alert.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';

// Anyone can post here, so what they send is never trusted: web addresses
// are taken out (an alert must never carry a link someone planted), and
// each network may report at most 10 errors every 10 minutes.
function plain(text, max) {
  return String(text || '')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[link removed]')
    .replace(/\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|app|dev|xyz|info|ru|cn|me|ly|gl|link|click)\b\S*/gi, (m) =>
      /\.(js|jsx|mjs)\b/.test(m) || /fairwayslive\.com/i.test(m) ? m : '[link removed]')
    .slice(0, max);
}

export async function onRequestPost(context) {
  const { request } = context;
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const limited = await hit(context.env.DB, `client-error:${clientIp(request)}`, 10, 600);
  if (!limited.allowed) return new Response(null, { status: 429 });
  const body = (await readJson(request, 8000)) || {};
  const page = plain(body.page, 200);
  const message = plain(body.message || 'unknown', 500);
  const stack = plain(body.stack, 1000);
  const err = new Error(message);
  err.stack = `${message}\n${stack}`;
  const result = reportError(context, `browser ${page}`, err);
  // An alert test (page "/alert-test") waits for the push and says whether
  // it went out, so a test can be checked from outside. It shows only the
  // push service's status code or why it was skipped: never the topic and
  // never the push service's own error text (FL-85).
  if (page === '/alert-test') {
    const r = (await result) || {};
    const out = { sent: !!r.ntfy && r.ntfy < 300 };
    if (typeof r.ntfy === 'number') out.ntfy = r.ntfy;
    if (r.ntfy_error) out.ntfy = 'no answer';
    if (r.skipped) out.skipped = String(r.skipped);
    return new Response(JSON.stringify(out), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(null, { status: 204 });
}
