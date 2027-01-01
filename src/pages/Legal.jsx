import React, { Children, cloneElement } from 'react';
import SiteFrame from '../components/SiteFrame.jsx';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { Link } from 'react-router-dom';
import { TERMS_VERSION } from '../../functions/_terms.js';
import { usePageTitle } from '../lib/usePageTitle.js';

// FL-27 Terms and Privacy. Not reviewed by a lawyer yet (Chris's call, Dec 18
// 2026: no paid review or business filing until Fairways Live has traction).
// Revisit with an Illinois lawyer at the first paying client or when an LLC
// is formed. Update the date whenever the text changes; request emails
// quote it as the version the person agreed to. Change the date in
// functions/_terms.js.
const LAST_UPDATED = TERMS_VERSION;
// The person behind the business name. Fairways Live is the brand
// everywhere else; the legal name appears only where the law expects it
// (who the agreement is with). Swap for the LLC once one exists.
const OPERATOR = 'Chris Martin';
const VENUE_COUNTY = 'Peoria';

// FL-99: the new look and a list of the sections. The text itself is what it
// was, word for word: each h2 only gets an id so the list can jump to it.
function LegalShell({ title, children }) {
  const parts = Children.toArray(children).map((c) => (c.type === 'h2' ? cloneElement(c, { id: `s${parseInt(c.props.children, 10)}` }) : c));
  const heads = parts.filter((c) => c.type === 'h2');
  return (
    <SiteFrame>
      <section className="s-sec">
        <div className="s-in s-legal">
          <header className="s-head"><h1>{title}</h1><p className="s-fine">Last updated {LAST_UPDATED}</p></header>
          <nav aria-label="Sections"><ol>{heads.map((h) => <li key={h.props.id}><a href={`#${h.props.id}`}>{h.props.children}</a></li>)}</ol></nav>
          <div className="s-text">{parts}</div>
        </div>
      </section>
    </SiteFrame>
  );
}

