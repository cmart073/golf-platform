# Running it

## Hosting
- Cloudflare Pages serves the site (React, built by Vite into `dist/`).
- Pages Functions (`functions/`) are the API: `/manage/api/*` for organizers, `/owner/api/*` for the owner, `/api/public/*` for the home page, login and season pages, `/api/score/*` for scorecards.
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

### Tap to save (FL-93): release and undo
No database change, no new setting, no cost. Release it when no round is live, after FL-91, as one commit on `main` with its own message (without the test branch's `[CF-Pages-Skip]`). Phones that still have the page from before keep working with the new server.

Check: the Cloudflare build and the browser test on `main` are green, then on one made-up round: tap a score, see it on the leaderboard, Undo it, see it gone.

**To undo it, put back the phone part only, never the server part.** A phone that still has the new page would send an Undo the server from before doesn't know.
```
REL=<the release commit>
git checkout $REL^ -- src tests package.json playwright.config.mjs
git diff --name-only --diff-filter=A $REL^ $REL -- src tests | xargs git rm -f
npm test && npm run build
```
Commit that with its own message and push. If other work has gone live since, undo only the FL-93 files by hand. Scores still waiting on a phone are sent by the old page too, and so is an Undo: it takes back its own tap and nobody else's score. One gap: 8, then 5, both sent or on their way, then an Undo that was still waiting when the page changed can leave the 5. So put the page back when no round is live, and fix forward during one.

### The event page in four tabs (FL-100): release and undo
Browser files, and one line more in the history when a team is deleted: no database change, no new server call, no new setting, no cost. It uses the score buttons of FL-93, so release FL-93 first, on its own evening. Release this when no round is live, as one commit on `main` with its own message (without `[CF-Pages-Skip]`).

- Customers get it at `/manage/event/<id>`. The owner's area keeps the one-page version (`EventDetail.jsx`); both read the event through `src/components/event/useEvent.js`.
- Two faults that were live before it are fixed for both areas: "Delete team" called an address with no server behind it, and a signed-in page with no signal reloaded itself into a blank screen. `tests/api-addresses.test.mjs` looks up every address in `src/api.js` from now on.

Check: the Cloudflare build and the browser test on `main` are green, then sign in at `/manage` with the test organization: open an event, go through the four tabs, open scoring, tap a score on a team, delete a made-up team.

**To undo it, put back one file:** `git checkout <the release commit>^ -- src/AreaRoutes.jsx`, `npm test && npm run build`, commit with its own message, push. Customers get the one-page version again; the fixes and the history row stay. Nothing saved with the new page is lost: both versions write the same data. In the same commit put `event-page.spec.mjs` in the `testIgnore` list of every project in `playwright.config.mjs` (and out of `testMatch`): it looks for the four tabs and would turn the browser run red. Only if the shared parts themselves are wrong: `git revert <the release commit>`. A deleted team doesn't come back with either.

- When an answer gets lost on bad signal, the page looks at the event again before it says whether a change went in (`sure` in `useEvent.js`). Loads are counted, so an older one that comes late never lands on a newer one.
- What makes something new (a team, a list, a sponsor, a day, a rematch) makes it once. After a lost answer the page looks whether it went in, says so when it can't tell, and the same press again looks first, because the first one can get there a moment later (`src/lib/makeOnce.js`).
- Every question on the page goes through `useAsk` in `src/eventpage/ui.jsx`. The panel opens at the first tap, also when it has to look something up first, and a yes counts only once the question has stood still for 1 second with no tap in between. On slow signal people tap again because nothing seems to happen, and that tap must not be the answer. A new step that can't be undone asks the same way. Removing a sponsor asks first too, also in the owner's area.
- "Who changed what" shows a deleted team with its players and how many hole scores it had.

### One front door and the group's page (FL-101): release and undo
Browser and server files: no database change, no new setting, no cost. Release FL-93 and FL-100 first (it uses their buttons and lists), each on its own evening. Release this when no round is live, as one commit on `main` with its own message (without `[CF-Pages-Skip]`).

- `/login` asks for the group code, or takes a pasted scorecard link. A round this phone knows comes first. Organizers have their own button to `/manage`.
- `/group/<main link key>` is the group's page: every round that's on (the one this link belongs to first), past rounds, the season table, the code, and "Start the next round". `/group/<key>/start` picks who's here. A season group whose code has no round yet starts its first one from the code. A Free group and a trip have no next round to start here.
- The key is the group's main scorecard link, so whoever could score for the whole group can open this page, and nobody else: a playing group's own link or a team's link can't. It is kept out of search and out of the address other sites see, like the scorecard.
- Starting a round follows the same rules as a rematch: plan, player limit, held groups, 30 changes in 10 minutes. Two presses, or a lost answer and a second press, make one round.
- The same press again within 3 minutes opens the round just made, but only if nothing changed. Another game, course, number of holes, strokes or name makes a new round, and both are listed. Rematch on the scorecard and on the season page works the same way.
- A round nobody scored on has two ways off the page. "Started by mistake? Take it off" closes it (its status becomes `completed`, with a line in the audit log); nothing is deleted, it counts nowhere, and an organizer can open it again. Left alone, it steps aside as soon as somebody on it has finished a round made later: the group's code and the big button go on to the next round, and the page lists it lower down as "Not started yet" (it may be Saturday's round, set up on Thursday; one dated ahead stays "Up next"). It is no longer listed once its day has passed and somebody on it has scored on a round made later, or after 14 days (`markStray` in `functions/_group_home.js`). That writes nothing: its card still opens, and one score puts it back. A trip's days are left alone.
- One player's score in best ball counts as a score here, also before the team has a full one. Such a round is finished once a whole hole is in, or that score is cleared and the round taken off.
- A score sent in the same moment as a round is finished or taken off is either on it before it closes, or refused (403) and kept on the phone. The batch that saves scores checks first that the round is still on (`stillOn` in `functions/_typed.js`).
- A round can be finished as soon as it has one score, also when somebody on the card never showed up.
- A group whose organizer uses team links has no group card, so its code says to ask the organizer. When the organizer ended the links of every round, the code offers the next round instead of a dead link; an ended link itself opens nothing.
- With no signal the page shows the phone's last copy and says so.

