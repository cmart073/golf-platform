// The customer area's pages: the site's own app, which draws every address
// under /manage. The gate in _middleware.js has let the visitor in.
import { pageNotFound } from '../_not_found.js';

export async function onRequest(context) {
  if (!['GET', 'HEAD'].includes(context.request.method)) return pageNotFound(context);
  return context.env.ASSETS.fetch(new URL('/', context.request.url).toString());
}
