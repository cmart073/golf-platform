// FL-27 / FL-28: Terms and Privacy text, the agreement line, and the
// terms version quoted in request emails.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TERMS_VERSION, termsLine } from '../functions/_terms.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
let passed = 0;
function t(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

const legal = read('src/pages/Legal.jsx');

t('no blanks left from the draft', () => {
  assert.doesNotMatch(legal, /\[(legal name|county|15|14|50)\]/i);
  assert.doesNotMatch(legal, /\[FL-\d+/);
});

t('the operator is named in sections 1 of both pages and the brand everywhere else', () => {
  assert.match(legal, /const OPERATOR = 'Chris Martin';/);
  const uses = legal.match(/\{OPERATOR\}/g) || [];
  assert.ok(uses.length >= 2 && uses.length <= 6, `OPERATOR used ${uses.length} times`);
  assert.match(legal, /Fairways Live \(fairwayslive\.com\) is a business name used by \{OPERATOR\}/);
  // The legal name stays out of all other site text.
  const files = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(jsx?|css|html)$/.test(n)) files.push(p);
    }
  })(join(root, 'src'));
  const hits = files.filter(f => !f.endsWith('Legal.jsx') && /Chris Martin/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});

t('disputes go to Peoria County courts, and nowhere else says Peoria', () => {
  assert.match(legal, /const VENUE_COUNTY = 'Peoria';/);
  assert.match(legal, /courts for \{VENUE_COUNTY\} County, Illinois/);
  assert.match(legal, /Illinois law governs these terms\./);
  for (const f of ['src/pages/Landing.jsx', 'src/pages/Outings.jsx', 'src/pages/Book.jsx', 'src/lib/booking.js', 'index.html']) assert.doesNotMatch(read(f), /Peoria/);
});

t('protections are in place', () => {
  assert.match(legal, /limited to the greater of what you paid us in the 12 months before the claim or \$100/);
  assert.match(legal, /That refund is your only remedy for an outage or a scoring error\./);
  assert.match(legal, /does not accept, hold, transfer, collect or pay out wagers, entry fees, prize money or donations/);
  assert.match(legal, /you will defend us and cover our reasonable losses and costs/);
  assert.match(legal, /provided "as is" and "as available"/);
  assert.match(legal, /Golf carries physical risk\./);
  assert.match(legal, /within one year after the claim arises/);
  assert.match(legal, /we may transfer them to a business we form, such as an LLC/);
  assert.match(legal, /className="legal-caps"/);
});

t('money terms: 15 days, 14 days, 50%', () => {
  assert.match(legal, /Invoices are due within 15 days/);
  assert.match(legal, /cancel 14 or more days before the event for a full refund\. Inside 14 days, we'll move your plan to a new date within 12 months, once, or refund 50%\./);
});

t('privacy lists the providers the code uses', () => {
  for (const name of ['Cloudflare', '<strong>Google:</strong>', 'GolfCourseAPI', 'OpenStreetMap']) assert.ok(legal.includes(name), name);
  assert.doesNotMatch(legal, /ntfy/i);
  // FL-92: the fonts come from our own site, so Google sees no visitor.
  assert.doesNotMatch(legal, /Google Fonts/);
  for (const f of ['index.html', 'public/sw.js', 'src/index.css', 'src/fonts/fonts.css']) assert.doesNotMatch(read(f), /fonts\.(googleapis|gstatic)\.com/, f);
  assert.match(legal, /the player names \(up to four\)/);
  assert.match(legal, /We don't put names, emails or phone numbers in them on purpose, but a page's address can contain a group or event name, and a crash report from a browser can quote something from the page/);
  assert.doesNotMatch(legal, /alerts never include/);
  assert.match(legal, /Error alert emails stay in our mailbox until we delete them/);
  assert.match(legal, /up to 24 months after our last contact, unless you become a customer/);
});

t('the page date and request emails use one terms version', () => {
  assert.match(legal, /import \{ TERMS_VERSION \} from '\.\.\/\.\.\/functions\/_terms\.js';/);
  assert.match(legal, /const LAST_UPDATED = TERMS_VERSION;/);
  assert.match(TERMS_VERSION, /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/);
  assert.ok(termsLine().includes(TERMS_VERSION));
  assert.match(read('functions/api/public/lead.js'), /\['', termsLine\(\)\]/);
  assert.match(read('functions/api/public/org/[orgSlug]/upgrade-request.js'), /\['', termsLine\(\)\]/);
});

t('agree line beside every form that sends or saves for a person', () => {
  assert.match(read('src/components/UpgradeRequest.jsx'), /<AgreeLine /);
  assert.match(read('src/pages/RosterFill.jsx'), /<AgreeLine /);
  assert.match(read('src/components/DayOfCard.jsx'), /<AgreeLine /);
  assert.match(read('src/components/FreeStart.jsx'), /<AgreeLine /);
  assert.match(read('src/pages/Book.jsx'), /<AgreeLine /);
  assert.match(read('src/pages/EventWizard.jsx'), /<AgreeLine /);
});

t('Terms and Privacy links on scorer, leaderboard, TV and results pages', () => {
  assert.match(read('src/components/LegalLinks.jsx'), /href="\/terms">Terms<\/a> · <a href="\/privacy">Privacy/);
  for (const f of ['src/components/PoweredBy.jsx', 'src/pages/ResultsRecap.jsx', 'src/pages/ScoreEntry.jsx', 'src/pages/MatchScorer.jsx']) {
    assert.match(read(f), /<LegalLinks \/>/, f);
  }
  assert.match(read('src/pages/TVMode.jsx'), /fairwayslive\.com\/terms/);
});

console.log(`\n${passed} passed`);
