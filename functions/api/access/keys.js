// GET /api/access/keys — public key Access uses to check our External
// Evaluation answers. Only the public half is served. See functions/_access_eval.js.
import { getOwnKeys } from '../../_access_eval.js';

export async function onRequestGet({ env }) {
  const { publicJwk } = await getOwnKeys(env.DB);
  return new Response(JSON.stringify({ keys: [publicJwk] }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
}
