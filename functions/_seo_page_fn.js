// FL-71: puts a search page's own title, description and canonical link into
// the served index.html, so the page reads right before any script runs.
import { SEO_PAGES } from './_seo_pages.js';

export async function withSeoPage(context, path) {
  const page = SEO_PAGES[path];
  const res = await context.next();
  const type = res.headers.get('Content-Type') || '';
  if (!page || !res.ok || !type.includes('text/html')) return res;
  const url = `https://fairwayslive.com${path}`;
  const title = `${page.title} · Fairways Live`;
  const set = (attr, value) => ({ element(el) { el.setAttribute(attr, value); } });
  return new HTMLRewriter()
    .on('title', { element(el) { el.setInnerContent(title); } })
    .on('meta[name="description"]', set('content', page.description))
    .on('meta[property="og:title"]', set('content', title))
    .on('meta[property="og:description"]', set('content', page.description))
    .on('meta[property="og:url"]', set('content', url))
    .on('link[rel="canonical"]', set('href', url))
    .transform(res);
}
