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
Before a release that changes screens, also run the browser smoke test (`npm run test:smoke`, local only; see local-dev.md).

Schema changes go to production **before** the code that needs them. Look first, then run:
```
node scripts/migrate.mjs --remote --dry-run
node scripts/migrate.mjs --remote
```
The script keeps a `schema_migrations` table and runs only files not yet recorded, so older `ALTER TABLE` files never run twice. A database that has tables but no record needs a one-time `--baseline` (marking the files already applied) before the first plain `--remote` run; until then the script refuses and says so. Production has had its baseline since FL-24 (Dec 18, 2026). Anything that deletes or rewrites data needs Chris's OK first.

### Offline scoring (FL-84): release and undo
Release it when no round is live, in this order:
1. The table first. `node scripts/migrate.mjs --remote --dry-run` must list only `0039_score_stamps.sql`. Then run it without `--dry-run`. If the table is made another way, also record the file in `schema_migrations`.
2. Then the code, as one commit on `main` with its own message. The test branch's messages start with `[CF-Pages-Skip]`, which stops Cloudflare from building, so don't fast-forward the branch.
3. Check: the Cloudflare build and the browser test on `main` are green, a scorecard answer has an `X-Server-Time` header, and one made-up round saves and shows. `fairways-ops` needs no redeploy.

**To undo it, put back the phone part only. Never use Cloudflare's Rollback button or revert the whole commit.** The new page sends only the boxes that changed. The server from before reads the others as "clear these", so one player's save would wipe the rest of the hole on every phone that still has the new page.
```
REL=<the release commit>
git checkout 31ceb92 -- src public tests index.html package.json playwright.config.mjs
git checkout $REL -- tests/free-retention.test.mjs
git diff --name-only --diff-filter=A 31ceb92 $REL -- src public tests | xargs git rm -f
npm test && npm run build
```
Commit that with its own message and push. (If other work has gone live since, undo only the FL-84 files by hand.) Keep `functions/` and the table: this server takes saves from the old and the new page. Scores still waiting on a phone stay there but can't be sent by the old page, and its "tap to retry" deletes refused ones. So while a round is live, fix forward instead.

## The admin lock (Cloudflare Access)
- `/admin` and `/api/admin` are behind a Cloudflare Access application. Access signs people in and adds a signed token to every request.
- The code checks that token too (`functions/api/admin/_middleware.js`), so the admin API stays locked even if the Access policy is edited or someone uses the `*.pages.dev` address. If its settings are missing it refuses everything (fails closed).
- Settings are plain values in `wrangler.toml`: the Access team domain and the application tag(s). Owners are listed in the `OWNER_EMAILS` secret (below). Everyone else sees only the organizations listed for their email.
- When an admin session runs out, the admin pages reload once so Access can sign the person back in.
- Organizer sign-in is automatic (FL-55b). The Access policy "Organizers" on the fairwayslive.com app has an External Evaluation rule: after someone signs in with the one-time PIN, Access asks `https://fairwayslive.com/api/access/evaluate` whether that email may in. The site says yes only when the email is in `org_members` for some organization (or is an owner in `admin_users`), and signs its answer with a key it keeps in D1 (`access_eval_keys`; the public half is at `/api/access/keys`). So Approve, which adds the org member, is all it takes, and removing a member takes their access away at their next sign-in. No API token is stored in the site. Chris's own "ME" policy and the emails listed in "Organizers" still work on their own. To switch it off, remove the External Evaluation rule from the Organizers policy in Zero Trust.

## Who is owner (FL-43)

