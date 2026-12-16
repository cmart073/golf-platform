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
  reportError(context, `browser ${page}`, err);
  return new Response(null, { status: 204 });
}
