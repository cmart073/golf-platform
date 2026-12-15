// Locks every /api/admin/* route.
// Set the ADMIN_KEY secret in Cloudflare Pages (Settings > Variables and Secrets)
// and the admin UI will ask for it once per browser. Until ADMIN_KEY is set,
// requests pass through unchanged so nothing breaks on deploy.
// Putting Cloudflare Access in front of /admin* and /api/admin/* is the
// stronger option and works alongside this.

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequest(context) {
  const { request, env, next } = context;
  if (!env.ADMIN_KEY) return next();
  const key = request.headers.get('x-admin-key') || '';
  if (!safeEqual(key, env.ADMIN_KEY)) {
    return new Response(JSON.stringify({ error: 'admin_key_required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return next();
}