- The owner sees every organization and every owner-only screen. Owners are the emails in the `OWNER_EMAILS` secret on the Pages project, plus anyone with an `admin_users` row whose role is `owner`. The same list lets an owner through the Access "Organizers" check. (`ADMIN_EMAILS` is the older name, read only when `OWNER_EMAILS` is unset; don't put it back in `wrangler.toml`.)
- Chris is owner through his `admin_users` owner row. `OWNER_EMAILS` is optional: set it (Production and Preview, because previews use the live database) only if that row is ever missing, with the email he signs in to Access with.
- Nobody becomes owner by being first in on the live site or a preview, list or no list (FL-85). With no owner list and no owner row, the admin answers 403 "Owner not set up" to everyone except organizers, who still see their own organizations.
- Add a second owner: edit the secret to a comma list (`a@x.com, b@y.com`) in Workers & Pages, golf-platform, Settings, Variables and Secrets, for both environments, then redeploy. That email also has to be allowed by the Access policy.
- Only on this computer (`localhost`), on a brand new database with no organizers, is the first person in made owner, so local dev can get in.

## Secrets (FL-85)
The repo is public. Anything private is a Cloudflare secret, never a line in `wrangler.toml`, a doc or a test. Tests use made-up values; `tests/alert-settings.test.mjs` fails if a personal address, a topic or one of these names comes back into a tracked `wrangler.toml`. `tests/alert-settings-gaps.test.mjs` covers what happens when a secret is missing or pasted wrong.

| Secret | Where | What |
|---|---|---|
| `ALERT_TOPIC_SECRET` | golf-platform Pages (Production) and the fairways-ops Worker, same value | ntfy topic for error and outage alerts: random, 24 to 64 letters, digits, `-` or `_`, no quotes |
| `OWNER_EMAILS` (optional) | golf-platform Pages (Production and Preview) | site owners, comma list (FL-43); only needed if Chris's owner row is missing |

Request emails need no secret: they go to the public brand address (see Request emails).

Set a Pages secret in Workers & Pages, golf-platform, Settings, Variables and Secrets (type Secret), or `npx wrangler pages secret put NAME --project-name golf-platform`; the site uses it from its next deploy. Set a Worker secret in Workers & Pages, the Worker, Settings, Variables and Secrets, or from its folder with `npx wrangler secret put NAME`; on a Worker that deploys at once. fairways-ops lists `ALERT_TOPIC_SECRET` under `[secrets] required`, so `wrangler deploy` refuses to deploy it without the secret (an API upload doesn't check, and must keep secret bindings).

**Is the outage monitor's copy working?** `SELECT * FROM monitor_state WHERE check_id = 'alerts'`: `ok` = a proof push to this alert name was accepted, `unproved` = a name is set but its proof push hasn't been accepted yet (refused: tried again every 5 minutes; no answer: with growing pauses, see Alerts), `off` = the secret is missing or pasted wrong. The proof push is one quiet (low priority, may make no sound) message, "Fairways Live: outage alerts on", sent once per alert name: a new name gets its own. It is never sent while the database can't be read or saved. `ok` proves ntfy took the push, not that it is the name on Chris's phone: only the phone proves that.

**Changing the alert topic** (if it ever leaks): pick a new random name, subscribe to it in the ntfy app first, set it as `ALERT_TOPIC_SECRET` on both places, redeploy the site, wait for "outage alerts on" and then "site alerts on" on the phone (the monitor sends the first and makes the site send the second, FL-87), then unsubscribe from the old one. Old topics in git history then reach nobody.

**Undo of the FL-85 release.** Alerts wrong: fix the `ALERT_TOPIC_SECRET` value. Mail wrong: roll the fairways-mail Worker back one version in Cloudflare (it has no secret; its lock is in its settings). Outage monitor wrong: roll fairways-ops back one version. Each Worker keeps its own old settings. Owner locked out: set `OWNER_EMAILS` and redeploy the site. The site wrong: roll back in Cloudflare to the deployment just before FL-85 (no database change in this release). Reverting the commit also works but puts the old alert topic back in the public files. Before any undo, subscribe to the old alert topic again in the ntfy app, because the old code sends there.

**Release and undo of FL-87.** No database change. Order: fairways-ops first (upload the bundle, keep its secret), then the site. An older site has no `/version.json`, so the new monitor leaves it alone; an older monitor ignores the new rows. Undo either one by itself: roll the Worker back one version, or the site back one deployment. Alerts still waiting then stay in the table until the new monitor is back; delete the `waiting:%` rows if it won't be.

**What old commits still show.** Commits before FL-85 hold the first alert topic and Chris's personal address. Git history is not rewritten (Chris's call). Once Chris unsubscribes from the old topic and nothing sends to it, reading or posting to it reaches no one. The personal address stays readable in old commits for good; it is a contact address, not a password, and changing that would mean rewriting history or a new address.

## Alerts
- Every API error is logged in the Cloudflare dashboard (Workers & Pages, golf-platform, Logs).
- On the live site errors also go to Chris's phone through ntfy (errors only; requests come by email, below). The topic is the `ALERT_TOPIC_SECRET` secret (below). Anyone who knows an ntfy topic can read its alerts and post fake ones, so the topic name is the only lock: never write it in the repo, a doc, a commit, Jira or GitHub.
- Secret missing, or shorter than 24 characters, or with characters ntfy doesn't allow: phone alerts are off, errors are still logged, nothing crashes, and the log says so once. The old `ALERT_NTFY_TOPIC` setting is not read any more, so a leftover old value can't send to the old public topic.
- **An alert ntfy refuses is kept and sent again (FL-87).** It waits as a row in `monitor_state` (`waiting:...`) and fairways-ops sends it again every 5 minutes until ntfy takes it. A late alert says when it happened. Waiting site errors come together in one message (5 at a time, server errors first); a check that went down and came back while ntfy was out gives one message with both.
- **No answer is not a refusal.** When ntfy gives no answer at all (22 seconds on the site, 30 in the monitor) it may still have taken the alert. That alert goes again only once ntfy answers its health address quickly, with pauses that grow from 5 minutes to an hour and then 6 hours, or after 6 hours without one. So a slow ntfy can mean a second copy, a few a day at worst, never one every 5 minutes. The two test messages below follow the same rule.
- Limits: at most 20 server and 10 browser errors wait; past that one line says there were more, and the rest are only in the logs. An alert is given up 3 days after its newest news. If the database is down too, a site error is only logged, and the monitor keeps its own alerts in memory until Cloudflare restarts it.
- **The site's alerts test themselves (FL-87).** Each build has a new id in `/version.json`. When the id or the alert name is new, fairways-ops makes the site send one quiet message, "Fairways Live: site alerts on". The monitor signs its request with the alert name, so the site can tell whether both use the same name without the name being sent; such a request has its own rate limit. Nobody has to test by hand after a release.
- What to read: `SELECT * FROM monitor_state WHERE check_id IN ('alerts', 'site_alerts', 'alert_queue')`.
  - `site_alerts`: `ok` = this build's test went to the same alert name and ntfy took it, `unproved` = not yet (tried again, hourly after six refusals), `off` = the site has no alert name or a different one (one alert on the phone says so).
  - `alert_queue`: no row = ntfy never refused one, `ok` = nothing waiting, `waiting` = alerts not taken yet, `lost` = one was given up after 3 days (shown for 7 days).
- By hand it still works: the browser crash report with page `/alert-test` waits for the push and answers `{"sent": true}` (or why not). It never shows the topic.
- To keep the phone quiet: the same error once per 10 minutes, at most 6 alerts per 10 minutes, preview deploys never alert, scorecard, match and roster link keys are masked.
- ntfy is for errors only (FL-31). No names, emails, phones or notes ever go to it. Booking, upgrade and Free-start pushes were removed, and so was the LEAD_WEBHOOK_URL post.

## Request emails (FL-31)
- Booking and upgrade requests are always saved in the admin page (Booking requests card).
- When switched on, Chris also gets an email for each one (`functions/_mail.js`). Subjects carry no names ("New booking request", "Upgrade request: Crew"); details are in the body. Only Chris is emailed; the person asking never is.
- It is on (Dec 18, 2026). Pages builds refuse `send_email` bindings, so mail goes through a small separate Worker, `fairways-mail`, reached only by the `MAIL_WORKER` service binding in `wrangler.toml` (it has no workers.dev address and no routes). That Worker holds a `send_email` binding locked by `destination_address` to the public brand address chris@fairwayslive.com, which Email Routing forwards to Chris's inbox; Cloudflare refuses any other recipient on it, and the recipient never comes from the request. (Without the lock, on Workers Paid with fairwayslive.com set up for Email Sending, a binding can send to any address.) These mails count in the 3,000 a month included with Workers Paid: no charge at our volume. Its `/health` answers 503 if the binding is missing, so the daily mail check notices. A mail failure passes on only Cloudflare's error code, never an address. Its code is in `workers/fairways-mail/worker.js`; it was deployed through the Cloudflare API, not by the Pages build.
- To switch emails off, set `MAIL_ENABLED = "false"` in `wrangler.toml` and push.
- The admin Booking requests card also counts requests older than 24 months that never booked, with a list. Nothing is deleted; real deletes need Chris's yes.

## Approving a booking and the welcome email (FL-55)
- On a paid booking request in the admin, **Approve and set up** opens a short panel (account name, web address, plan, organizer email, nonprofit price ($50 off an outing, 20% off a standard Course Season), founding $995 for Course Season booked by March 1, 2027). The invoice amount is shown; Chris still sends the invoice himself.
- **Approve** (owner only, `POST /api/admin/leads/:id/approve`) makes the organization with the plan, adds the organizer login, marks the request booked and ties it to the new organization (`leads.org_id`), then emails the customer. A request already tied to an organization is refused, so a second press can't make a second account. Upgrade requests from Free groups are not approved here (change the plan on the group page).
- The welcome is plain text from `welcome@fairwayslive.com` ("Fairways Live"), Reply-To `chris@fairwayslive.com`, to the booking's own address only: sign-in at fairwayslive.com/admin with a one-time code, what happens next, invoice comes from chris@fairwayslive.com. Text is in `functions/_welcome.js`.
- It goes through the `fairways-mail` Worker, path `/welcome`, binding `CUSTOMER_MAIL` (Cloudflare Email Sending, locked to that one sender address). fairwayslive.com was onboarded for Email Sending on Dec 18, 2026; its DNS records (cf-bounce MX/SPF/DKIM, `_dmarc`) are managed by Cloudflare. The account is on Workers Paid ($5/month, already paid), which can send to any address with 3,000 emails a month included, then $0.35 per 1,000.
- If the send fails (or off the live site), the panel says why and offers **Send it from your own mail** (a mailto link with the same text). Booked requests show **Send welcome again**.
- Cloudflare Access: nothing to do by hand. The org member Approve adds is what lets the organizer sign in, through the External Evaluation rule on the "Organizers" policy (see "The admin lock" above). The older token path (`CF_ACCESS_TOKEN`, `CF_ACCOUNT_ID`, `ACCESS_ORGANIZERS_GROUP_ID`) still works if ever set, but isn't needed.
- Worker deploys go through the Cloudflare API (Workers versions + deployments), not the Pages build. The Worker also answers `GET /health` with "ok".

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
- Check it live after a deploy: ask `curl -sI https://fairwayslive.com/api/public/org/<org-slug>/event/<event-slug>/leaderboard` (any live paid event) twice within 5 seconds (add `?junk=1` to the second): the second shows `X-Board-Cache: hit`.

## Rate limits
`functions/_rate_limit.js` keeps counters in D1. It is used on the booking form, Free start, group-code login, upgrade requests, browser error reports and the group scorecard's round and code routes. Every score write on both scorecards (team card: hole, players-hole, mulligan, your-hole, submit; group card: hole, mulligan, your-hole, wolf, press, bbb) goes through `limitScoreWrite`: 300 per link and 3,000 per network every 5 minutes, answered with 429 and `Retry-After`. The phone keeps the score, waits as long as `Retry-After` says (a minute at most) and sends it again (FL-25, FL-84). The group card's points values (`stakes`) have their own counter, 60 an hour per link. It lets requests through if the table is missing, so a missed migration never takes a form down.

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

## Backups and restore (FL-40)

**What is copied.** Every Monday at 3:29 AM CT the fairways-ops Worker (FL-38) runs `workers/fairways-ops/backup.js`. It copies paid organizations and everything under them (members, seasons, events, holes, teams, scores, bets, sponsors, game points, wolf picks, view counts), plus courses, course holes, booking requests, admin users, the migration record and the last 90 days of the change log.

**What is left out.** Free groups' rows (same rule as the 72-hour sweep, so Free data never leaves D1), `app_settings` (may hold an API key; no secrets are ever copied), and throwaway tables (`rate_limits`, `course_data_cache`, `removed_rounds`).

**Where it lives.** Workers KV namespace `FAIRWAYS_BACKUPS`, bound to fairways-ops as `BACKUPS`. Key `backup/YYYY-MM-DD.json.gz`, gzip JSON, kept 60 days (KV deletes old copies itself, so about 8 weekly copies). Free: one write a week is well inside the included KV usage. The namespace has no public route; only the ops Worker writes it. A copy over 20 MB is not written and sends an ntfy push. Any failure sends one push with counts only. Status: `SELECT * FROM monitor_state WHERE check_id = 'backup'`.

**Switched on Dec 18, 2026.** Namespace `FAIRWAYS_BACKUPS` id `511cad4b14ee4360935e4d7916bfdcbc`, weekly cron live on fairways-ops; first copy Monday Dec 21. How it was done, for a rebuild: create the KV namespace `FAIRWAYS_BACKUPS` (Cloudflare dashboard, Storage & Databases, KV, Create, or the API). Then in `workers/fairways-ops/wrangler.toml` add the binding and uncomment the weekly cron, and call `runBackup(env)` from `scheduled()` when `event.cron === "29 9 * * 1"`:

```toml
[[kv_namespaces]]
binding = "BACKUPS"
id = "<id of FAIRWAYS_BACKUPS>"
```

**Who decides on a restore.** Chris, every time. Nothing below runs against `golf-db` without his own word.

### Rewind the whole database (Time Travel)

D1 keeps 30 days of history. This rewinds **everything**; every change after that minute is lost.

```
npx wrangler d1 time-travel info golf-db
npx wrangler d1 time-travel restore golf-db --timestamp=2026-12-20T15:04:00Z
```

### Put back one event from a weekly copy

1. Download the copy: `npx wrangler kv key get --namespace-id=<FAIRWAYS_BACKUPS id> "backup/2026-12-21.json.gz" --remote > backup.json.gz`
2. Try it on a scratch copy first: `node scripts/restore-backup.mjs --file backup.json.gz --target local --persist-to /tmp/scratch --event <event id>` (build the scratch with each migration first: `npx wrangler d1 execute golf-db --local --persist-to /tmp/scratch --file migrations/NNNN_x.sql`). Check the rows.
   0031's backfill uses a prefix compare (FL-59), so scratch builds that hold upgrade requests work.
3. With Chris's OK: `node scripts/restore-backup.mjs --file backup.json.gz --target golf-db --event <event id> --i-have-chris-ok` (prints the plan, waits for `y`).

The tool only adds missing rows (`INSERT OR IGNORE`). It never deletes or overwrites, so a row that still exists keeps its current values.

**Note to the organizer:** "We restored your event as of <time>. Scores entered after that need to be entered again. Sorry for the trouble."

### Restore drills

- Dec 18, 2026 (build guy, local only): a test copy with a paid and a Free group restored into a fresh local scratch database built from all migrations. Rows matched (2 organizations, 1 event, 2 teams, 2 scores; the Free group's rows were not in the copy). The restore itself took a few seconds; building the scratch database from 33 migrations took about a minute. `tests/backup.test.mjs` repeats this on every `npm test`.
- Still to do: review guy restores the first real Monday copy into a scratch D1 `golf-db-drill`, compares row counts, records the minutes here, then deletes the scratch database. Never `golf-db`.

## Test data and WeaverRidge removed (Dec 21, 2026)

- On Chris's word ("Nope it all goes", Dec 21 10:24 PM CT) these were deleted from golf-db: the WeaverRidge, Dry Run (test), Testers, zz-load test 12190012, Demo Course and Matches groups; their 4 events with teams, scores, holes, view counts and log rows; 100 log rows of events deleted earlier; 6 courses (both WeaverRidge copies, Kellogg, Mount Hawley, Dry Run Course, zz-load course) with their holes; the Testers organizer login; 4 test or blank leads. 1,279 rows. Jeff Martin Memorial Outing and Martin Outing were kept.
- Copy first: KV `FAIRWAYS_BACKUPS` key `backup/pre-delete-2026-12-21.json.gz` (1,281 rows, kept until deleted by hand; `.b64` twin for reading through the API). Time Travel bookmark just before the delete: `0000055b-00000000-00005149-da2448e4aa94c876f5bffb1403ef7492` (2026-12-22 04:29 UTC). Restore one group with `scripts/restore-backup.mjs` from that copy; rewind only on Chris's word.
- The uptime board check is off (`MONITOR_BOARD` empty) until a real paid outing exists.

## Monitoring (FL-38)

- A separate Worker, `fairways-ops` (`workers/fairways-ops/`), runs on cron triggers only. It has no workers.dev address and no routes; its fetch handler answers 404.
- Every 5 minutes it checks three things on `SITE` (fairwayslive.com):
  - **home:** `/` answers 200 with the app shell (`<div id="root">`) and the main `/assets/` script.
  - **board:** `MONITOR_BOARD` (one public paid leaderboard, a var in `workers/fairways-ops/wrangler.toml`) answers 200 JSON with an `event`.
  - **admin:** `/admin` redirects to Cloudflare Access (`*.cloudflareaccess.com`). The redirect is never followed, and no cookie or token is sent.
- Every hour at :07 it runs the Free 72-hour sweep (same code as the site, `functions/_free_retention.js`, up to 50 rounds). `FREE_RETENTION_ENABLED` in its wrangler.toml must match the site's.
- Every day at 5:17 AM CT it asks `fairways-mail` for `GET /health` (sends nothing).
- Alerts: a check that fails twice in a row pushes ONE ntfy alert to the same topic as the site ("Fairways Live: home page down"), and one "back up" push when it recovers. A single blip pushes nothing. Two cases push on the first failure: `/admin` answering without the Access sign-in (urgent), and the daily mail check. Pushes carry the check name and a short reason (for example "HTTP 502" or "timeout"): no addresses, names, tokens or page text.
- State: D1 table `monitor_state` (migration 0037), one row per check (`home`, `board`, `admin`, `sweep`, `mail`; also `alerts`, `site_alerts`, `alert_queue` and any `waiting:...` alerts, see Alerts) with status, failures in a row, last good and bad times and a short reason. The ops watch routine reads `SELECT * FROM monitor_state` with the D1 tool instead of fetching the site. Before the migration runs, the Worker keeps state in memory and still alerts.
- Deploy: run the migration (`node scripts/migrate.mjs --remote --dry-run`, then without `--dry-run`), deploy `fairways-mail` (for `/health`), then `fairways-ops`. From `workers/fairways-ops`, `npx wrangler deploy`; or `npx wrangler deploy --dry-run --outdir ../../dist-ops` and upload `dist-ops/worker.js` with its bindings and crons through the Cloudflare API (the Worker imports site code, so upload the bundle, not the source file).
- To silence it: comment out the cron in `workers/fairways-ops/wrangler.toml` and redeploy, or remove the Worker's triggers in the dashboard. To point the board check elsewhere, change `MONITOR_BOARD` and redeploy. Left empty, the board check is off and reports "off: no event set" (empty since Dec 21, 2026: no live paid event yet).
- To test an alert without breaking the site: deploy once with `MONITOR_BOARD` set to a made-up path; ten minutes later one "board down" push arrives. Set it back and the next run sends "back up". Chris gets both pushes, so say so first.
- Optional, not set up: checking the Email Routing rule for chris@fairwayslive.com needs an API token with Email Routing Read as a `CF_API_TOKEN` secret. Without it the daily check covers only the mail Worker.
- Cost: free. Cron triggers and these requests (about 8,640 runs a month, 4 small requests each) are inside the Workers plan's included amounts.