export function Privacy() {
  usePageTitle('Privacy Policy');
  return (
    <LegalShell title="Privacy policy">
      <h2>1. Who we are</h2>
      <p>Fairways Live (fairwayslive.com) is a business name used by {OPERATOR}, an individual in Illinois ("Fairways Live", "we", "us"). This policy explains what we collect when you use Fairways Live, what we do with it and how long we keep it.</p>

      <h2>2. What we collect</h2>
      <ul>
        <li><strong>Organizers:</strong> your email address when you sign in, and the event details you enter: organization, course, teams, player names, handicaps, tee times, starting holes, sponsors and settings. We keep a log of changes made in the organizer pages and who made them.</li>
        <li><strong>Players:</strong> the scores, game picks and points entered on a scorecard or team link. Players don't create accounts.</li>
        <li><strong>Free rounds:</strong> the player names (up to four), group name, course name, pars and scores. If you get a group code, we keep only a one-way fingerprint of it, never the code itself. Your phone keeps a copy of your round's link so you can get back to it.</li>
        <li><strong>Booking and upgrade requests:</strong> your name, email, phone, organization, event details and notes, and, if you came from another event's leaderboard, which event's link brought you.</li>
        <li><strong>Technical data:</strong> our hosting provider, Cloudflare, processes standard request data such as IP addresses to deliver and protect the service. To stop abuse, we keep a one-way fingerprint of your IP address for a short time, never the address itself. If a page crashes, your browser sends us the error and the page it happened on, with scorecard link keys removed. We count how often leaderboard, TV and scoring pages are opened, as a number per event and day, with no IP address or device ID.</li>
        <li><strong>Location:</strong> if you allow it, the organizer setup screen uses your device location once to suggest nearby courses. It isn't stored.</li>
      </ul>

      <h2>3. How we use it</h2>
      <p>We use this information to run events, show leaderboards and results, keep scorecards working, answer requests, prevent abuse and fix problems. We don't sell personal information, share it for advertising or use it to build profiles.</p>

      <h2>4. What is public</h2>
      <p>Leaderboards, TV screens, results pages and season pages are public web pages. Anyone with the link can see team names, player names as the organizer chooses to show them, and scores. Organizers can hide a leaderboard at any time, or show first name and last initial instead of full names. Free rounds always show first name and last initial. Results, season and Free round pages ask search engines not to list them.</p>
      <p>Organizers confirm they have each player's OK, and a parent's for players under 18, before adding them. A player or parent can ask us to shorten or remove a name by emailing <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>, and we will.</p>

      <h2>5. Who we share it with</h2>
      <p>We share information only with providers that help us run Fairways Live, and only what they need:</p>
      <ul>
        <li><strong>Cloudflare:</strong> hosting, database, security, organizer sign-in, and delivering request emails and error alerts to our own mailbox.</li>
        <li><strong>Google:</strong> hosts our email, so booking and upgrade requests and error alerts we email ourselves are stored there. Error alerts say which page failed and what kind of error it was. We don't put names, emails or phone numbers in them on purpose, but a page's address can contain a group or event name, and a crash report from a browser can quote something from the page. We remove the keys of scorecard links.</li>
        <li><strong>GolfCourseAPI and OpenStreetMap:</strong> receive course names and locations when an organizer looks up a course, never player information.</li>
      </ul>
      <p>We may also share information if the law requires it, to protect people's safety or our rights, or as part of moving the business to a company we form or a buyer, who must keep this policy's promises.</p>

      <h2>6. Cookies and storage</h2>
      <p>We use no advertising or tracking cookies. Cloudflare sets cookies needed for security and organizer sign-in. Your browser stores your saved Free round so you can reopen it, and small notes such as whether you closed an announcement or already opened a page this hour. We may count visits with Cloudflare Web Analytics, which uses no cookies and doesn't follow you to other sites.</p>

      <h2>7. How long we keep it</h2>
      <ul>
        <li><strong>Free rounds:</strong> Free rounds are deleted 72 hours after the last score, and an empty Free group with them, unless the group has asked to upgrade (then they are kept up to 14 more days while we set it up). A Free round with no scores is deleted 72 hours after it was started. Upgrading to a paid plan keeps the group's rounds. When a paid group moves to Free, the rounds from before the move are kept 30 more days. After a delete we keep only a note that the round existed, with no names or scores, for 90 days so an old link can say it was cleared.</li>
        <li><strong>Organizer events, teams and scores:</strong> while the organization uses Fairways Live, so organizers can view and export results, or until the organizer asks us to delete them.</li>
        <li><strong>Booking and upgrade requests:</strong> up to 24 months after our last contact, unless you become a customer.</li>
        <li><strong>Abuse-prevention fingerprints:</strong> a short time, usually less than a day.</li>
        <li><strong>Error reports:</strong> a few days in our database. Error alert emails stay in our mailbox until we delete them.</li>
      </ul>
      <p>When you ask us to delete an event, a Free round or a request, we delete it within 30 days.</p>

      <h2>8. Children</h2>
      <p>Fairways Live isn't meant for children to use on their own, and we don't knowingly collect information from children under 13, other than a name an organizer enters with a parent's permission. A parent or guardian can ask us to remove a child's name at <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>, and we will.</p>

      <h2>9. Your choices</h2>
      <p>You can ask us to show, correct or delete information about you by emailing <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>. We answer within 30 days. If your organizer entered your name, we may check with them first. Depending on where you live, you may have more rights under your state's privacy law, and we'll honor them.</p>

      <h2>10. Security</h2>
      <p>Organizer pages are behind Cloudflare Access sign-in, scorecard links are long random keys, and data travels encrypted. No system is perfectly secure. If a breach affects your information, we'll tell you as the law requires.</p>

      <h2>11. Changes and contact</h2>
      <p>We'll post any change on this page with a new date and, for a significant change, tell organizers on paid plans by email. Questions or requests: <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
    </LegalShell>
  );
}

