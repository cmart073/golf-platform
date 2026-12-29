// Error alerts only (FL-31). ntfy is for errors and outages; never put
// personal details in it: no names, emails, phones, notes or form fields.
// Booking and upgrade requests email Chris instead (functions/_mail.js).
//
// Every failure is logged (Cloudflare dashboard → Workers &
// Pages → golf-platform → Logs). On the live site it is also pushed to
// Chris's phone through ntfy (https://ntfy.sh): the ALERT_TOPIC_SECRET
// secret names the topic his ntfy app subscribes to (functions/_secrets.js,
// FL-85). Never put the topic in a tracked file: the repo is public, and
// anyone who knows a topic can read it or post fake alerts to it. With the
// secret missing or too short, phone alerts are off and errors are only
// logged. ALERT_WEBHOOK_URL (Slack, Discord) still works too if it is ever
// set as a secret.
//
// To keep the phone quiet: the same error is sent once per 10 minutes, at
// most 6 alerts go out per 10 minutes per Worker instance, scorecard links
// are masked, and preview deployments never push.
import { alertTopic } from './_secrets.js';

const recent = new Map();
const QUIET_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 6;
let windowStart = 0;
let sentInWindow = 0;

const LIVE_HOSTS = new Set(['fairwayslive.com', 'www.fairwayslive.com']);

// Scorer and match links are bearer tokens: never put them in an alert.
export function maskTokens(text) {
  return String(text)
    .replace(/\/(score|match)\/(match\/)?[A-Za-z0-9_-]{6,}/g, (_, kind, sub) => `/${kind}/${sub || ''}…`)
    .replace(/\/api\/score\/(match\/)?[A-Za-z0-9_-]{6,}/g, (_, sub) => `/api/score/${sub || ''}…`);
}

function shouldSend(key) {
  const now = Date.now();
  if (now - (recent.get(key) || 0) < QUIET_MS) return false;
  if (now - windowStart > QUIET_MS) { windowStart = now; sentInWindow = 0; }
  if (sentInWindow >= MAX_PER_WINDOW) return false;
  sentInWindow++;
  recent.set(key, now);
  if (recent.size > 200) recent.clear();
  return true;
}

function hostOf(context) {
  try { return new URL(context.request.url).hostname; } catch { return ''; }
}

export function reportError(context, where, error) {
  const detail = maskTokens(String(error?.stack || error?.message || error).slice(0, 1500));
  const place = maskTokens(where);
  console.error(`[fairways-live] ${place}: ${detail}`);

  const env = context?.env || {};
  const topic = alertTopic(env);
  const hook = env.ALERT_WEBHOOK_URL;
  if (!topic && !hook) return Promise.resolve({ skipped: 'no destination' });
  if (!LIVE_HOSTS.has(hostOf(context))) return Promise.resolve({ skipped: 'not the live site' });
  if (!shouldSend(`${place}|${String(error?.message || error).slice(0, 200)}`)) return Promise.resolve({ skipped: 'quiet period' });

  const text = `${place}\n${detail.slice(0, 600)}`;
  const sends = [];
  if (topic) {
    sends.push(fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: {
        Title: 'Fairways Live error',
        Priority: 'high',
        Tags: 'warning,golf',
        Click: 'https://dash.cloudflare.com/',
      },
      body: text,
    }).then(async (r) => {
      const out = { ntfy: r.status };
      if (!r.ok) {
        out.ntfy_body = (await r.text()).slice(0, 300);
        console.error(`[fairways-live] ntfy answered ${r.status}: ${out.ntfy_body}`);
      }
      return out;
    }).catch((e) => {
      console.error(`[fairways-live] ntfy failed: ${e?.message || e}`);
      return { ntfy_error: String(e?.message || e).slice(0, 200) };
    }));
  }
  if (hook) {
    const msg = `Fairways Live error at ${text}`;
    sends.push(fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: msg, content: msg }),
    }).then((r) => ({ webhook: r.status })).catch(() => ({ webhook: 'failed' })));
  }
  const all = Promise.all(sends).then((rs) => Object.assign({}, ...rs));
  if (context?.waitUntil) context.waitUntil(all);
  return all;
}

// One short summary of a booking request, used in the email body to Chris
// (functions/_mail.js), never in an ntfy push. The form now asks only for
// name, email, plan, an optional organization and a note; older requests
// may still carry event details, so those are added when present.
export function leadSummary(lead) {
  const who = [lead.name, lead.organization].filter(Boolean).join(', ');
  const plan = `Plan: ${lead.package || 'not picked'}`;
  const event = [
    lead.event_name,
    lead.event_date ? `on ${lead.event_date}` : null,
    lead.course ? `at ${lead.course}` : null,
    lead.teams ? `${lead.teams} teams` : null,
  ].filter(Boolean).join(' ');
  return [who, plan, event].filter(Boolean).join('\n').slice(0, 600);
}
