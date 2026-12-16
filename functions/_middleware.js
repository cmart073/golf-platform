// Runs in front of every Pages Function.
// - Catches any error a function throws, reports it, and answers with a
//   plain message instead of a stack trace. A body that is not valid JSON
//   is the caller's mistake: it gets a 400 and no alert.
// - Reports 5xx answers from the API.
// - Adds security headers to every API answer (static pages get theirs
//   from public/_headers).
import { reportError } from './_alert.js';

const API_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

function withHeaders(res) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(API_HEADERS)) {
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  return out;
}

function plain(status, message) {
  return withHeaders(new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  }));
}

export async function onRequest(context) {
  const { request } = context;
  const path = new URL(request.url).pathname;
  try {
    const res = await context.next();
    if (res.status >= 500 && path.startsWith('/api/')) {
      reportError(context, `${request.method} ${path}`, new Error(`answered ${res.status}`));
    }
    return path.startsWith('/api/') ? withHeaders(res) : res;
  } catch (e) {
    if (e instanceof SyntaxError || e?.name === 'SyntaxError') {
      return plain(400, 'The request could not be read. Please try again.');
    }
    reportError(context, `${request.method} ${path}`, e);
    return plain(500, 'Something went wrong. Please try again.');
  }
}
