// The owner area's pages and files. It is an app of its own (src/owner,
// vite.owner.config.js) built into dist/owner, so its code only ever goes
// to someone the gate in _middleware.js has let in.
import { OWNER_PATH } from '../_areas.js';
import { pageNotFound } from '../_not_found.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (!['GET', 'HEAD'].includes(request.method)) return pageNotFound(context);
  const { pathname, origin } = new URL(request.url);
  if (pathname.startsWith(`${OWNER_PATH}/assets/`)) {
    const file = await env.ASSETS.fetch(origin + pathname);
    // A file from an older version: say so, never the page in its place.
    return /text\/html/.test(file.headers.get('Content-Type') || '') ? new Response('Not found', { status: 404 }) : file;
  }
  const page = await env.ASSETS.fetch(`${origin}${OWNER_PATH}/`);
  const out = new Response(page.body, page);
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  out.headers.set('X-Frame-Options', 'DENY');
  return out;
}
