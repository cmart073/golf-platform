// POST /api/public/client-error: a browser reports a crash on a player or
// admin page. Logged and passed to the error alert.
import { reportError } from '../../_alert.js';

export async function onRequestPost(context) {
  let body = {};
  try { body = await context.request.json(); } catch {}
  const page = String(body.page || '').slice(0, 200);
  const message = String(body.message || 'unknown').slice(0, 500);
  const stack = String(body.stack || '').slice(0, 1000);
  const err = new Error(message);
  err.stack = `${message}\n${stack}`;
  const result = reportError(context, `browser ${page}`, err);
  // An alert test (page "/alert-test") waits for the push and says whether
  // it went out, so a test can be checked from outside. It shows only the
  // push service's status, never the topic.
  if (page === '/alert-test') {
    const r = await result;
    return new Response(JSON.stringify({ sent: !!r?.ntfy && r.ntfy < 300, ...r }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(null, { status: 204 });
}