Check: the Cloudflare build and the browser test on `main` are green, then with a made-up Crew group: type its code at `/login`, open the round, go back to the group's page, start the next round, see last round's names there.

**To undo it, put back the phone part only.** The server part only adds answers the page from before doesn't ask for.
```
REL=<the release commit>
git checkout $REL^ -- src tests/smoke tests/group-code.test.mjs playwright.config.mjs
git diff --name-only --diff-filter=A $REL^ $REL -- src tests/smoke | xargs git rm -f
git rm -f tests/group-pages.test.mjs && sed -i 's/ && node tests\/group-pages.test.mjs//' package.json
npm test && npm run build
```
Commit that with its own message and push. Rounds started from the group's page are ordinary rounds and stay. A saved `/group/...` link then says the page isn't found; the scorecard link and the code still work.

### A new event in three questions (FL-103): release and undo
Browser files, and one line on the server (a new event may bring its start time): no database change, no new setting, no cost. Release FL-93, FL-100 and FL-101 first. Release this as one commit on `main` with its own message (without `[CF-Pages-Skip]`).

- Customers get it at `/manage/wizard` (`src/pages/NewEvent.jsx`): what kind of day, where and when, who's playing. The kind of day sets the rest, one sentence says what, and "Change any of it" opens it. The owner's area keeps the five steps (`EventWizard.jsx`). Both find courses through `src/pages/wizard/useCourse.js`.
- A new event is never open for scoring. Opening it is its own button on the event page.
- "Make the event" counts only once the last question has stood still for a second, and an empty list has to be answered with "Later". Repeated taps on Next never make an event.
- The question is in the address, so the phone's Back works. The answers stay in that browser tab until the event is made, then they are gone.
- When an answer gets lost on bad signal, the page looks for what the first press made before it makes anything again (`makeEvent` in `src/newevent/helpers.js`). So one event, and its teams once.
- The web address comes from the name. If this organization has it already, a number is added.

Check: the Cloudflare build and the browser test on `main` are green, then sign in at `/manage` with the test organization: make a made-up scramble with a pasted list, see its teams and starting holes on the event page, delete it.

**To undo it, put back one file:** `git checkout <the release commit>^ -- src/AreaRoutes.jsx`, `npm test && npm run build`, commit with its own message, push. In the same commit put `new-event.spec.mjs` in the `testIgnore` list of every project in `playwright.config.mjs` (and out of `testMatch`): it looks for the three questions. Customers get the five steps again. Events made with the new page are ordinary events and stay.

### Scoring every game one way (FL-107, FL-108): release and undo
How it works: scoring.md, "One way to work a round out". Nothing is stored, no migration, no setting, no cost. Results are worked out when a page opens, so the release changes how older rounds read, and so does undoing it.

**Before:** no round should be on. A card that is open on a phone keeps the old scoring until the page is opened again; the scores themselves are the same either way.

**Undo:** `REL` is the release's commit on main.
```
git revert --no-edit $REL && git push origin main
```
What stays behind is harmless: hole handicaps a group copied in and an event whose strokes were turned on are read by the older version too.

**Only the Wolf points:** change the four lines of `WOLF_POINTS` in `functions/_game_scoring.js`; the old ones stand in the comment above it. One case needs more than the table: when a lone wolf loses, the old version paid its 4 only to the opponents with the best ball, and the table pays every opponent. To get that back too, give `theirs` in `wolf()` only to those whose net score is `b` when `lone && a > b`. Then the same lines in `functions/_game_guide.js`, `src/lib/samples.js` and scoring.md, and the numbers in the Wolf tests.

Rounds started with only side games have no stroke play in their list. The older version shows them too, ranked by strokes.

### Made once: starts, bookings, seasons (FL-102, FL-106): release and undo
No database change, no new setting, no cost. `functions/_once.js` says how it works: what a press makes gets an id that follows from a long random key the phone made, so the database refuses a second one. A page from before sends no key and works as it did.

- A booking's start link and a group's first code follow from that key too. Only their hashes are stored, as before.
- A group is made with its round in one step now (`createFreeGroup`), so a fault halfway leaves nothing behind and the one-time link still works.
- One held start per network: the limit remembers which booking took it (`hitOnce`), so the same booking asking again still has it.

Check: book a made-up Foursome, start it, and the code opens it at `/login`.

**Undo:** `git revert` the commit. Nothing is left over: the old server ignores the key.

### A paid group set to Free (FL-115): release and undo
One new column (`organizations.free_since`, migration 0040, additive). No setting, no cost. **The clean-up also runs in the `fairways-ops` Worker, so that Worker goes first.** With the old Worker, a group set to Free would still lose its old rounds within the hour. Order:
1. Deploy `fairways-ops` from the release's files (see Monitoring). Without the column it does what it did.
2. `node scripts/migrate.mjs --remote --dry-run` must list only `0040_free_since.sql`. Then without `--dry-run`.
3. The site. Until the column is there, it refuses to set a paid group to Free and changes nothing.

