// fairways-mail: sends Fairways Live email. Reached only through the
// golf-platform Pages service binding (no workers.dev address, no routes).
//
// POST /        request emails to Chris (FL-31). Raw message through the
//               EMAIL binding, locked by its destination_address to the
//               brand address chris@fairwayslive.com (Email Routing forwards
//               it to his inbox). The recipient is the constant TO below,
//               never anything from the request, and Cloudflare refuses any
//               other recipient on this binding (E_RECIPIENT_NOT_ALLOWED).
//               FL-85: the repo is public, so only the brand address is
//               written here.
// POST /welcome FL-55 welcome email to a customer Chris just approved.
//               JSON { to, subject, text }. Goes through CUSTOMER_MAIL, a
//               Cloudflare Email Sending binding that may only send from
//               welcome@fairwayslive.com. One recipient, plain text, fixed
//               sender and Reply-To.
// GET  /health  "ok" (no send), for the site monitor (FL-38). 503 when the
//               EMAIL binding is missing, so the daily check is not "ok"
//               while request emails can't go out (FL-85).
import { EmailMessage } from "cloudflare:email";

const FROM = "alerts@fairwayslive.com";
// Must match destination_address on the EMAIL binding in wrangler.toml.
export const TO = "chris@fairwayslive.com";
const MAX = 20000;

const WELCOME_FROM = { email: "welcome@fairwayslive.com", name: "Fairways Live" };
const REPLY_TO = "chris@fairwayslive.com";
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function welcome(request, env) {
  if (!env.CUSTOMER_MAIL) return reply(503, { error: "customer mail not set up" });
  const raw = await request.text();
  if (!raw || raw.length > MAX) return reply(400, { error: "bad size" });
  let m;
  try { m = JSON.parse(raw); } catch { return reply(400, { error: "bad json" }); }
  const to = String(m?.to || "").trim().toLowerCase();
  const subject = String(m?.subject || "");
  const text = String(m?.text || "");
  if (!EMAIL_RE.test(to) || to.length > 200) return reply(400, { error: "bad recipient" });
  if (!subject.trim() || subject.length > 120 || /[\r\n]/.test(subject)) return reply(400, { error: "bad subject" });
  if (!text.trim() || text.length > 8000) return reply(400, { error: "bad text" });
  try {
    const res = await env.CUSTOMER_MAIL.send({ from: WELCOME_FROM, to, replyTo: REPLY_TO, subject, text });
    return reply(200, { sent: true, message_id: res && res.messageId || null });
  } catch (e) {
    return reply(502, { error: String(e && e.message || e).slice(0, 200), code: e && e.code || null });
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/health") {
      return env.EMAIL && typeof env.EMAIL.send === "function" ? new Response("ok") : new Response("EMAIL binding missing", { status: 503 });
    }
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
    if (path === "/welcome") return welcome(request, env);
    const raw = await request.text();
    if (!raw || raw.length > MAX) return new Response("bad size", { status: 400 });
    const head = raw.split("\r\n\r\n")[0];
    if (!head.includes(`<${FROM}>`)) return new Response("bad sender", { status: 400 });
    try {
      await env.EMAIL.send(new EmailMessage(FROM, TO, raw));
      return new Response("sent");
    } catch (e) {
      // Cloudflare's code only (E_RECIPIENT_NOT_ALLOWED and the like), so no
      // address or message text leaves in an error.
      const code = String(e && e.code || "send failed").replace(/[^A-Za-z0-9_ ]/g, "").slice(0, 60);
      return new Response(code, { status: 502 });
    }
  },
};
