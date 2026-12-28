var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
import { EmailMessage } from "cloudflare:email";

// address.js
var TO = "chris@fairwayslive.com";

// worker.js
var FROM = "alerts@fairwayslive.com";
var MAX = 2e4;
var WELCOME_FROM = { email: "welcome@fairwayslive.com", name: "Fairways Live" };
var REPLY_TO = "chris@fairwayslive.com";
var EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i;
function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
__name(reply, "reply");
async function welcome(request, env) {
  if (!env.CUSTOMER_MAIL) return reply(503, { error: "customer mail not set up" });
  const raw = await request.text();
  if (!raw || raw.length > MAX) return reply(400, { error: "bad size" });
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return reply(400, { error: "bad json" });
  }
  const to = String(m?.to || "").trim().toLowerCase();
  const subject = String(m?.subject || "");
  const text = String(m?.text || "");
  if (!EMAIL_RE.test(to) || to.length > 200) return reply(400, { error: "bad recipient" });
  if (!subject.trim() || subject.length > 120 || /[\r\n]/.test(subject)) return reply(400, { error: "bad subject" });
  if (!text.trim() || text.length > 8e3) return reply(400, { error: "bad text" });
  try {
    const res = await env.CUSTOMER_MAIL.send({ from: WELCOME_FROM, to, replyTo: REPLY_TO, subject, text });
    return reply(200, { sent: true, message_id: res && res.messageId || null });
  } catch (e) {
    return reply(502, { error: String(e && e.message || e).slice(0, 200), code: e && e.code || null });
  }
}
__name(welcome, "welcome");
var worker_default = {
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
      const code = String(e && e.code || "send failed").replace(/[^A-Za-z0-9_ ]/g, "").slice(0, 60);
      return new Response(code, { status: 502 });
    }
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
