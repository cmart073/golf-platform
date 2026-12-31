// The answers for "nothing here": a page that doesn't exist, or one this
// visitor may not know about (FL-91). Both look the same.

export function apiNotFound() {
  return new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// The site's own "page not found". data-missing tells src/main.jsx to show
// it whatever the address is.
export async function pageNotFound(context) {
  const { request, env } = context;
  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
  let html = '<!DOCTYPE html><title>Page not found</title><p>Page not found.</p>';
  try {
    const res = await env.ASSETS.fetch(new URL('/', request.url).toString());
    if (res.ok) {
      html = (await res.text()).replace('<div id="root">', '<div id="root" data-missing>');
      for (const [k, v] of res.headers) if (!/^(content-(length|encoding)|etag|last-modified)$/i.test(k)) headers.set(k, v);
    }
  } catch { /* the plain page above */ }
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(request.method === 'HEAD' ? null : html, { status: 404, headers });
}
