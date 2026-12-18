# Running it

## Hosting
- Cloudflare Pages serves the site (React, built by Vite into `dist/`).
- Pages Functions (`functions/`) are the API: `/api/admin/*` for organizers, `/api/public/*` for the home page, login and season pages, `/api/score/*` for scorecards.
- Data is in D1 (see [data-model.md](data-model.md)).

## Deploys
Pushing to `main` on GitHub (cmart073/golf-platform) builds and deploys production automatically. There is no staging step, so run both test suites before every push:
```
npm test
npm run test:e2e
```
Schema changes go to production **before** the code that needs them. Look first, then run:
```
node scripts/migrate.mjs --remote --dry-run
node scripts/migrate.mjs --remote
```
The script keeps a `schema_migrations` table and runs only files not yet recorded, so older `ALTER TABLE` files never run twice. Production needs a one-time `--baseline` (marking the files already applied) before the first plain `--remote` run; until then the script refuses and says so. Anything that deletes or rewrites data needs Chris's OK first.

## The admin lock (Cloudflare Access)
- `/admin` and `/api/admin` are behind a Cloudflare Access application. Access signs people in and adds a signed token to every request.
- The code checks that token too (`functions/api/admin/_middleware.js`), so the admin API stays locked even if the Access policy is edited or someone uses the `*.pages.dev` address. If its settings are missing it refuses everything (fails closed).
- Settings are plain values in `wrangler.toml`: the Access team domain and the application tag(s). Owners can be listed in an `ADMIN_EMAILS` setting. Everyone else sees only the organizations listed for their email.
- When an admin session runs out, the admin pages reload once so Access can sign the person back in.

## Alerts
- Every API error is logged in the Cloudflare dashboard (Workers & Pages, golf-platform, Logs).
- On the live site errors also go to Chris's phone through ntfy. The topic name is set in `wrangler.toml`; don't copy it anywhere else.
- To keep the phone quiet: the same error once per 10 minutes, at most 6 alerts per 10 minutes, preview deploys never alert, scorecard link keys are masked.
- ntfy is for errors only (FL-31). No names, emails, phones or notes ever go to it. Booking, upgrade and Free-start pushes were removed, and so was the LEAD_WEBHOOK_URL post.

## Request emails (FL-31)
- Booking and upgrade requests are always saved in the admin page (Booking requests card).
- When switched on, Chris also gets an email for each one (`functions/_mail.js`). Subjects carry no names ("New booking request", "Upgrade request: Crew"); details are in the body. Only Chris is emailed; the person asking never is.
- It is on (Dec 18, 2026). Pages builds refuse `send_email` bindings, so mail goes through a small separate Worker, `fairways-mail`, reached only by the `MAIL_WORKER` service binding in `wrangler.toml` (it has no workers.dev address and no routes). That Worker holds a `send_email` binding locked to Chris's verified Email Routing destination, so it can't mail anyone else. Sending to a verified destination is free. Its code is in `workers/fairways-mail/worker.js`; it was deployed through the Cloudflare API, not by the Pages build.
- To switch emails off, set `MAIL_ENABLED = "false"` in `wrangler.toml` and push.
- The admin Booking requests card also counts requests older than 24 months that never booked, with a list. Nothing is deleted; real deletes need Chris's yes.

