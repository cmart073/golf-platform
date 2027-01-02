# Plans and what they unlock

There are two kinds of customer: **outings and courses** (Chris sets them up, invoiced) and **friend groups** (self-serve group plans).

## Outing and course plans (sold on `/outings`, `/courses` and `/pricing`, paid by invoice)
Plan ids in `functions/_season.js` (`GROUP_PLANS`); dates and founding rules in `functions/_pricing.js` (FL-56). Every one of these has all of Full access's features.

| Plan id | Plan | Price | What it is |
| --- | --- | --- | --- |
| `outing` | Outing | $299 | One event: one course, one date. A multi-day event counts as one |
| `outing_onsite` | Outing + On-site | $499 | Same, with Chris there in person (on-site for local events; farther away by arrangement) |
| `course_season` | Course Season | $1,500 | A course's events April 1 to October 31, with 1 on-site event day included (extra days $250 each); renews at $1,500 |
| `full` | Full access | invoice | Anything else Chris set up; no limits |

Rules the app holds an organizer to (the owner is never blocked):
- **Outing, Outing + On-site:** one top-level event plus one test draft. Round 2 and later of a multi-day event don't count. A third event, a clone or a rematch gets a 403 with `book_plan` and a "Book another outing" link to the booking form. The test draft can't go live while the event is live or completed.
- **Course Season:** `organizations.plan_ends_on` (YYYY-MM-DD). When the owner picks Course Season with no date, it is set to October 31 of this Central-time year (next year's after Oct 31). The day after the end date no new events are made and nothing goes live (403 with `renew: true`); every event and result stays viewable and exportable. The org page shows "Season ends Oct 31" from 61 days before, and "Season ended" after. AdminHome lists seasons ending in the next 30 days (owner only).
- **Founding rate:** $995 for the 2027 season when booked by March 1, 2027 (Central time). The site hides the founding line after that day. `organizations.plan_founding` marks a founding course (owner only). A booking request's `leads.founding` is set by the server's clock, never by the form.
- **Nonprofits and park districts:** $50 off outings and 20% off the standard Course Season (Outing $249, Outing + On-site $449, Course Season $1,200). It doesn't stack with the founding rate. The booking form saves `leads.nonprofit` and an optional EIN (`leads.ein`, NN-NNNNNNN); otherwise they send their determination letter.
- Existing organizations keep their plan. Nothing changes until the owner picks a new plan.
- Refunds, nonprofit proof, travel and moving a date are in the runbook and invoice template (FL-42), not in code.

**Leagues (FL-51).** A course runs its leagues and outings in one organization. In Season settings, a season with "Only rounds picked for this league" on is a league: it counts only the rounds put in it (the League select per round, or when the event is made), and has its own public page at `/o/<org>/season?season=<id>`. Its rounds stay out of the plain date seasons, and outings stay out of every league unless picked. Leagues come with Full access and the League group plan.

## Group plans (friend groups)
Defined in `functions/_season.js` (`GROUP_PLANS`); feature switches in `functions/_plan_limits.js` (`PLAN_FEATURES`).

| Plan | Price | Players per event | Your logo and colors | Sponsor logos | Double-points rounds | Count only best rounds | Custom points by place | Rivalries, partner records, past seasons |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Group Free | $0 | 4 | no | no | no | no | no | no |
| Foursome | $29 | 4 | no | no | yes | no | no | yes |
| Crew | $79 | 16 | yes | no | yes | yes | no | yes |
| League | $149 | no limit | yes | no | yes | yes | yes | yes |
| Trip pass | $99 | 24 | no | no | no | no | no | no season table |
| Full access, Outing, Outing + On-site, Course Season | invoice | no limit | yes | yes | yes | yes | yes | yes |

A Free round has match play, stroke play and skins. Every other group game (Nassau, wolf, nine points, bingo bango bongo) comes with Foursome and up, and so do sides in any of them (2 v 2, 1 v 2; docs/scoring.md). Pages that name one say so and send people to a plan that has it (FL-92; `FREE_ROUND_GAMES` in `functions/_seo_pages.js`, checked by `tests/smoke/offers.spec.mjs`). Nassau, wolf, match play, nine points and bingo bango bongo need everyone on one card, so they can't run beside an outing where each team has its own card; skins and net skins can.

How the limits work:
- An organizer who goes past a plan gets a clear "403" message naming the plan and what unlocks it. The owner is never blocked.
- Player count is distinct players across the event's teams. A change that adds no players (fixing a name) is never blocked.
- Free groups upgrade by sending a request from their season page. It is saved as a lead and Chris gets an email (the `fairways-mail` Worker to his inbox, FL-31). No payment is taken in the app.
- While that request is open (new or contacted), the group's Free rounds are kept instead of clearing after 72 hours, for up to 14 days (FL-36). Set the plan, or mark the request booked or closed, to end the hold.

## Trip pass (FAIR-69)
Plan id `trip`, $99 for one trip (bachelor party, buddies trip, member-guest weekend). One event of up to 4 days, all within one week of the first day played; a round or date change outside that week is refused. Up to 24 players. Scrambles, shotgun starts, a starting hole for each team and teams of 3 to 4 are allowed (play groups too), on the server and on the new event page (FL-88); a team of 5 is refused in the Trip pass's own words. No logos, sponsors, rematch, nonprofit price or season table. The trip stays scoreable 30 days after its last day (once a day is finished, or has 9 holes scored; a trip set up early never runs out before it's played), then turns read-only (score and round writes get a 423 "read-only" message); nothing is deleted.

