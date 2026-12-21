# Plans and what they unlock

There are two kinds of customer: **outings and courses** (Chris sets them up, invoiced) and **friend groups** (self-serve group plans).

## Outing and course plans (sold on the home page, paid by invoice)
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
- **Founding rate:** $995 for the 2027 season when booked by March 1, 2027 (Central time). The home page hides the founding line after that day. `organizations.plan_founding` marks a founding course (owner only). A booking request's `leads.founding` is set by the server's clock, never by the form.
- **Nonprofits and park districts:** $50 off outings and 20% off the standard Course Season (Outing $249, Outing + On-site $449, Course Season $1,200). It doesn't stack with the founding rate. The booking form saves `leads.nonprofit` and an optional EIN (`leads.ein`, NN-NNNNNNN); otherwise they send their determination letter.
- Existing organizations keep their plan. Nothing changes until the owner picks a new plan.
- Refunds, nonprofit proof, travel and moving a date are in the runbook and invoice template (FL-42), not in code.

**Leagues (FL-51).** A course runs its leagues and outings in one organization. In Season settings, a season with "Only rounds picked for this league" on is a league: it counts only the rounds put in it (the League select per round, or when the event is made), and has its own public page at `/o/<org>/season?season=<id>`. Its rounds stay out of the plain date seasons, and outings stay out of every league unless picked. Leagues come with Full access and the League group plan.

## Group plans (friend groups)
Defined in `functions/_season.js` (`GROUP_PLANS`); feature switches in `functions/_plan_limits.js` (`PLAN_FEATURES`).

| Plan | Price | Players per event | Your logo and colors | Sponsor logos | Double-points rounds | Count only best rounds | Custom points by place | Rivalries, partner records, past seasons |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Group Free | $0 | 2 | no | no | no | no | no | no |
| Foursome | $29 | 4 | no | no | yes | no | no | yes |
| Crew | $79 | 16 | yes | no | yes | yes | no | yes |
| League | $149 | no limit | yes | no | yes | yes | yes | yes |
| Full access, Outing, Outing + On-site, Course Season | invoice | no limit | yes | yes | yes | yes | yes | yes |

How the limits work:
- An organizer who goes past a plan gets a clear "403" message naming the plan and what unlocks it. The owner is never blocked.
- Player count is distinct players across the event's teams. A change that adds no players (fixing a name) is never blocked.
- Free groups upgrade by sending a request from their season page. It is saved as a lead and Chris gets an email (the `fairways-mail` Worker to his inbox, FL-31). ntfy is for errors only. No payment is taken in the app.
- While that request is open (new or contacted), the group's Free rounds are kept instead of clearing 72 hours after the last score, for up to 14 days (FL-36). Set the plan, or mark the request booked or closed, to end the hold.

## Free rounds
"Start free" on the home page starts a live 2-player round right away: names, game, holes, optional pars. No email, no login. It is rate limited. The players can get a group code (like a few random words and a number) to find the round again from `/login`. Only a one-way hash of the code is stored. Every group plan (Free, Foursome, Crew, League) can get a group code from its scorecard (Get our group code), and a Free group's code keeps working when it moves to a paid plan. The owner or the group's organizer can turn a code off on the org page (Turn off group code); the group then makes a new one. A Free round is kept 72 hours after its last score, then deleted (FL-19; see [operations.md](operations.md)). Upgrading the group before then keeps it.
