# Plans and what they unlock

There are two kinds of customer: **outings and courses** (Chris sets them up, invoiced) and **friend groups** (self-serve group plans).

## Outing and course plans (sold on the home page, paid by invoice)
| Plan | Price | What it is |
| --- | --- | --- |
| Outing | $249 | One event |
| Outing + On-site | $399 | One event, Chris there in person |
| Course Season | $1,500 | A course's events April to October. Founding rate $995 through March 1, 2027 |

In the code all of these are the **Full access** plan: no player limit and every feature on. An organization with no group plan set (including the old default value `free`) is Full access.

## Group plans (friend groups)
Defined in `functions/_season.js` (`GROUP_PLANS`); feature switches in `functions/_plan_limits.js` (`PLAN_FEATURES`).

| Plan | Price | Players per event | Your logo and colors | Sponsor logos | Double-points rounds | Count only best rounds | Custom points by place | Rivalries, partner records, past seasons |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Group Free | $0 | 2 | no | no | no | no | no | no |
| Foursome | $29 | 4 | no | no | yes | no | no | yes |
| Crew | $79 | 16 | yes | no | yes | yes | no | yes |
| League | $149 | no limit | yes | no | yes | yes | yes | yes |
| Full access | invoice | no limit | yes | yes | yes | yes | yes | yes |

How the limits work:
- An organizer who goes past a plan gets a clear "403" message naming the plan and what unlocks it. The owner is never blocked.
- Player count is distinct players across the event's teams. A change that adds no players (fixing a name) is never blocked.
- Free groups upgrade by sending a request from their season page. It is saved as a lead and Chris gets a phone alert. No payment is taken in the app.
- While that request is open (new or contacted), the group's Free rounds are kept instead of clearing 72 hours after the last score, for up to 14 days (FL-36). Set the plan, or mark the request booked or closed, to end the hold.

## Free rounds
"Start free" on the home page starts a live 2-player round right away: names, game, holes, optional pars. No email, no login. It is rate limited. The players can get a group code (like a few random words and a number) to find the round again from `/login`. Only a one-way hash of the code is stored. Every group plan (Free, Foursome, Crew, League) can get a group code from its scorecard (Get our group code), and a Free group's code keeps working when it moves to a paid plan. The owner or the group's organizer can turn a code off on the org page (Turn off group code); the group then makes a new one.
