// FL-96: /outings with its own title and description in the served HTML.
import { withSeoPage } from './_seo_page_fn.js';

export const onRequestGet = (context) => withSeoPage(context, '/outings');