Check: on a made-up paid group with one round, pick Free: the question names the round and a day 30 days on. Say no: nothing changes. Say yes: the Plan tab says until when it is kept. Set it back.

**Undo:** first look for groups in their 30 days: `SELECT slug, free_since FROM organizations WHERE group_plan = 'group_free' AND free_since IS NOT NULL`. Set each of them back to a paid plan, or wait: the code from before would delete their old rounds within the hour. Then `git revert` the commit, push, and deploy `fairways-ops` again. Leave the column.

### Partner matches (FL-79): release and undo
No migration, no setting, no package, no cost. Goes after the scoring release and the launch fixes above (FL-102, FL-106, FL-115). Rounds without sides score as before.

It is two parts, so two commits on main, in this order: 1. 2 v 2 and 1 v 2 (`PART1`), 2. partners who switch (`PART2`). Release the files as those two new commits, never the test branch's own history: that holds throwaway commits and, in some of them, a stray link named `node_modules`. Check both first with `git ls-tree $PART1 node_modules` and `git ls-tree $PART2 node_modules`, which must print nothing. `.gitignore` keeps such a link out now.

**Undo.** No score is lost in any of these.

- **Only the switching:** `git revert --no-edit $PART2 && git push origin main`. Rounds with fixed sides stay right. A switching round then reads as each golfer for themselves, most holes won.
- **All of it:** `git revert --no-edit $PART2 && git revert --no-edit $PART1 && git push origin main`. Every round that had sides then reads as each golfer for themselves, most holes won.
- **Part 1 can't come off while part 2 is on:** that revert stops with conflicts (`git revert --abort` puts it back). Take part 2 off first.
- **The launch fixes (FL-102, FL-106, FL-115) can't come off while these are on:** those reverts stop with conflicts too. Take both parts off first.

### The last launch bugs (FL-88, FL-89, FL-104, FL-109, FL-113, FL-114)

One release, no migration, no setting, no package. What changed: the date of a group's own round, the phone following a Rematch, starting holes and scrambles on a Trip pass, the 72-hour words, the invoice line in Approve and set up, the results download, the name we give a Free group, and whose courses an organizer sees (`functions/_courses.js`: not the ones Free groups typed in, unless that organization already played there).
Undo: `git revert` the release commit. Nothing in the database has to go back: a round that took the day it was played keeps it, and so does a group's short name.
Tests: `tests/launch-bugs.test.mjs` and, on a phone screen, `tests/smoke/launch-bugs.spec.mjs`.

### Private courses and the clean-up of Free groups (FL-109, FL-88)

Two commits, no migration, no setting, no package. The first (site only) brings the private mark for courses and its filters, and leaves a round alone once somebody set its date by hand. The second (site, and the `fairways-ops` Worker right after, since it runs the same clean-up) lets a Free group go when another organization made an event on its course.
Undo: `git revert` the second commit only, then deploy `fairways-ops` from that version too. Keep the first one on: without it the private copies would show on other organizers' lists and in the public course search. Groups that are gone come back only from a database restore.
Tests: `tests/private-courses.test.mjs`, `tests/stuck-groups.test.mjs`.

## The two signed-in areas (Cloudflare Access)
| | Customers | Owner (Chris) |
|---|---|---|
| Address | `https://fairwayslive.com/manage` | `https://owner.fairwayslive.com/owner` (the bare address goes there) |
| API | `/manage/api/*` | `/owner/api/*` |
| Access application | `fairwayslive.com` | `Fairways owner` |
| Setting with its AUD tag | `ACCESS_AUD_MANAGE` | `ACCESS_AUD_OWNER` |
| Who gets in | emails in `org_members`, through the "Organizers" policy | the owner, through the "ME" policy |
| App in the browser | the site's own (`src/`) | one of its own (`src/owner`, built into `dist/owner`) |

- Access signs people in and adds a signed token to every request. The code checks it again (`functions/_area_gate.js`): the host, a token made for that area's own Access application, and the person. So an area stays shut if its Access application is edited or removed. With a setting missing, or the same tag in both, it refuses everything (fails closed).
- An area answers only on its own address, spelled exactly so: other capitals, encoded letters or doubled slashes are "not found" (`areaKind` in `functions/_areas.js`). The code behind the lock runs only once the gate has checked the person, and `functions/<area>/api/_middleware.js` refuses a call that comes without that check.
- An area answers on its own host only. On `*.pages.dev`, `live.cmart073.com` and the other area's address its pages are the ordinary "page not found" and its API answers 404.
- Nobody has owner rights in the customer area, the owner included. To help a customer, Chris opens their group from his own area: it has the same screens and every customer call (`functions/owner/api` points to the same code).
- A new customer call needs three things: its file under `functions/manage/api`, a rule in `routeScope` (`functions/_org_access.js`), and its one-line twin under `functions/owner/api`. Tests fail until all three are there. A new owner-only call goes in `functions/owner/api` alone, and its name in `OWNER_ONLY` in `tests/areas.test.mjs`.
- Browser code only the owner needs goes in `src/owner`, or behind `OWNER_AREA` (`src/area.js`) in a shared screen. `tests/areas.test.mjs` builds both apps and checks the site's files.
- Settings are plain values in `wrangler.toml`: the Access team domain and the two tags. A tag is an id, not a secret. A build of `main` stops if the owner's tag is missing.
- When a session runs out, the page reloads once so Access can sign the person back in. A call that fails for want of signal does not reload it (`reauthIfSignedOut` in `src/api.js`).
- Organizer sign-in is automatic (FL-55b). The Access policy "Organizers" has an External Evaluation rule: after someone signs in, Access asks `https://fairwayslive.com/api/access/evaluate` whether that email may in. The site says yes only when the email is in `org_members` for some organization, and signs its answer with a key it keeps in D1 (`access_eval_keys`; the public half is at `/api/access/keys`). So Approve, which adds the org member, is all it takes, and removing a member takes their access away at their next sign-in. No API token is stored in the site. To switch it off, remove the External Evaluation rule from the Organizers policy in Zero Trust.

