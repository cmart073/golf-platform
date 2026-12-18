// POST /api/access/evaluate — Cloudflare Access External Evaluation for the
// "Organizers" policy. See functions/_access_eval.js.
import { evaluate } from '../../_access_eval.js';

export async function onRequestPost({ request, env }) {
  let body = null;
  try { body = await request.json(); } catch { body = null; }
  const { status, body: out } = await evaluate(env.DB, env, body);
  return new Response(JSON.stringify(out), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
