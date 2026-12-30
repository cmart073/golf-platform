// POST /api/public/client-error: a browser reports a crash on a player or
// admin page. Logged and kept for the once-a-day alert summary.
import { reportError, sendAlertTest, noLinks } from '../../_alert.js';
import { useKey } from '../../_alert_key.js';
import { hit, clientIp, sameOrigin, readJson } from '../../_rate_limit.js';

// Anyone can post here, so what they send is never trusted: it is cut short
// first, web addresses are taken out, and each network may report at most 10 errors every 10
// minutes.
const plain = (text, max) => noLinks(String(text ?? '').slice(0, max + 100)).slice(0, max);

// Says only whether the test went out, or Cloudflare's own code or a short
// reason why not. Never an address or message text.
function testAnswer(r) {
  const out = { sent: r.sent === true };
  if (r.refused) out.refused = r.refused;
  if (r.unsure) out.unsure = true;
  if (r.skipped) out.skipped = r.skipped;
  return new Response(JSON.stringify(out), {
    status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const body = (await readJson(request, 8000)) || {};
  const page = plain(body.page, 200);
  // The outage monitor's own test (workers/fairways-ops/site-test.js): with
  // its one-time key, one test email goes out. Checked before the limit
  // below: every Cloudflare Worker reaches the site from one shared address,
  // so a stranger's Worker could use that limit up.
  const test = page === '/alert-test';
  if (test && env.DB && await useKey(env.DB, body.key)) return testAnswer(await sendAlertTest(context));
  const limited = await hit(env.DB, `client-error:${clientIp(request)}`, 10, 600);
  if (!limited.allowed) return new Response(null, { status: 429 });
  if (test) return testAnswer({ skipped: 'only the monitor can test' });
  const message = plain(body.message || 'unknown', 500);
  const err = new Error(message);
  err.stack = `${message}\n${plain(body.stack, 1000)}`;
  reportError(context, `browser ${page}`, err);
  return new Response(null, { status: 204 });
}
