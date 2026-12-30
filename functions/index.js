// The home page. On the owner's own host the bare address opens the owner
// area instead (FL-91), where Access asks for the sign-in.
import { isOwnerHost, OWNER_PATH } from './_areas.js';

export function onRequest(context) {
  const url = new URL(context.request.url);
  if (isOwnerHost(url.hostname)) {
    return new Response(null, { status: 302, headers: { Location: OWNER_PATH, 'Cache-Control': 'no-store' } });
  }
  return context.next();
}
