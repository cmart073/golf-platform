// fairways-mail: sends Fairways Live request emails to Chris only.
// Reached only through the golf-platform Pages service binding
// (no workers.dev address, no routes). The send_email binding is locked
// to his verified Email Routing destination, so it can't mail anyone else.
import { EmailMessage } from "cloudflare:email";

const FROM = "alerts@fairwayslive.com";
const TO = "cmart073@gmail.com";
const MAX = 20000;

export default {
  async fetch(request, env) {
    // FL-38: the fairways-ops monitor asks this once a day. Sends nothing.
    if (request.method === "GET" && new URL(request.url).pathname === "/health") {
      return new Response("ok", { headers: { "Cache-Control": "no-store" } });
    }
    if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
    const raw = await request.text();
    if (!raw || raw.length > MAX) return new Response("bad size", { status: 400 });
    const head = raw.split("\r\n\r\n")[0];
    if (!head.includes(`<${FROM}>`)) return new Response("bad sender", { status: 400 });
    try {
      await env.EMAIL.send(new EmailMessage(FROM, TO, raw));
      return new Response("sent");
    } catch (e) {
      return new Response(String(e && e.message || e).slice(0, 200), { status: 502 });
    }
  },
};
