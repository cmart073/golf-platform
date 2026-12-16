// Catches any error a function throws, reports it, and answers with a plain
// message instead of a stack trace. Also reports 5xx answers from the API.
import { reportError } from './_alert.js';

export async function onRequest(context) {
  const { request } = context;
  const path = new URL(request.url).pathname;
  try {
    const res = await context.next();
    if (res.status >= 500 && path.startsWith('/api/')) {
      reportError(context, `${request.method} ${path}`, new Error(`answered ${res.status}`));
    }
    return res;
  } catch (e) {
    reportError(context, `${request.method} ${path}`, e);
    return new Response(JSON.stringify({ error: 'Something went wrong. Please try again.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
}