**To change an address:** `functions/_areas.js` holds them all. A new path also needs its folder under `functions/` renamed, `public/_routes.json`, `public/robots.txt`, and the Access application; `tests/areas.test.mjs` says what is left. To put the owner area on the main address (`fairwayslive.com/owner`), set `OWNER_HOST = SITE_HOST` and give the owner's Access application those two paths instead. Two Access applications on one address keep their sign-in in a cookie of the same name, so whoever uses both areas in one browser may have to sign in again when changing over.

### Release and undo of FL-91
No database change, no new secret, no cost: one custom domain, one DNS record and one Access application, all in the plans we have. FL-90 and FL-92 are live since Dec 30, 2026, so this goes on an evening after that. If anything else has gone live since, bring it into this branch and run every check again first. Every step in Cloudflare needs Chris's yes. Do steps 1 to 6 back to back on one evening. Steps 1 to 3 change nothing for customers; the switch is step 4. Until then the new address shows the version before, so give it to nobody: a booking made there is saved but not emailed.

1. **The address.** Workers & Pages, golf-platform, Custom domains, Set up a domain: `owner.fairwayslive.com`, then Activate. Cloudflare adds the DNS record. Do this before step 2: Pages can't take a domain that already has Access on it.
   - Check: it says Active, and `https://owner.fairwayslive.com` shows the public home page (the version before this one answers there until step 4).
2. **The owner's sign-in.** Zero Trust, Access, Applications, Add, Self-hosted.
   - Name `Fairways owner`. Session 24 hours.
   - Two destinations: `owner.fairwayslive.com` path `owner`, and `owner.fairwayslive.com` path `owner/*`. Not the whole host: Cloudflare has to reach it to renew the certificate.
   - Policy: only the existing "ME". Not "Organizers".
   - Sign-in methods: the same two as the `fairwayslive.com` application.
   - Cookie settings: HTTP Only on, SameSite Lax.
   - Copy its Application Audience (AUD) tag.
   - Check in a private window: `https://owner.fairwayslive.com/owner` shows the Cloudflare sign-in, and `kid=` in the address is the new tag, not the one in `ACCESS_AUD_MANAGE`. Chris's email gets through (to a page the old version doesn't know yet). Another email gets no code or is refused.
3. **The customers' sign-in.** Same place, application `fairwayslive.com`: add the destinations `fairwayslive.com` path `manage`, and `fairwayslive.com` path `manage/*`. Leave its policies, and leave every `/admin` and `/api/admin` destination: the version before this one, its monitor and an undo need them.
   - Check: `https://fairwayslive.com/manage` shows the sign-in with `kid=` the tag in `ACCESS_AUD_MANAGE`. `https://fairwayslive.com/admin` still signs Chris in, and the home page and a leaderboard open with no sign-in.
4. **The code.** Put the owner's tag in `ACCESS_AUD_OWNER` in `wrangler.toml`, run `npm test`, and make one commit on `main` with its own message (the test branch's messages start with `[CF-Pages-Skip]`, which stops the build). Write down the live deployment's id and the version id of `fairways-ops` first; the undo needs both. (After FL-92: site `72fe0423-5473-404d-b47a-cc73d69b153b`, monitor `5efeae23-3394-4556-b2d8-899bafc0808a`. Read both again.)
   - **Browser cache, before the commit.** Caching, Configuration, Browser Cache TTL should say "Respect Existing Headers". At 4 hours it overrules our own rule for `/assets/`. In the first minutes after a release an edge can still answer a new script's address with the page, and a browser then shows a blank page until those 4 hours are over. Changing the setting is free, for the whole domain, and needs Chris's yes. If it still says 4 hours: release late, with no round live, and see step 5.
5. **Check the site** when the build is green. Wait 3 full minutes first, and have Chris wait too: whoever opens it earlier may keep a blank page.
   - The main script, twice, from outside: its address is in the page source of `https://fairwayslive.com/` (`/assets/index-....js`). It must answer as JavaScript, not as a page, with `Cache-Control: no-cache`. `max-age=14400` means the setting above still overrules us. Signed in, the owner's script (`/owner/assets/index-....js`) must answer as JavaScript with `no-store`.
   - If someone does see a blank page: hold Shift and reload, or on a phone clear the site's data for fairwayslive.com. Not on a phone with scores waiting: they are kept there. That phone waits it out or opens its card link in another browser.
   - Chris opens `https://owner.fairwayslive.com`, signs in, sees Booking requests and opens one group.
   - A test organizer, for the next two checks. This adds rows to the live database, so it needs Chris's yes: in his own area he makes a made-up organization (+ New Org) and adds a spare email of his own under Organizer logins. Right after the checks he removes that login. Deleting the made-up organization is a delete of live data, with its own yes.
   - That email signs in at `https://fairwayslive.com/manage` and sees the one made-up organization. In the same browser, `https://owner.fairwayslive.com` must not let it in: one sign-in counts for every Access application of the team, so it may be refused at once, with no new question.
   - Still signed in with it, `https://fairwayslive.com/manage/API/orgs/<id of another organization>` (capitals as written) and the same with `/manage/api/` show "Not found" and "You do not have access to this."
   - `https://www.fairwayslive.com/manage` ends up at `fairwayslive.com/manage`, or shows "page not found".
   - `https://fairwayslive.com/admin/x` signed in shows "page not found". `https://fairwayslive.com/owner` and `https://golf-platform.pages.dev/manage` show it with no sign-in.
   - The home page, `/login`, a leaderboard and a scorecard open as before.
   - **Tell the organizers who know the old address.** An old bookmark, an earlier welcome email or a page left open on `/admin` still asks for the sign-in, and then says "We can't find that page". That is on purpose and gives no hint. The same sign-in works at the new address. List who that is before the release (`SELECT DISTINCT m.email, o.name FROM org_members m JOIN organizations o ON o.id = m.org_id`, read only; nobody else can sign in as an organizer), and Chris writes to them that evening: "Your Fairways Live sign-in is now fairwayslive.com/manage."
