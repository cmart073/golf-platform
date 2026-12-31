// FL-94: the free round's own address, in one place. Everything on the site
// that says "start a free round" uses these.
export const START_PATH = '/start';
// From a finished Free scorecard: the names come back from this phone.
export const START_AGAIN = `${START_PATH}?again=1`;

// The form used to sit on the home page as /?plan=free#book. Ads, texts and
// shared boards still carry that address, so the home page sends it on.
// Answers the new address, or null when the link isn't for a free round.
// Anything else in the link (again=1, utm tags) stays with it.
export function startFromOldLink(search) {
  const params = new URLSearchParams(search || '');
  if (params.get('plan') !== 'free') return null;
  params.delete('plan');
  const rest = params.toString();
  return rest ? `${START_PATH}?${rest}` : START_PATH;
}

// FL-96: the booking page's address, in one place.
export const BOOK_PATH = '/book';
export const bookLink = (plan) => `${BOOK_PATH}?plan=${plan}`;

// The sections that used to be on the home page, now pages. Season pages, old
// posts and bookmarks still point at them. utm tags and the like come along;
// the plan was for the form.
const MOVED = { '#groups': '/golf-groups', '#faq': '/golf-groups', '#trips': '/golf-trips', '#pricing': '/pricing', '#how': '/sample' };
export function movedSection(hash, search = '') {
  if (!Object.hasOwn(MOVED, hash || '')) return null;
  const params = new URLSearchParams(search);
  params.delete('plan');
  const rest = params.toString();
  return rest ? `${MOVED[hash]}?${rest}` : MOVED[hash];
}

// The booking form used to sit on the home page as /?plan=outing#book. Those
// links, and a bare /#book, go to the booking page with the rest kept.
// /?plan=crew#groups is a link to the plans, not to the form.
export function bookFromOldLink(search, hash, known) {
  const params = new URLSearchParams(search || '');
  const named = known.includes(params.get('plan'));
  if (hash ? hash !== '#book' : !named) return null;
  const rest = params.toString();
  return rest ? `${BOOK_PATH}?${rest}` : BOOK_PATH;
}
