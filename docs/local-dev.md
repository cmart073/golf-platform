# Working on it locally

## Setup
```
npm ci
npm run migrate:local     # builds the local database from migrations/
npm run build
npx wrangler pages dev dist
```
For admin pages locally, put `ADMIN_AUTH_DISABLED=1` in `.dev.vars` (never in production). With the check off, every call is treated as the owner, so plan limits don't show.
For `npm run test:e2e`, also put `E2E_BYPASS=1` in `.dev.vars`: it lets `?nocache=1` skip the 5-second board cache so the checks read fresh data (FL-37). It must never be in `wrangler.toml`; a test fails if it is.

## Tests
- `npm test`: unit tests for scoring, seasons, plans, admin auth, rate limits, the shared helpers and more (`tests/`). Each file is listed in `package.json`; add new test files there.
- `npm run test:e2e`: builds and runs the site locally and checks security end to end (admin lock, other organizations' data, headers, scorer links).
- `npm run test:smoke` (FL-39): browser smoke test of each paid plan's money path in real Chromium, phone and desktop sizes: booking form for every paid plan, outing (team scores on its phone link, leaderboard, TV with the organizer's note, results with sponsors), Foursome and Crew rounds plus Rematch, League season table, Course Season admin, a Trip pass from booking to its fourth day, Free start with its 72-hour line and upgrade panel, and strangers or made-up links refused. Every page must load with no uncaught errors. It is not part of `npm test`, because it needs a browser.

## Browser smoke test
One-time: `npx playwright install chromium` (about 150 MB, kept outside the repo). `.dev.vars` needs `ADMIN_AUTH_DISABLED=1`, the same as `test:e2e`. Then `npm run test:smoke`: it runs `migrate:local`, builds and starts `wrangler pages dev` on port 8788 (or reuses one already running). It only talks to localhost; `SMOKE_BASE` set to any other host is refused. Its data is prefixed `zz-smoke-` and its events are deleted at the end (made-up orgs and booking requests stay in the local database only). Run it before `test:e2e`, or 10 minutes after: the site takes at most 60 booking requests in 10 minutes and e2e uses many. Failure screenshots and traces go to `test-results/` (gitignored).

## The local database
- `npm run migrate:local` runs only the migration files this database hasn't had yet, and records each one in a `schema_migrations` table. Run it as often as you like; a second run says "Applied 0".
- `npm run migrate:status` shows what would run, without changing anything.
- A local database made before Dec 18, 2026 has tables but no record, so the script stops and says so. Either delete `.wrangler/state` and run `npm run migrate:local` again (fresh database), or mark what it already has: `node scripts/migrate.mjs --local --baseline NNNN`, where NNNN is the last file whose change is really in that database.
- `npm run dev:full` builds the site and serves it against the same local database (`golf-db` from `wrangler.toml`).
