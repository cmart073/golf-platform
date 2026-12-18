// FL-27: the version of the Terms and Privacy policy now on the site.
// src/pages/Legal.jsx shows this date as "Last updated", and request emails
// quote it, so Chris has a record of which version a customer agreed to when
// they sent a booking or upgrade request. Change it whenever the legal text
// changes (tests/legal.test.mjs checks the two stay together).
export const TERMS_VERSION = 'December 18, 2026';

export function termsLine(version = TERMS_VERSION) {
  return `Sent after seeing "By continuing you agree to the Terms and Privacy policy" (version dated ${version}).`;
}
