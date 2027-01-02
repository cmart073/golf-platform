# What Fairways Live is and who uses it

Fairways Live (fairwayslive.com) is live scoring for golf outings, course events, leagues and friend groups.
Players enter scores on their phones, everyone watches a live leaderboard, and the organizer gets results at the end.
No app to install: it is a website that works on a phone, and it keeps working offline on the course and catches up when signal comes back.

## The people

- **Owner (Chris / Fairways Live):** sets up customers, sees every organization, can go past any plan limit. Works in an area of their own, apart from the customers'.
- **Organizer:** runs events for one organization (a charity outing, a course, a league). Signs in at `/manage` and sees only their own organizations (`org_members`).
- **Scorer / player:** gets a scorecard link (or scans a QR code). No account. The link itself is the key.
- **Spectator:** opens the public leaderboard, TV screen or results page. Read only.
- **Free group:** 2 to 4 friends who start a round themselves at `/start`. No account; they get a scorecard link and can get a group code to come back later. A Free round is deleted 72 hours after its last score, or 72 hours after the start if nobody scores.
- **Team captain:** on outings, gets a roster link from the organizer to type in player names before the day. Names only, no scoring.

## The screens

### Public (no sign-in)
| Path | Screen | Who |
| --- | --- | --- |
| `/` | Home page: a practice hole and the three ways in | Everyone |
| `/start` | Start a free round, or the first round of a plan just booked | Everyone |
| `/outings` | Outings: the organizer sees their own event on a sample TV board | Everyone |
| `/courses` | A season of events at one course | Everyone |
| `/pricing` | Two taps to the right plan, and every plan in a list | Everyone |
| `/sample` | A made-up board to play with, on the phone or as the TV shows it | Everyone |
| `/book` | Booking form for every paid plan. Old `/?plan=...#book` links land here | Everyone |
| `/login` | The way in: the round this phone knows, a group code, or a pasted scorecard link. Organizers have their own button to `/manage` | Golf groups (any group plan), organizers |
| `/group/<link key>` | The group's page: the round that's on, past rounds, season table, code. The key is the group's main scorecard link (FL-101) | Golf groups |
| `/group/<link key>/start` | Start the next round: who's here, game, course | Crew, League, Foursome |
| `/score/<link key>` | Team scorecard: one card per team | Players |
| `/match/<link key>` | Group scorecard: one card for the whole group (match play, wolf, nassau and similar) | Players, Free groups |
| `/o/<org>/e/<event>` (also `/leaderboard`) | Live leaderboard | Everyone |
| `/o/<org>/e/<event>/tv` | Big-screen leaderboard for the clubhouse | Clubhouse TV |
| `/o/<org>/e/<event>/results` | Results recap after the round: podium, standings, side-game winners, sponsor thank-yous, print to PDF | Organizer shares it |
| `/o/<org>/season` | Season standings for a group; upgrade request panel for Free groups | Groups, leagues |
| `/roster/<link key>` | Team roster fill-in: names only, closes once the team posts its first score (FL-6) | Team captains |
| `/embed/o/<org>/e/<event>` | Small read-only leaderboard for the organizer's own website; the only page allowed inside another site's frame (FL-20) | Visitors to the organizer's site |
| `/golf-groups`, `/skins`, `/match-play`, `/nassau`, `/golf-trips` | Plain pages for people searching for those games, with the same rules text the scorecard shows (FL-71) | Search visitors |
| `/privacy`, `/terms` | Legal pages (final text FL-27/28, Dec 18, 2026, not yet reviewed by a lawyer). Forms that send a request carry an agree line, and scorer, leaderboard, TV and results pages link both | Everyone |

### Customer area (behind Cloudflare Access)
| Path | Screen |
| --- | --- |
| `/manage` | The organizations you organize |
| `/manage/org/<id>` | One organization: events, courses, season settings, plan and how much of it is used |
| `/manage/wizard` | New event in three questions: what kind of day, where and when, who's playing (FL-103). The owner's area has the longer step-by-step setup |
| `/manage/event/<id>` | One event: teams and links, games, sponsors (including hole sponsors), status (draft, live, completed), share results |
| `/manage/event/<id>/qr-pack` | Printable QR sheets: cart signs per team and a clubhouse leaderboard sign |
| `/manage/event/<id>/audit` | Who changed what in this event |
| `/manage/event/<id>/print` | Printable results for the organizer |
| `/manage/event/<id>/sponsor-report` | Printable page-opens report, one page per sponsor (FL-32) |

### Owner area (owner.fairwayslive.com, behind its own Cloudflare Access application)
| Path | Screen |
| --- | --- |
| `/owner` | Booking requests with Approve and set up, Free groups and rounds, every organization, organizer logins, course data key |
| `/owner/org/<id>`, `/owner/event/<id>` and the rest | The customer's own screens, for any customer, plus the plan, season end date and founding rate |

## How an event goes, start to finish

1. Owner or organizer creates the organization and course (hole pars, handicap order, optional course data lookup).
2. Three questions make the event. The kind of day sets the games, team size, start and handicaps, and any of it can be changed. Teams can come later.
3. Each team gets a scorecard link; the QR pack prints them as cart signs.
4. Organizer sets the event live. Players score hole by hole; the leaderboard updates every few seconds.
5. Organizer marks it completed. The results page and printable results are ready to share.
6. If the organization tracks a season, the finished round adds points to the season table.