**Days 2 to 4 (FAIR-86).** The trip runs its own days from the main scorecard link; nobody has to sign in or wait for approval. After Finish round, the card shows "Start Day 2" with a date and an optional different course (name, 9 or 18 holes, pars).
- The new day has the same players, teams, games and handicap strokes, no scores, and is live at once. Play groups come along with new links. Rules and copying: `functions/_trip.js`, `tripNextDay` in `functions/_plan_limits.js`, `addRoundStatements` in `functions/_multiday.js` (the admin Rounds card uses the same copy).
- **Set up early, play later.** The week starts with play, not with the booking. A trip's day whose date has passed takes the date its first score is typed (`datePlayedDay` in `functions/_trip.js`), and a name like "Round on Dec 28" follows it. Until Day 1 is finished, a new hole two or more days later moves it again, so trying one hole at home doesn't use up the week. It only moves forward, and never once a later day has scores. A later day keeps the date the group picked. The organizer can still set any date in the admin. The 14-day hold is separate: a held trip played after it still needs approval first.
- Days are rounds of one event, so the leaderboard has a tab for each day and a Total for the trip, and the pass still counts as one event.
- The date offered is today, or tomorrow when the last day is today. It can't be before the last day played or past the week. Two rounds on one date count as two of the 4 days.
- A fifth day, or any day once the week is over, is refused with a plain sentence (403, no `upgrade`). A Trip pass is never pointed at a season plan.
- Tapping Start twice, on two phones, or on an earlier day's card opens the day that is already there. An earlier day's card shows "Open Day 3".
- The 14-day hold covers every day: once a held trip locks, no new day starts.
- The group code opens the day being played. Days an organizer adds in the admin start from the scorecard too.
- A day keeps the first day's game and teams. Changing the format between days is done in the admin.

## Paid groups play now, invoice after (FAIR-70, FAIR-76/77)
A Foursome, Crew or Trip pass booking gets a one-time start link on the thanks screen, so the group can play the same day. League stays request-only.
- The group is made on its paid plan right away and **held 14 days** (`organizations.plan_pending`, `plan_hold_until`, migration 0038) while Chris approves and invoices it. A held group is never Free, so the 72-hour sweep never touches it.
- The start form takes as many names as the booked plan allows (Crew 16, Trip 24, with optional scramble teams of 2 to 4 for a trip). The cap comes from the booking on the server, never from the form. More than 4 players play stroke play.
- The start link is kept in that browser tab for 24 hours, so a refresh doesn't lose the form. It is used up once the group starts.
- Signal lost as it starts (FL-102): the phone sends a long random key with the start (`src/lib/pressKey.js`) and keeps it in the tab until an answer is in. Pressing start again with that key gives the round the first press made, with its scorecard and its group code, for 24 hours. Without that key a used link stays used. The names are the ones typed the first time; the page says so when they differ.
- Signal lost while booking (FL-106): sending it again is the same booking, with the same start link. A typo put right, or another plan picked, changes that booking; what it said before stays under its note as "[Sent first as]", and Chris gets a "Booking request changed" email.
- Limits: one held start per email and per network every 30 days, 20 a day site-wide. Over a limit, the booking is saved as a normal request with no instant group.
- A repeat booking from the same email gets no new link; the thanks screen points to the group code, and the admin list marks it as a duplicate. Approve refuses a second group for that email unless the owner ticks "Make a second group anyway". Nothing is merged or deleted.
- Chris presses Approve as for any booking: the hold ends, the organizer is added, the welcome email goes out, the same links keep working. If he closes the request or the 14 days pass with no approval, the group **locks**: pages stay open, but new scores and rounds get a 423 "locked until Chris approves its invoice". Nothing is deleted. The scorer shows "Waiting on your invoice" with the lock date.

## Free rounds
The start page (`/start`, FL-94) starts a live round for 2 to 4 players right away: two names, the game, skins, one button. "Add a player" brings the third and fourth; course (one box, saved courses bring their pars), holes, strokes and group name sit behind one line. No email, no login. Every "start free" link uses `src/lib/startLinks.js`; the older address `/?plan=free#book` is sent on from the home page with the rest of the link kept. A group that just booked Foursome, Crew or Trip pass starts on the same page with its plan's player limit. What the form checks is in `src/lib/startCheck.js`; the server (`functions/_free_start.js`) has the last word. It is rate limited. The players can get a group code (like a few random words and a number) to find the round again from `/login`. Only a one-way hash of the code is stored. Every group plan (Free, Foursome, Crew, League, Trip pass) can get a group code from its scorecard (Get our group code), and a Free group's code keeps working when it moves to a paid plan. The owner or the group's organizer can turn a code off on the org page (Turn off group code); the group then makes a new one. **The round's date (FL-88).** A round the group started itself, on Free, Foursome, Crew or League, counts on the day it's played: when its date has passed, the first score moves the date, and a name like "Round on Dec 28" with it. That covers a round made on booking day and a Rematch tapped right after the last round. A new hole two or more days later moves it again while less than half the round is played. It only moves forward, and an event an organizer set up keeps the day they picked. `datePlayedDay` in `functions/_trip.js`.

With no group name typed, the group is named after its golfers with first names and a letter ("Mike J. & Dave S.", FL-114), since that name is on public pages. A Free round is kept 72 hours after its last score, or 72 hours after the start if nobody scores, then deleted (FL-19; see [operations.md](operations.md)). Upgrading the group before then keeps it.