## Approving a booking and the welcome email (FL-55)
- On a paid booking request in the admin, **Approve and set up** opens a short panel (account name, web address, plan, organizer email, nonprofit 20% off, founding $995 for Course Season booked by March 1, 2027). The invoice amount is shown; Chris still sends the invoice himself.
- **Approve** (owner only, `POST /api/admin/leads/:id/approve`) makes the organization with the plan, adds the organizer login, marks the request booked and ties it to the new organization (`leads.org_id`), then emails the customer. A request already tied to an organization is refused, so a second press can't make a second account. Upgrade requests from Free groups are not approved here (change the plan on the group page).
- The welcome is plain text from `welcome@fairwayslive.com` ("Fairways Live"), Reply-To `chris@fairwayslive.com`, to the booking's own address only: sign-in at fairwayslive.com/admin with a one-time code, what happens next, invoice comes from chris@fairwayslive.com. Text is in `functions/_welcome.js`.
- It goes through the `fairways-mail` Worker, path `/welcome`, binding `CUSTOMER_MAIL` (Cloudflare Email Sending, locked to that one sender address). fairwayslive.com was onboarded for Email Sending on Dec 18, 2026; its DNS records (cf-bounce MX/SPF/DKIM, `_dmarc`) are managed by Cloudflare. The account is on Workers Paid ($5/month, already paid), which can send to any address with 3,000 emails a month included, then $0.35 per 1,000.
- If the send fails (or off the live site), the panel says why and offers **Send it from your own mail** (a mailto link with the same text). Booked requests show **Send welcome again**.
- Cloudflare Access: with `CF_ACCESS_TOKEN` (secret; token permission "Access: Organizations, Identity Providers, and Groups: Edit"), `CF_ACCOUNT_ID` and `ACCESS_ORGANIZERS_GROUP_ID` set, the organizer email is added to the Access group "Organizers" automatically. Without them (today) the panel says to add the email to that group by hand.
- Worker deploys go through the Cloudflare API (Workers versions + deployments), not the Pages build. The Worker also answers `GET /health` with "ok".

## Security headers and caching
- Every API answer gets strict headers from `functions/_middleware.js` (no framing, no sniffing, no referrer).
- Pages get theirs from `public/_headers`. Scorecard and admin pages are marked not to be indexed.
- The home page, `sw.js` and `/assets/*` are served `no-cache` so a deploy reaches phones straight away (this fixed the Dec 17 unstyled-site incident).
- API replies are built with the helpers in `functions/_shared.js` (`json`, `err`, `replyWith` for a route-specific `Cache-Control`). Every function must import them; a test fails if a file makes its own copy.

## Rate limits
`functions/_rate_limit.js` keeps counters in D1. It is used on the booking form, Free start, group-code login, upgrade requests, browser error reports and the group scorecard's round and code routes. Hole score saves on both scorecards have no rate limit yet (proposal FL-25). It lets requests through if the table is missing, so a missed migration never takes a form down.

## Free rounds: 72 hours (FL-19)

- A Free round (group plan `group_free`) is kept 72 hours after its last score, or 72 hours after it was started if nobody scored. A multi-day child round follows its parent. Code: `functions/_free_retention.js`.
- As soon as a Free round passes 72 hours, every public page and score link for it answers 410 and shows "This Free round was cleared". Its season table skips it.
- `FREE_RETENTION_ENABLED = "1"` in `wrangler.toml` turns on the real delete (on since Dec 18, 2026). Remove it to go back to test mode (hide and list only).
- The delete rides on traffic: the public leaderboard and Free start run one pass at most every 10 minutes (up to 10 rounds), after the reply. Pages has no cron, and expired rounds are hidden anyway.
- Each pass deletes the round and everything under it (teams, scores, games, bets, sponsors, view counts, audit rows), then any Free group with no rounds that is older than 72 hours (its courses, seasons and organizer logins too). Every statement checks `group_plan = 'group_free'` in SQL, so paid and upgraded groups are never touched. Upgrade a group (change its plan in the admin) before its 72 hours run out to keep it.
- Upgrade requests hold the delete (FL-36). While a Free group has an open upgrade request (lead source `season_upgrade`, status new or contacted), its rounds don't expire and the sweep skips the group, scores included. The hold lasts up to 14 days from the group's first open request in the last 30 days, so repeat requests can't keep data forever. Set the group's plan in the admin to keep it for good; marking the request booked or closed starts the normal 72-hour clock again (from the last score, so an old round clears on the next pass). Leads carry `org_id` from migration 0031; before it nothing is held. Admin home lists held groups, and open upgrade requests sort first in Booking requests with the days left.
- `removed_rounds` keeps the group and round slugs and a hash of the scorer link for 90 days, so an old link can say what happened. No names or scores.
- Admin home (owner) lists Free rounds waiting to be cleared, with a Clear them now button. `GET/POST /api/admin/free-retention`.
- Counts of what was cleared go to the Worker log (Cloudflare dashboard, golf-platform, Logs). ntfy stays errors only (FL-31).
- Backstop: D1 Time Travel can restore the database to any minute in the last 30 days (free).