export function Terms() {
  usePageTitle('Terms of Service');
  return (
    <LegalShell title="Terms of service">
      <h2>1. Who we are and these terms</h2>
      <p>Fairways Live (fairwayslive.com) is a business name used by {OPERATOR}, an individual in Illinois ("Fairways Live", "we", "us"). These terms are an agreement between you and us. They apply to anyone who uses Fairways Live: organizers who run events, golfers who use a scorecard or team link, groups who start a Free round, and anyone who views a leaderboard or results page.</p>
      <p>By creating an event, starting a round or using a scorecard, you agree to these terms. The same goes for sending a booking or upgrade request, filling in a roster link or signing in as an organizer. You also agree to our <Link to="/privacy">Privacy policy</Link>. If you use Fairways Live for a club, charity, course or company, you agree for that organization and confirm you can. If you don't agree, don't use Fairways Live.</p>

      <h2>2. Who can use it</h2>
      <p>You must be 18 or older to organize an event, start a Free round or send a request. Players under 18 may take part only in an event whose organizer has a parent's or guardian's permission for them to appear on its leaderboard.</p>

      <h2>3. Links and sign-in</h2>
      <p>Scorecard, team and group links work like keys: anyone with a link can enter scores for that team or group. Share them only with the people who should score, and ask us for a new link if one is shared by mistake. Organizer sign-in is for you and the people you add. You are responsible for what is done through your links and sign-ins.</p>

      <h2>4. Organizer responsibilities</h2>
      <p>The organizer is responsible for the event and everything about it, including its rules, handicaps, pairings, results, prizes, contests and any money collected. In particular, the organizer:</p>
      <ul>
        <li>checks final results before announcing winners or awarding prizes;</li>
        <li>has permission to enter each player's name and show it on a public leaderboard. When you add players, you confirm that each player has agreed to appear by name on a public leaderboard, and that a parent or guardian has agreed for any player under 18. If you don't have that OK, show first name and last initial or hide the board;</li>
        <li>owns or has permission to use every sponsor name, logo and link added to an event;</li>
        <li>holds any license or permit the event needs, such as a raffle license, and buys any prize insurance, such as hole-in-one coverage;</li>
        <li>runs the event safely, with the course, and follows the laws that apply where it is played.</li>
      </ul>
      <p>Golf carries physical risk. The organizer, the course and the players, not Fairways Live, are responsible for safety on the course, carts, weather decisions and anyone's injury or property, including when we help on site.</p>

      <h2>5. Side games, money and prizes</h2>
      <p>Fairways Live keeps score and shows points for side games such as skins, wolf, nassau and presses. Any amounts shown, including a points tally, are a record entered by the players or organizer. Fairways Live does not accept, hold, transfer, collect or pay out wagers, entry fees, prize money or donations, and is not a party to any arrangement between players. Don't use Fairways Live to organize or settle gambling where it is illegal. We may switch off side-game or points tally features for any event or account.</p>

      <h2>6. Plans, invoices and payment</h2>
      <p>Prices and what each plan includes are on our website or your order. Paid plans are billed by invoice, and your order is under these terms. Invoices are due within 15 days unless the invoice says otherwise, and an outing's invoice must be paid before the event day unless we agree otherwise in writing. We may pause paid features, or decline to run an event, while an invoice is unpaid, after telling you. Prices don't include taxes, which you pay where they apply. The founding Course Season rate applies to orders placed by the date shown on our website. Free and group plans can be changed or ended by us at any time.</p>

      <h2>7. Cancellations, weather and refunds</h2>
      <ul>
        <li><strong>Outing plans:</strong> cancel 14 or more days before the event for a full refund. Inside 14 days, we'll move your plan to a new date within 12 months, once, or refund 50%.</li>
        <li><strong>Weather:</strong> if the round is cancelled for weather, we'll move your plan to a new date within 12 months at no charge, once.</li>
        <li><strong>On-site plans:</strong> travel area and arrival time are confirmed in writing when you book. If we cannot attend for reasons on our side, we refund the on-site part of the price.</li>
        <li><strong>Course Season:</strong> non-refundable after the first event of the season, except as stated in section 8.</li>
        <li><strong>Group plans:</strong> non-refundable after the first round is scored on the plan.</li>
      </ul>

      <h2>8. Event-day service</h2>
      <p>We work to keep scoring available during events, and scorecards save scores on the phone when signal drops. The service can still fail because of the internet, phones, mobile coverage or providers we rely on. Organizers should keep a paper scorecard or another backup for any event where results matter. If Fairways Live is unavailable for a material part of a paid event because of a problem on our side, and you tell us within 7 days, we'll refund what you paid for that event. That refund is your only remedy for an outage or a scoring error.</p>

      <h2>9. Your content</h2>
      <p>You keep ownership of what you add: names, scores, team names, logos, links and notes. You give us permission to store, copy, display and share it as needed to run Fairways Live, including on public leaderboards, TV screens, results pages and embeds on organizers' sites. Players who join an event or start a round agree that their name may be shown as the organizer, or the Free round rules, choose. We may remove content that breaks these terms or that someone reasonably asks us to take down. You can ask us to delete an event at any time (see the Privacy policy).</p>

      <h2>10. Acceptable use</h2>
      <p>Don't use Fairways Live to: break the law; enter content that is unlawful, hateful, harassing or that you don't have the right to share; enter false scores to deceive others; copy, scrape or resell the service or its course data; probe, overload or get around its security or limits; or send spam through any sign-up or roster link.</p>

      <h2>11. Free rounds</h2>
      <p>Free rounds are for trying Fairways Live. Free rounds and their scores are deleted 72 hours after the last score unless the group upgrades. When a paid group moves to Free, the rounds from before the move are deleted after 30 days. A deleted round can't be brought back. We may limit or end Free rounds at any time.</p>

      <h2>12. Other services</h2>
      <p>Fairways Live runs on providers including Cloudflare (hosting and security) and uses course information from GolfCourseAPI and OpenStreetMap. Course information can be incomplete or wrong, so check pars and hole handicaps before play. Map data is © OpenStreetMap contributors.</p>

      <h2>13. Disclaimers</h2>
      <p className="legal-caps">Fairways Live is provided "as is" and "as available". To the fullest extent the law allows, we disclaim all warranties, express or implied, including merchantability, fitness for a particular purpose and non-infringement. We don't promise that the service will be uninterrupted or error-free, or that scores, standings, handicaps, game results, points or course data will be accurate. Results are only as good as the scores entered.</p>

      <h2>14. Limit of liability</h2>
      <p className="legal-caps">To the fullest extent the law allows, Fairways Live and {OPERATOR} will not be liable for any indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, donations, sponsorships, prizes, wagers or data, even if told they were possible. Our total liability for all claims about Fairways Live is limited to the greater of what you paid us in the 12 months before the claim or $100.</p>
      <p>These limits apply to every kind of claim, whether in contract, negligence or otherwise. They don't limit liability for gross negligence, willful misconduct or anything else the law doesn't allow us to limit.</p>

      <h2>15. Your responsibility to us</h2>
      <p>If someone makes a claim against Fairways Live or {OPERATOR} because of your event, your content, your prizes, contests or side games, or your breach of these terms, you will defend us and cover our reasonable losses and costs, including reasonable legal fees.</p>

      <h2>16. Suspension and ending</h2>
      <p>You can stop using Fairways Live at any time. We may suspend or end access for anyone who breaks these terms, puts others at risk or doesn't pay. Sections 4, 5, 9 and 13 to 19 continue after use ends.</p>

      <h2>17. Changes</h2>
      <p>We may update these terms. The date at the top shows the latest version, and using Fairways Live after a change means you accept it. For paid plans, we'll tell you by email at least 14 days before a change that reduces your rights takes effect, and the terms in place when you booked an event apply to that event.</p>

      <h2>18. Law and disputes</h2>
      <p>Illinois law governs these terms. Before filing a claim, please email us and give us 30 days to try to fix it. Any lawsuit must be brought in the state or federal courts for {VENUE_COUNTY} County, Illinois, though either side may use small claims court. Claims must be brought individually, not as part of a class or group action, and within one year after the claim arises.</p>

      <h2>19. General</h2>
      <p>These terms and your order or invoice are the whole agreement between us; if they conflict, the order or invoice wins for price and what's included. If a part of these terms can't be enforced, the rest still applies. Not enforcing a part right away doesn't waive it. Neither side is responsible for delays caused by events outside its reasonable control, such as weather, outages of internet or hosting providers, or emergencies. You can't transfer these terms without our OK; we may transfer them to a business we form, such as an LLC, or to a buyer of Fairways Live.</p>

      <h2>20. Contact</h2>
      <p>Questions? Email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
    </LegalShell>
  );
}
