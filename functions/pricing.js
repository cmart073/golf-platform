// FL-99: /pricing with its own title and description in the served HTML.
import { withSeoPage } from './_seo_page_fn.js';

export const onRequestGet = (context) => withSeoPage(context, '/pricing');
