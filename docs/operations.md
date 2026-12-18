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

## Security headers and caching
- Every API answer gets strict headers from `functions/_middleware.js` (no framing, no sniffing, no referrer).
- Pages get theirs from `public/_headers`. Scorecard and admin pages are marked not to be indexed.
- The home page, `sw.js` and `/assets/*` are served `no-cache` so a deploy reaches phones straight away (this fixed the Dec 17 unstyled-site incident).
- API replies are built with the helpers in `functions/_shared.js` (`json`, `err`, `replyWith` for a route-specific `Cache-Control`). Every function must import them; a test fails if a file makes its own copy.
- The public leaderboard and sponsors replies are also kept in Cloudflare's edge cache (`functions/_edge_cache.js`, FL-37): 5 seconds for the leaderboard, 30 for sponsors, keyed by the path only, so a made-up query string can't force a fresh database read. A 404 or 410 is cached for 5 seconds too. Every reply carries `X-Board-Cache: hit`, `miss` or `off`. This works on fairwayslive.com only; on `*.pages.dev` every reply is a miss.

## Outing load (FL-37)

- Measured Dec 18, 2026 on a local copy (`wrangler pages dev`, one machine), never against the live site: `node scripts/load-outing.mjs --setup --minutes 20` with 36 teams scoring a hole every ~4 minutes (plus each scorecard's leaderboard check and context load every 60 s), 60 phones polling the leaderboard every 5 s and one clubhouse TV (leaderboard every 5 s, sponsors every 5 min).
- Result: 16,265 requests in 20 minutes (13.6 a second), no errors. Leaderboard p95 11 ms (max 174 ms), score saves p95 20 ms, scorecard context p95 17 ms. 98% of leaderboard replies came from the edge cache: 249 board builds in 20 minutes, about one every 5 seconds, against 15,360 leaderboard requests. These times leave out the trip over the internet, so phones will see more.
- What an outing costs: about 13.6 requests a second while it runs, so a 4-hour outing of this size is about 200,000 requests. Each board build reads at most about 750 rows at 36 teams on 18 holes (holes, teams, scores, games), so about 2 million rows read for the whole outing. In production each Cloudflare location builds its own copy, so a few locations add a few builds each 5 seconds, not one per phone.
- A month: Workers Paid includes 10 million requests a month (Cloudflare bills about $0.30 per extra million). Eight full outings are about 1.6 million requests, and even 40 are under 8 million, plus the smaller group rounds. D1 reads stay far inside the included reads. Nothing here should cost extra; if bookings grow past about 40 full outings a month, look again.
- The script refuses any address but localhost unless `--i-have-ok` is passed. A production run writes real scores to the live database and sends about 16,000 requests, so it needs Chris's OK and a throwaway test event; delete that event from the admin afterwards. Locally, `--setup` makes a throwaway `zz-load-` group and event (nothing is deleted).
- Check it live after a deploy: ask `curl -sI https://fairwayslive.com/api/public/org/weaverridge/event/red-white-blue/leaderboard` twice within 5 seconds (add `?junk=1` to the second): the second shows `X-Board-Cache: hit`.

## Rate limits
`functions/_rate_limit.js` keeps counters in D1. It is used on the booking form, Free start, group-code login, upgrade requests, browser error reports and the group scorecard's round and code routes. Hole score saves on both scorecards have no rate limit yet (proposal FL-25). It lets requests through if the table is missing, so a missed migration never takes a form down.

## Free rounds: 72 hours (FL-19)

- A Free round (group plan `group_free`) is kept 72 hours after its last score, or 72 hours after it was started if nobody scored. A multi-day child round follows its parent. Code: `functions/_free_retention.js`.
- As soon as a Free round passes 72 hours, every public page and score link for it answers 410 and shows "This Free round was cleared". Its season table skips it.
- `FREE_RETENTION_ENABLED = "1"` in `wrangler.toml` turns on the real delete (on since Dec 18, 2026). Remove it to go back to test mode (hide and list only).
- The delete runs every hour from the `fairways-ops` Worker (up to 50 rounds, see Monitoring below), so a quiet week still clears on time. It also still rides on traffic as a backup: the public leaderboard and Free start run one pass at most every 10 minutes (up to 10 rounds), after the reply. Expired rounds are hidden either way.
- Each pass deletes the round and everything under it (teams, scores, games, bets, sponsors, view counts, audit rows), then any Free group with no rounds that is older than 72 hours (its courses, seasons and organizer logins too). Every statement checks `group_plan = 'group_free'` in SQL, so paid and upgraded groups are never touched. Upgrade a group (change its plan in the admin) before its 72 hours run out to keep it.
- Upgrade requests hold the delete (FL-36). While a Free group has an open upgrade request (lead source `season_upgrade`, status new or contacted), its rounds don't expire and the sweep skips the group, scores included. The hold lasts up to 14 days from the group's first open request in the last 30 days, so repeat requests can't keep data forever. Set the group's plan in the admin to keep it for good; marking the request booked or closed starts the normal 72-hour clock again (from the last score, so an old round clears on the next pass). Leads carry `org_id` from migration 0031; before it nothing is held. Admin home lists held groups, and open upgrade requests sort first in Booking requests with the days left.
- `removed_rounds` keeps the group and round slugs and a hash of the scorer link for 90 days, so an old link can say what happened. No names or scores.
- Admin home (owner) lists Free rounds waiting to be cleared, with a Clear them now button. `GET/POST /api/admin/free-retention`.
- Counts of what was cleared go to the Worker log (Cloudflare dashboard, golf-platform, Logs). ntfy stays errors only (FL-31).
- Backstop: D1 Time Travel can restore the database to any minute in the last 30 days (free).

## Monitoring (FL-38)

- A separate Worker, `fairways-ops` (`workers/fairways-ops/`), runs on cron triggers only. It has no workers.dev address and no routes; its fetch handler answers 404.
- Every 5 minutes it checks three things on `SITE` (fairwayslive.com):
  - **home:** `/` answers 200 with the app shell (`<div id="root">`) and the main `/assets/` script.
  - **board:** `MONITOR_BOARD` (one public paid leaderboard, a var in `workers/fairways-ops/wrangler.toml`) answers 200 JSON with an `event`.
  - **admin:** `/admin` redirects to Cloudflare Access (`*.cloudflareaccess.com`). The redirect is never followed, and no cookie or token is sent.
- Every hour at :07 it runs the Free 72-hour sweep (same code as the site, `functions/_free_retention.js`, up to 50 rounds). `FREE_RETENTION_ENABLED` in its wrangler.toml must match the site's.
- Every day at 5:17 AM CT it asks `fairways-mail` for `GET /health` (sends nothing).
- Alerts: a check that fails twice in a row pushes ONE ntfy alert to the same topic as the site ("Fairways Live: home page down"), and one "back up" push when it recovers. A single blip pushes nothing. Two cases push on the first failure: `/admin` answering without the Access sign-in (urgent), and the daily mail check. Pushes carry the check name and a short reason (for example "HTTP 502" or "timeout"): no addresses, names, tokens or page text.
- State: D1 table `monitor_state` (migration 0032), one row per check (`home`, `board`, `admin`, `sweep`, `mail`) with status, failures in a row, last good and bad times and a short reason. The ops watch routine reads `SELECT * FROM monitor_state` with the D1 tool instead of fetching the site. Before the migration runs, the Worker keeps state in memory and still alerts.
- Deploy: run the migration (`node scripts/migrate.mjs --remote --dry-run`, then without `--dry-run`), deploy `fairways-mail` (for `/health`), then `fairways-ops`. From `workers/fairways-ops`, `npx wrangler deploy`; or `npx wrangler deploy --dry-run --outdir ../../dist-ops` and upload `dist-ops/worker.js` with its bindings and crons through the Cloudflare API (the Worker imports site code, so upload the bundle, not the source file).
- To silence it: comment out the cron in `workers/fairways-ops/wrangler.toml` and redeploy, or remove the Worker's triggers in the dashboard. To point the board check elsewhere, change `MONITOR_BOARD` and redeploy.
- To test an alert without breaking the site: deploy once with `MONITOR_BOARD` set to a made-up path; ten minutes later one "board down" push arrives. Set it back and the next run sends "back up". Chris gets both pushes, so say so first.
- Optional, not set up: checking the Email Routing rule for chris@fairwayslive.com needs an API token with Email Routing Read as a `CF_API_TOKEN` secret. Without it the daily check covers only the mail Worker.
- Cost: free. Cron triggers and these requests (about 8,640 runs a month, 3 small requests each) are inside the Workers plan's included amounts.