6. **The monitor**, the same evening. Deploy `fairways-ops` (see Monitoring). Until then the old one keeps checking `/admin`, which still goes to the sign-in, so nothing alerts. Check after two runs: `monitor_state` has `manage` and `owner`, both `ok`. The old `admin` row stays as it was and means nothing; ops watch skips it.
7. **After a quiet week**, on Chris's yes: in the `fairwayslive.com` application remove the `fairwayslive.com` destinations for `/admin` and `/api/admin`, and the "ME" policy. Leave the `golf-platform.pages.dev` destinations and the application for its copies: older versions of the site stay reachable there. From then on `fairwayslive.com/admin` is "page not found" with no sign-in first.

**Undo.** Something small: fix forward. If anyone sees what isn't theirs, or can't get in:
1. If step 7 is done, put those destinations and the policy back first.
2. The site: Workers & Pages, golf-platform, Deployments, the id noted in step 4, Rollback. Wait 3 minutes before opening it, as in step 5. `/admin` works again at once, because its sign-in was never taken away.
3. The monitor: `fairways-ops` back to the version id noted in step 4. The new one doesn't watch `/admin`.
4. `/manage` and the owner address then say "page not found" the same way, so Chris writes to everyone he told the new address, and to anyone who got a welcome email in between: `/admin` again for now. The new address and its Access application can stay. To take them away: the custom domain first, its Access application last.

Never put the site alone back further than FL-90's deployment (`43ed2291-6f19-4550-90da-2b1b358e81c5`): further back needs FL-90's own undo, site and monitor together.

## Who is owner (FL-43)

- The owner sees every organization and every owner-only screen. Owners are the emails in the `OWNER_EMAILS` secret on the Pages project, plus anyone with an `admin_users` row whose role is `owner`. (`ADMIN_EMAILS` is the older name, read only when `OWNER_EMAILS` is unset; don't put it back in `wrangler.toml`.)
- Chris is owner through his `admin_users` owner row. `OWNER_EMAILS` is optional: set it (Production and Preview, because previews use the live database) only if that row is ever missing, with the email he signs in to Access with.
- Nobody becomes owner by being first in on the live site or a preview, list or no list (FL-85). With no owner list and no owner row, the owner area's API answers 403 "Owner not set up". Organizers aren't touched by it.
- Add a second owner: edit the secret to a comma list (`a@x.com, b@y.com`) in Workers & Pages, golf-platform, Settings, Variables and Secrets, for both environments, then redeploy. That email also has to be allowed by the policy on the owner's Access application.
- Only on this computer (`localhost`), on a brand new database with no organizers, is the first person in made owner, so local dev can get in.

## Secrets (FL-85)
The repo is public. Anything private is a Cloudflare secret, never a line in `wrangler.toml`, a doc or a test. Tests use made-up values; `tests/alert-settings.test.mjs` fails if a personal address or one of these names comes back into a tracked `wrangler.toml`. `tests/alert-settings-gaps.test.mjs` covers what happens when a secret is missing or pasted wrong.

| Secret | Where | What |
|---|---|---|
| `OWNER_EMAILS` (optional) | golf-platform Pages (Production and Preview) | site owners, comma list (FL-43); only needed if Chris's owner row is missing |

Request emails and alerts need no secret: they go to the public brand address (see Alerts and Request emails).

Set a Pages secret in Workers & Pages, golf-platform, Settings, Variables and Secrets (type Secret), or `npx wrangler pages secret put NAME --project-name golf-platform`; the site uses it from its next deploy. Set a Worker secret in Workers & Pages, the Worker, Settings, Variables and Secrets, or from its folder with `npx wrangler secret put NAME`; on a Worker that deploys at once.

**The old phone alert setting.** Until FL-90 alerts went to a phone app and needed the secret `ALERT_TOPIC_SECRET` on golf-platform (Production) and fairways-ops. Nothing reads it now. Keep it in both places, and the app on Chris's phone, until the email alerts have had a quiet week: going back to an older version needs both. Then, on Chris's word, delete the secret in both places, and he deletes the app last.

**Release and undo of FL-90.** No database change, no new secret, and fairways-mail stays as it is.
1. fairways-ops first: upload the bundle and keep every binding it has, the old secret too. Within 10 minutes the email "Fairways Live: outage alerts on" is in Chris's inbox and `alerts` says `ok`. `site_alerts` then says `unproved`, "doesn't send its alerts by email yet": right, until the site follows. The site's own errors still go the old way, and any that were refused there arrive by email.
2. Drill: set `MONITOR_BOARD` to a made-up path, wait for "live leaderboard API down", set it back to empty, wait for "back up". Then read the setting back: it must be empty. Each change makes a new version of the Worker.
3. The site. Within 10 minutes "Fairways Live: site alerts on" is in the inbox and `site_alerts` says `ok` with the new build id.
- Look in the inbox itself, and in Spam: `ok` proves Cloudflare took the email, not that it was delivered.
- Undo: fix forward where you can; if only the alerts are wrong, leave the site as it is (errors are still logged). Monitor wrong: roll fairways-ops alone back to version `b762f2eb-fbb4-479d-b7f0-f9f879bb8f44` by its id, never "one back" (the drill made two more versions). Site wrong: roll back both, the site to deployment `4ad54c81` and fairways-ops to that version, never the site alone. Those are what was live on Dec 30, 2026; read both again just before the release and use what is live then. An older monitor sends what still waits to the phone and says `unproved` about a newer site. A newer monitor leaves an older site alone and emails what it could not send.

**What old commits still show.** Commits before FL-85 hold the first alert topic and Chris's personal address. Git history is not rewritten (Chris's call). Once Chris unsubscribes from the old topic and nothing sends to it, reading or posting to it reaches no one. The personal address stays readable in old commits for good; it is a contact address, not a password, and changing that would mean rewriting history or a new address.

