# The data, in words

One Cloudflare D1 (SQLite) database, `golf-db`, bound to the site as `DB`. The tables are made by the files in `migrations/`, run in number order.

## Who and what
- **organizations:** a customer (outing, course, league or friend group). Has a slug used in public links, a group plan, season tracking on/off, player name aliases, and for golf groups (any group plan) a hashed group code.
- **org_members:** which organizer emails can see which organization.
- **admin_users:** the site owner(s) recorded on the first visit to the owner area on this computer, when no owner list is set.
- **app_settings:** small site-wide settings.
- **leads:** booking form and upgrade requests. Where each came from is in `source`. `ref_org` and `ref_via` (FL-34, migration 0029) record which outing's "Live scoring by Fairways Live" link sent the visitor (org slug, and lb, recap or embed); saved only for an existing org, never an IP or device id. Anyone can type a ref, so treat it as a hint, not proof. `org_id` (FL-36, migration 0031) ties an upgrade request to its group, so an open request can hold the Free 72-hour delete.

## Courses
- **courses:** a course for an organization, with ratings, slope, tee and where its data came from.
- **course_holes:** par, handicap order and yardage per hole.
- **course_data_cache:** cached results from the course data lookup.

## Events and teams
- **events:** one round or tournament: games on, scoring mode, status, start type, handicaps, side-game point settings (incl. the points tally switch), season weight, branding, link expiry rules, and the group scorer link key. Multi-day events link rounds with `parent_event_id`.
- **event_holes:** the hole list for this event (copied from the course, can be changed per event).
- **teams:** a team (1 or more players) with its scorecard link key, flight, tee time, handicap strokes, lock time.
- **sponsors:** sponsor logos and links for an event; `hole_number` and `name` for hole sponsors.

## Scores and games
- **hole_scores:** a team's strokes on a hole.
- **player_hole_scores:** a player's strokes on a hole (group cards).
- **organizations.free_since:** (FL-115, migration 0040) when a paid group was set to Free; its rounds from before then are kept 30 days. Empty for a group that started on Free and on every paid plan.
- **score_stamps:** (FL-84, migration 0039) for each box on a scorecard, when its current value was typed, so the score typed last wins. Box names are in `functions/_cells.js`; `op:` rows are the ids of presses and mulligans already counted, and `op:b:` rows (FL-93) are the scores each box has had, so Undo can take one back (scoring.md). Goes with its event. Not in the weekly backup: a score without a row counts as typed when it was saved.
- **game_points:** hand-awarded points (bingo bango bongo and similar).
- **wolf_picks:** who the wolf picked each hole.
- **hole_your_holes, team_mulligans:** Jeff Martin game: "your hole" picks and mulligans used.
- **event_bets:** presses and other side-game point records.

## Seasons and safety
- **seasons:** a group's season: dates, points rule and options.
- **audit_log:** who changed what and when.
- **rate_limits:** counters for rate limits. Keys are hashed, so no IP address is stored.
- **removed_rounds:** (FL-19, migration 0030) for 90 days after a Free round is deleted, its group and round slugs, a hash of its scorer link and the time, so an old link can say "this Free round was cleared". No names or scores.
- **schema_migrations:** which migration files this database has had (FL-24; made by `scripts/migrate.mjs`, not a numbered file).

## Link keys
Scorecard links are long random keys. Anyone with the link can score for that team, so links are never put in alerts or logs and scorer pages tell search engines not to index them.
