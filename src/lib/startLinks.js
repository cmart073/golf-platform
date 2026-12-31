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