## Alerts
- Every API error is logged in the Cloudflare dashboard (Workers & Pages, golf-platform, Logs).
- Alerts go to Chris by email (FL-90), through the `fairways-mail` Worker and the `MAIL_WORKER` binding, to the same fixed brand address as request emails. The site and the outage monitor both send. No secret, no outside service. `MAIL_ENABLED` switches request emails only, not alerts.

| What | When the email comes |
|---|---|
| Admin page open without a sign-in | At once, subject starts with URGENT |
| Home page or live leaderboard down, then back up | After two failed checks, 5 minutes apart |
| Weekly backup failed | At once |
| Error on the server | At once; the same error once in 3 hours, whichever group's or event's page it is on |
| Crash in someone's browser, Free clean-up failing | One summary a day, after 8 AM CT |
| "Alerts on" test | Once after each site release |
| A booking or upgrade email failed | Within about 5 minutes, or as soon as mail works again, with how many failed. Counts as an outage, so errors can't hold it back. Until then the `alert_queue` row says so, and Ops Watch reads the `mail` row every morning |

- **A failed email never sets off another one.** An alert our mail doesn't take waits as a row in `monitor_state` (`waiting:...`) and fairways-ops sends it later; a late alert says when it happened. A request email that fails, or gets no answer in 20 seconds, is kept the same way in a row of its own (`waiting:site:mail:...`), never reported by email on the spot. A check that went down and came back in the meantime gives one email with both.
- **When it is sent again.** Refused (Cloudflare gave a reason, like `E_DELIVERY_FAILED`): every 5 minutes. Cloudflare's own daily sending limit reached (`E_DAILY_LIMIT_EXCEEDED`): once an hour, so booking emails get the first places; an open admin page is still tried every 5 minutes. No clear answer: the email may have gone out, so with pauses that grow from 15 minutes to 4 hours (outages) or 6 hours (site errors). An alert is given up 3 days after its newest news, only while mail is failing.
- **At most 20 alert emails a day**, because alerts and booking emails share one sending limit: 10 for server errors, 5 for outages, backups and failed booking emails, 4 for tests, 1 summary (`LIMITS` in `functions/_alert_mail.js`, counted in `rate_limits`; a day starts at 6 PM CT, 7 PM in summer; the summary's early in the morning). Refused tries don't count. Past that, outages still come, at most one email an hour with everything in it. An open admin page is counted apart: 3 a day, then one an hour. Server errors wait until the next 6 PM; the tenth email says so.
- Strangers can report browser crashes, so those never use up another alert's place: at most 10 wait, web addresses are taken out, and they go only in the summary. At most 20 server errors wait. Past either number one line says there were more, and the rest are only in the logs.
- Database down: a site error is emailed once an hour per running copy of the site, and the monitor keeps its own alerts in memory until Cloudflare restarts it.
- **The site's alerts test themselves (FL-87).** Each build has a new id in `/version.json`. When it is new, fairways-ops makes the site send one email, "Fairways Live: site alerts on". Its request carries a one-time key, good for 10 minutes; only a fingerprint of it is stored, in `rate_limits`. Nobody has to test by hand after a release, and nobody else can start the test.
- What to read: `SELECT * FROM monitor_state WHERE check_id IN ('alerts', 'site_alerts', 'alert_queue')`. None of them ever says `down`.
  - `alerts` (the monitor): `ok` = our mail took its first email, `unproved` = not yet, `off` = the `MAIL_WORKER` binding is missing.
  - `site_alerts`: `ok` = this build's test email went out, `unproved` = not yet, or a build from before FL-90, or its version file can't be read for hours, `off` = the site has no `MAIL_WORKER` binding (one email says so).
  - `alert_queue`: no row or `ok` = nothing stuck, `waiting` = alerts mail didn't take or over the daily number, with the reason, `lost` = one was given up after 3 days (shown for 7 days).
- Also: 6 new errors go out at once per 10 minutes per running copy, more wait for the monitor's next run, preview deploys never alert, and scorecard, match and roster link keys are masked.
- Alerts are for errors only (FL-31). We never put names, emails, phones or notes in one. An email about a server error has the page's address (it can contain a group or event name), the kind of error and the place in our code; anything the error might quote is left out, and Cloudflare's logs have it. The daily summary passes on what browsers reported, cut short and without web addresses, under a line that says anyone can send that.
- Public addresses answer 400 to values of the wrong kind, never a server error (`tests/bad-input.test.mjs` asks every one).
- What alerts can't tell: that all of Cloudflare is down, or that an email Cloudflare took never reached the inbox.

## Request emails (FL-31)
- Booking and upgrade requests are always saved in the owner area (Booking requests card).
- When switched on, Chris also gets an email for each one (`functions/_mail.js`). Subjects carry no names ("New booking request", "Upgrade request: Crew"); details are in the body. Only Chris is emailed; the person asking never is.
- It is on (Dec 18, 2026). Pages builds refuse `send_email` bindings, so mail goes through a small separate Worker, `fairways-mail`, reached only by the `MAIL_WORKER` service binding in `wrangler.toml` (it has no workers.dev address and no routes). That Worker holds a `send_email` binding locked by `destination_address` to the public brand address chris@fairwayslive.com, which Email Routing forwards to Chris's inbox; Cloudflare refuses any other recipient on it, and the recipient never comes from the request. (Without the lock, on Workers Paid with fairwayslive.com set up for Email Sending, a binding can send to any address.) These mails count in the 3,000 a month included with Workers Paid: no charge at our volume. Its `/health` answers 503 if the binding is missing, so the daily mail check notices. A mail failure passes on only Cloudflare's error code, never an address. Its code is in `workers/fairways-mail/worker.js`; it was deployed through the Cloudflare API, not by the Pages build.
- To switch emails off, set `MAIL_ENABLED = "false"` in `wrangler.toml` and push.
- The Booking requests card also counts requests older than 24 months that never booked, with a list. Nothing is deleted; real deletes need Chris's yes.

## Approving a booking and the welcome email (FL-55)
- On a paid booking request in the owner area, **Approve and set up** opens a short panel (account name, web address, plan, organizer email, nonprofit price ($50 off an outing, 20% off a standard Course Season), founding $995 for Course Season booked by March 1, 2027). The nonprofit box starts ticked when the booking said nonprofit or park district (FL-97); it can be ticked or unticked by hand. The invoice amount is shown, for the booked package; Chris still sends the invoice himself.
- **Approve** (owner only, `POST /owner/api/leads/:id/approve`) makes the organization with the plan, adds the organizer login, marks the request booked and ties it to the new organization (`leads.org_id`), then emails the customer. A request already tied to an organization is refused, so a second press can't make a second account. Upgrade requests from Free groups are not approved here (change the plan on the group page).
- The welcome is plain text from `welcome@fairwayslive.com` ("Fairways Live"), Reply-To `chris@fairwayslive.com`, to the booking's own address only: sign-in at fairwayslive.com/manage with a one-time code, what happens next, invoice comes from chris@fairwayslive.com. Text is in `functions/_welcome.js`.
- It goes through the `fairways-mail` Worker, path `/welcome`, binding `CUSTOMER_MAIL` (Cloudflare Email Sending, locked to that one sender address). fairwayslive.com was onboarded for Email Sending on Dec 18, 2026; its DNS records (cf-bounce MX/SPF/DKIM, `_dmarc`) are managed by Cloudflare. The account is on Workers Paid ($5/month, already paid), which can send to any address with 3,000 emails a month included, then $0.35 per 1,000.
- If the send fails (or off the live site), the panel says why and offers **Send it from your own mail** (a mailto link with the same text). Booked requests show **Send welcome again**.
- Cloudflare Access: nothing to do by hand. The org member Approve adds is what lets the organizer sign in, through the External Evaluation rule on the "Organizers" policy (see "The two signed-in areas" above). The older token path (`CF_ACCESS_TOKEN`, `CF_ACCOUNT_ID`, `ACCESS_ORGANIZERS_GROUP_ID`) still works if ever set, but isn't needed.
- Worker deploys go through the Cloudflare API (Workers versions + deployments), not the Pages build. The Worker also answers `GET /health` with "ok".

## Security headers and caching
- Every API answer gets strict headers from `functions/_middleware.js` (no framing, no sniffing, no referrer).
- Pages get theirs from `public/_headers`. Scorecard pages are marked not to be indexed; the signed-in areas are by `functions/_area_gate.js`.
- The home page, `sw.js` and `/assets/*` are served `no-cache` so a deploy reaches phones straight away (this fixed the Dec 17 unstyled-site incident).
- The fonts (DM Sans, DM Serif Display) come from our own site: `src/fonts/`, with their free licenses (FL-92). Don't load them from Google again: `public/sw.js` would fetch them under our own security rule, which blocks it, and they'd be gone from the second page on. A phone saves the two a scorecard uses after the card itself; a card never waits for them.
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
- Each pass deletes the round and everything under it (teams, scores, games, bets, sponsors, view counts, audit rows), then any Free group with no rounds that is older than 72 hours (its courses, seasons and organizer logins too). Every statement checks `group_plan = 'group_free'` in SQL, so paid and upgraded groups are never touched. Upgrade a group (change its plan in the owner area) before its 72 hours run out to keep it.
- **When another organization made an event on the group's course**, the event needs the course, so each of those organizations first gets a copy of its own (same name, pars, handicaps and yards; "Name (2)" when it has that name already) and its events move to the copy. Events keep their own pars, so nothing on them changes. The copy is private: `courses.source = 'free'` keeps it out of the public course search and off every other organization's list, until the organizer gives it another name (`functions/_courses.js`). Copying and deleting are one step: if anything changes in between, nothing happens and the next pass tries again. A group that can't go is logged and skipped. Once copies exist, never undo the part that keeps them private.
- **A paid group set to Free (FL-115)** keeps its rounds from before the move for 30 days (or 72 hours after their last score, when that is later). Rounds it plays on Free have the usual 72 hours. The owner's area asks first and says what goes and when; the server refuses the change without that yes. Setting the group back to a paid plan within the 30 days loses nothing. With no rounds left after that, the group itself goes, with its courses, seasons and logins. Groups that started on Free have no `free_since` and never get the 30 days. The weekly backup leaves out every Free group, so these rounds are only in the copies from before the move.
- Upgrade requests hold the delete (FL-36). While a Free group has an open upgrade request (lead source `season_upgrade`, status new or contacted), its rounds don't expire and the sweep skips the group, scores included. The hold lasts up to 14 days from the group's first open request in the last 30 days, so repeat requests can't keep data forever. Set the group's plan in the owner area to keep it for good; marking the request booked or closed starts the normal 72-hour clock again (from the last score, so an old round clears on the next pass). Leads carry `org_id` from migration 0031; before it nothing is held. The owner's home lists held groups, and open upgrade requests sort first in Booking requests with the days left.
- `removed_rounds` keeps the group and round slugs and a hash of the scorer link for 90 days, so an old link can say what happened. No names or scores.
- The owner's home lists Free rounds waiting to be cleared, with a Clear them now button. `GET/POST /owner/api/free-retention`.
- Counts of what was cleared go to the Worker log (Cloudflare dashboard, golf-platform, Logs), never into an alert (FL-31).
- Backstop: D1 Time Travel can restore the database to any minute in the last 30 days (free).

## Backups and restore (FL-40)

**What is copied.** Every Monday at 3:29 AM CT the fairways-ops Worker (FL-38) runs `workers/fairways-ops/backup.js`. It copies paid organizations and everything under them (members, seasons, events, holes, teams, scores, bets, sponsors, game points, wolf picks, view counts), plus courses, course holes, booking requests, admin users, the migration record and the last 90 days of the change log.

**What is left out.** Free groups' rows (same rule as the 72-hour sweep, so Free data never leaves D1), `app_settings` (may hold an API key; no secrets are ever copied), and throwaway tables (`rate_limits`, `course_data_cache`, `removed_rounds`).

**Where it lives.** Workers KV namespace `FAIRWAYS_BACKUPS`, bound to fairways-ops as `BACKUPS`. Key `backup/YYYY-MM-DD.json.gz`, gzip JSON, kept 60 days (KV deletes old copies itself, so about 8 weekly copies). Free: one write a week is well inside the included KV usage. The namespace has no public route; only the ops Worker writes it. A copy over 20 MB is not written and sends an alert email. Any failure sends one with counts only. Status: `SELECT * FROM monitor_state WHERE check_id = 'backup'`.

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
- Every 5 minutes it checks four things on `SITE` (fairwayslive.com) and the owner's address:
  - **home:** `/` answers 200 with the app shell (`<div id="root">`) and the main `/assets/` script.
  - **board:** `MONITOR_BOARD` (one public paid leaderboard, a var in `workers/fairways-ops/wrangler.toml`) answers 200 JSON with an `event`.
  - **manage** and **owner:** each signed-in area's page and its API (`/api/me` under it) redirect to Cloudflare Access (`*.cloudflareaccess.com`), and the two areas not to the same Access application. The redirect is never followed, and no cookie or token is sent.
- Every hour at :07 it runs the Free 72-hour sweep (same code as the site, `functions/_free_retention.js`, up to 50 rounds). `FREE_RETENTION_ENABLED` in its wrangler.toml must match the site's.
- Every day at 5:17 AM CT it asks `fairways-mail` for `GET /health` (sends nothing).
- Alerts: a check that fails twice in a row sends ONE alert email ("Fairways Live: home page down"), and one "back up" email when it recovers. A single blip sends nothing. Two cases alert on the first failure: a signed-in area answering without the Access sign-in, even if only to refuse, or the owner's sharing the customers' application (URGENT), and the daily mail check (which can only be emailed once mail works, so read its row). The hourly sweep goes in the daily summary. Alerts carry the check name and a short reason (for example "HTTP 502" or "timeout"): no addresses, names, tokens or page text.
- State: D1 table `monitor_state` (migration 0037), one row per check (`home`, `board`, `manage`, `owner`, `sweep`, `mail`; also `alerts`, `site_alerts`, `alert_queue` and any `waiting:...` alerts, see Alerts) with status, failures in a row, last good and bad times and a short reason. The ops watch routine reads `SELECT * FROM monitor_state` with the D1 tool instead of fetching the site. Before the migration runs, the Worker keeps state in memory and still alerts.
- Deploy: run the migration (`node scripts/migrate.mjs --remote --dry-run`, then without `--dry-run`), deploy `fairways-mail` (for `/health`), then `fairways-ops`. From `workers/fairways-ops`, `npx wrangler deploy`; or `npx wrangler deploy --dry-run --outdir ../../dist-ops` and upload `dist-ops/worker.js` with its bindings and crons through the Cloudflare API (the Worker imports site code, so upload the bundle, not the source file).
- To silence it: comment out the cron in `workers/fairways-ops/wrangler.toml` and redeploy, or remove the Worker's triggers in the dashboard. To point the board check elsewhere, change `MONITOR_BOARD` and redeploy. Left empty, the board check is off and reports "off: no event set" (empty since Dec 21, 2026: no live paid event yet).
- To test an alert without breaking the site: deploy once with `MONITOR_BOARD` set to a made-up path; ten minutes later one "live leaderboard API down" email arrives. Set it back and the next run sends "back up". Chris gets both emails, so say so first.
- Optional, not set up: checking the Email Routing rule for chris@fairwayslive.com needs an API token with Email Routing Read as a `CF_API_TOKEN` secret. Without it the daily check covers only the mail Worker.
- Cost: free. Cron triggers and these requests (about 8,640 runs a month, 7 small requests each) are inside the Workers plan's included amounts.
