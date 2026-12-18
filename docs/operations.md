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

## Rate limits
`functions/_rate_limit.js` keeps counters in D1. It is used on the booking form, Free start, group-code login, upgrade requests, browser error reports and the group scorecard's round and code routes. Hole score saves on both scorecards have no rate limit yet (proposal FL-25). It lets requests through if the table is missing, so a missed migration never takes a form down.
