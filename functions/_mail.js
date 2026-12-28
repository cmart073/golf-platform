// FL-31: request emails to Chris only, through Cloudflare's send_email
// binding (Email Routing to his own verified address, free).
//
// Personal details (a booking's name, email, phone, note) never go to ntfy;
// they go here, by email to Chris. The recipient is fixed by the
// fairways-mail Worker's binding (destination_address, the brand address
// chris@fairwayslive.com, which Email Routing forwards to his inbox), so
// this code can't email anyone else and the public forms can't be used to
// send mail to strangers. FL-85: the repo is public, so no personal address
// is written anywhere; the To: line here is that same brand address.
//
// Two ways to send, either is enough:
// - MAIL_WORKER: a service binding to the small "fairways-mail" Worker,
//   which holds the send_email binding (Pages builds refuse send_email
//   bindings, so the Worker carries it). We POST the raw message to it.
// - MAIL_TO_CHRIS: a send_email binding (Workers or local dev).
// Off unless all three hold: one of those bindings exists, MAIL_ENABLED
// is "true", and the request is on the live site. Until then requests still
// land in the admin page's Booking requests card (Chris's "no ping" choice).
// Never blocks a request: sending runs in waitUntil and failures are logged
// with reportError without the email body.
import { reportError } from './_alert.js';

const LIVE_HOSTS = new Set(['fairwayslive.com', 'www.fairwayslive.com']);
export const MAIL_FROM = 'alerts@fairwayslive.com';
export const MAIL_FROM_NAME = 'Fairways Live';
// Same address as the mail Worker's binding lock (workers/fairways-mail).
export const MAIL_TO = 'chris@fairwayslive.com';
const MAX_SUBJECT = 80;
const MAX_BODY = 4000;

// Subjects never carry names, email addresses or phone numbers.
export function subjectOk(subject) {
  const s = String(subject ?? '');
  if (!s.trim() || s.length > MAX_SUBJECT) return false;
  if (/[\r\n]/.test(s) || s.includes('@')) return false;
  if (/\d{7,}/.test(s.replace(/[\s().-]/g, ''))) return false;
  return true;
}

// One "Label: value" line per field. CR/LF inside a value is flattened so a
// form field can't add lines or headers.
export function mailBody(lines) {
  const out = [];
  for (const [label, value] of lines) {
    if (value == null || value === '') continue;
    const v = String(value).replace(/[\r\n]+/g, ' ').trim();
    if (v) out.push(label ? `${label}: ${v}` : v);
  }
  return out.join('\n').slice(0, MAX_BODY);
}

function hostOf(context) {
  try { return new URL(context.request.url).hostname; } catch { return ''; }
}

// A plain-text message as raw MIME (what EmailMessage takes). The "To" is
// the brand address; the mail Worker's binding (destination_address) decides
// who really gets it, and it is the same address.
export function rawMessage({ subject, text, to }) {
  const id = `<${crypto.randomUUID()}@fairwayslive.com>`;
  const b64 = btoa(unescape(encodeURIComponent(text)));
  const wrapped = b64.replace(/.{1,76}/g, '$&\r\n');
  return [
    `From: "${MAIL_FROM_NAME}" <${MAIL_FROM}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: ${id}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapped,
  ].join('\r\n');
}

async function defaultMakeMessage(from, to, raw) {
  const { EmailMessage } = await import('cloudflare:email');
  return new EmailMessage(from, to, raw);
}

// The mail Worker takes the raw message; anything but a 2xx is a failure.
function workerSender(worker) {
  return {
    send: async (msg) => {
      const res = await worker.fetch('https://fairways-mail/send', {
        method: 'POST',
        headers: { 'content-type': 'message/rfc822' },
        body: msg.raw,
      });
      if (!res.ok) throw new Error(`mail worker ${res.status}: ${(await res.text()).slice(0, 120)}`);
    },
  };
}

function senderFor(env, deps) {
  if (env.MAIL_WORKER && typeof env.MAIL_WORKER.fetch === 'function') {
    return { binding: workerSender(env.MAIL_WORKER), make: async (from, to, raw) => ({ from, to, raw }) };
  }
  if (env.MAIL_TO_CHRIS && typeof env.MAIL_TO_CHRIS.send === 'function') {
    return { binding: env.MAIL_TO_CHRIS, make: deps.makeMessage || defaultMakeMessage };
  }
  return null;
}

// emailChris(context, { subject, lines }) -> Promise of { sent } or { skipped }.
// deps.makeMessage is for tests only.
export function emailChris(context, { subject, lines }, deps = {}) {
  const env = context?.env || {};
  const sender = senderFor(env, deps);
  if (!sender) return Promise.resolve({ skipped: 'no binding' });
  const { binding, make } = sender;
  if (String(env.MAIL_ENABLED || '') !== 'true') return Promise.resolve({ skipped: 'mail off' });
  if (!LIVE_HOSTS.has(hostOf(context))) return Promise.resolve({ skipped: 'not the live site' });
  if (!subjectOk(subject)) return Promise.resolve({ skipped: 'bad subject' });
  const text = mailBody(lines || []);
  const to = MAIL_TO;
  const send = Promise.resolve()
    .then(() => make(MAIL_FROM, to, rawMessage({ subject, text, to })))
    .then((msg) => binding.send(msg))
    .then(() => ({ sent: true }))
    .catch((e) => {
      reportError(context, 'mail', new Error(String(e?.message || e).slice(0, 200)));
      return { mail_error: true };
    });
  if (context?.waitUntil) context.waitUntil(send);
  return send;
}
