# Working on it locally

## Setup
```
npm ci
npm run migrate:local     # builds the local database from migrations/
npm run build
npx wrangler pages dev dist
```
For admin pages locally, put `ADMIN_AUTH_DISABLED=1` in `.dev.vars` (never in production). With the check off, every call is treated as the owner, so plan limits don't show.

## Tests
- `npm test`: unit tests for scoring, seasons, plans, admin auth, rate limits, the shared helpers and more (`tests/`). Each file is listed in `package.json`; add new test files there.
- `npm run test:e2e`: builds and runs the site locally and checks security end to end (admin lock, other organizations' data, headers, scorer links).
- No test opens the React screens in a browser yet.

## Known rough edges (Dec 17, 2026)
- `npm run migrate:local` works once on an empty database. Run it again and it stops at `0003_team_lock.sql` ("duplicate column name") because the `ALTER TABLE ... ADD COLUMN` files can't run twice. The comment in `scripts/migrate.mjs` says they are guarded; they aren't. To redo it, delete `.wrangler/state` first.
- `npm run dev:full` passes `--d1=DB`, which can point the site at a different, empty local database than the one `migrate:local` filled. Use `wrangler pages dev dist` as above, which reads the database from `wrangler.toml`.
- Proposal FL-24 on the board covers fixing both.
