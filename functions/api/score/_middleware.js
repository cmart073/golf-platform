// FL-84: every answer on a scorecard link carries the server's time, so the
// phone can tell how far off its own clock is. It also sends back the time
// the phone put on the request: an answer with any other time in it is a
// copy the phone kept from an earlier visit, not a fresh one.
export async function onRequest(context) {
  const res = await context.next();
  const out = new Response(res.body, res);
  out.headers.set('X-Server-Time', String(Date.now()));
  const sent = context.request.headers.get('X-Phone-Time') || '';
  if (/^\d{1,16}$/.test(sent)) out.headers.set('X-Phone-Time', sent);
  return out;
}
