# Scoring, games and standings

## Two kinds of scorecard
- **Team card** (`/score/<key>`): each team has its own link and enters its own scores. Used for stroke play, skins and similar where teams play their own ball. This is "distributed" scoring.
- **Group card** (`/match/<key>`): one link and one card for the whole group. Several phones (carts) can share it: each phone sends only the boxes it changed on a hole, so one cart never undoes another cart's newer score. Needed for games that compare players hole by hole (match play, nassau, wolf, bingo bango bongo, nine points, Jeff Martin).
- **Groups inside one round** (FL-50): a group card round (a 40-player league night, say) can be split into groups on the event page. Each group gets its own `/match/<key>` link that shows and scores only its players; the leaderboard, games and season table stay one round. The main link keeps starting, finishing and rematching the round, and lists the group links. Only for games that compare every player with the field (stroke play, Stableford, skins, net skins, nine points); Crew, League and Full access. "Group" here is not a flight (`teams.flight`, a division on the leaderboard).

The game list lives in `functions/_format_registry.js`, the single source of truth for which games exist and which card each needs.

## The games
| Game | In plain words |
| --- | --- |
| Stroke play | Total strokes over the round, gross or net |
| Match play | Best net score wins each hole; ties split |
| Skins | Lowest score alone wins the hole; ties carry over |
| Net skins | Skins on net scores; handicap strokes fall on the hardest holes |
| Bingo / Bango / Bongo | First on the green, closest to the pin, first in the hole: a point each, awarded by hand |
| Nassau | Front 9, back 9 and overall, each its own match |
| Wolf | A rotating wolf picks a partner or goes alone |
| Nine points | 9 points a hole, split by finishing order |
| Jeff Martin | Private: Chris's family game. Hidden from customers; only the owner and orgs he set it up in can use it (Dec 21, 2026) |
| Stableford | Points on each hole against par; most points wins |

Side-game points (presses, multipliers) are kept per event (`bet_config_json`, `event_bets`). No money is handled. `bet_config_json.settle_enabled` is the per-event switch for the points tally (FL-29): missing means on for Foursome, Crew and League groups and off for outings and Free (`functions/_settle_policy.js`).

## Entering scores
- Strokes per hole must be 1 to 20.
- Scores save straight away when there is signal. Without signal they wait in a queue on the phone and send when it comes back; the pill at the top shows what is waiting.
- A team can submit its card, which locks it.
- Hole score changes are written to the audit log.

## Leaderboard order (stroke play)
From `functions/_leaderboard_rank.js`:
1. Teams that have not posted a hole sit below everyone who has.
2. Lower score to par wins.
3. Same score: more holes played ranks higher.
4. Both finished and level: card-off on the last 9, then last 6, last 3, last hole.
5. Still level: whoever posted first stays ahead. A full tie after the card-off shows as a shared place.

The leaderboard API is cached at the edge for 5 seconds, so the page is never more than a few seconds behind.

## Season standings
From `functions/_season.js`. Any completed round of any game can count toward a group's season.
- Each round's main game decides the finishing order (the organizer can pick which game; otherwise Jeff Martin, then Stableford, then stroke play, and so on).
- Every player on an entry gets that entry's points.
- Points rule, set per season: **beat the field** (1 point for every entry you finish ahead of, half for a tie) or **points by place** (for example 5, 3, 2, 1; last place gets 0).
- Optional: show-up points, a weight per round (2 = double points), and "best N rounds count".
- Players are matched by name; the organizer can add aliases ("chris m" = "Chris Martin").
- A season started in December belongs to next year but starts Dec 1, so a December round counts.
- Leagues (FL-51): a season with `picked_only = 1` counts only completed rounds whose `events.season_id` is that season (its dates still apply if set). A plain date season leaves out rounds put in a league, so no round counts in two tables. All time counts every round. Deleting a league frees its rounds; no scores change.

## No signal on the course
From `src/offline/`. A score is always tried live first.
- If the phone has no signal (or the server answers 5xx, 408, 425 or 429), the score is saved on the phone (IndexedDB) and the screen says "saved locally". It survives closing the tab.
- The phone retries on its own: when signal comes back, after any good save, and every 30 seconds. Waits grow from 2 seconds up to 1 minute between tries.
- One saved entry per scorecard and hole: a second offline save of the same hole replaces the first one in the queue.
- A real refusal (any other 4xx, like a locked card or a round that isn't live), or 8 failed tries, marks the entry failed. The bar shows "N didn't sync, tap to retry".
- Team card best ball (FL-50): each player's score is saved the same way; the server works out the team score when it syncs.
- Group card: after an offline save the phone treats what it saved as its new starting point, so changing a box back later still gets sent.
