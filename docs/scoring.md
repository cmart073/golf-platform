# Scoring, games and standings

## Two kinds of scorecard
- **Team card** (`/score/<key>`): each team has its own link and enters its own scores. Used for stroke play, skins and similar where teams play their own ball. This is "distributed" scoring.
- **Group card** (`/match/<key>`): one link and one card for the whole group. Several phones (carts) can share it: each phone sends only the boxes it changed on a hole, so one cart never undoes another cart's newer score. Needed for games that compare players hole by hole (match play, nassau, wolf, bingo bango bongo, nine points, Jeff Martin).
- **Groups inside one round** (FL-50): a group card round (a 40-player league night, say) can be split into groups on the event page. Each group gets its own `/match/<key>` link that shows and scores only its players; the leaderboard, games and season table stay one round. The main link keeps starting, finishing and rematching the round, and lists the group links. Only for games that compare every player with the field (stroke play, Stableford, skins, net skins, nine points); Crew, League and Full access. "Group" here is not a flight (`teams.flight`, a division on the leaderboard).

The game list lives in `functions/_format_registry.js`, the single source of truth for which games exist and which card each needs.

## The games
| Game | In plain words |
| --- | --- |
| Stroke play | Total strokes over the round, gross or net. Needs a score on every hole |
| Match play | Best net score wins each hole; ties split. A hole left blank is lost once the round is finished |
| Skins | Lowest score alone wins the hole; ties carry over |
| Net skins | Skins on net scores; handicap strokes fall on the hardest holes |
| Bingo / Bango / Bongo | First on the green, closest to the pin, first in the hole: a point each, awarded by hand |
| Nassau | Front 9, back 9 and overall, each its own match. Nine holes are one match |
| Wolf | A rotating wolf picks a partner or goes alone: the pair 2 each, opponents who beat them 3 each, a lone wolf 4, a beaten lone wolf gives the others 2 each (GolfNewsNet's points; `WOLF_POINTS` in `_game_scoring.js`) |
| Nine points | 9 points a hole inside each playing group: 5, 3, 1 for three, 5, 3, 1, 0 for four; ties share |
| Jeff Martin | Private: Chris's family game. Hidden from customers; only the owner and orgs he set it up in can use it (Dec 21, 2026) |
| Stableford | Points on each hole against par; most points wins |

Side-game points (presses, multipliers) are kept per event (`bet_config_json`, `event_bets`). No money is handled. `bet_config_json.settle_enabled` is the per-event switch for the points tally (FL-29): missing means on for Foursome, Crew and League groups and off for outings and Free (`functions/_settle_policy.js`).

### One way to work a round out (FL-107, FL-108)
`roundResults()` in `functions/_round_results.js` works out every result: the group scorecard (on the phone, with no signal too, through `src/lib/cardRound.js`), the public leaderboard, TV, embed and results page, the organizer's page, the tally, the season table and the download. Don't call `computeGameResults` from anywhere else. `src/lib/gameView.js` lists each game's parts and presses for every screen. `tests/games-screens.test.mjs` plays 300 random rounds and fails when two screens disagree; `tests/games-right.test.mjs` holds the published rules. Nothing is stored: a result is worked out each time a page opens, so a changed rule also changes how finished rounds read.
- **Strokes** are whole strokes on real holes (Rule 3.2c), by the card's hole handicaps. A card without a full set uses a default order (`defaultStrokeOrder` in `functions/_strokes.js`): odd numbers on the front nine, even on the back, par 5s first and par 3s last, from the middle of each nine outwards. The scorecard says who gets a stroke on which hole. The group can copy its club's numbers in from the main link until the round is finished (`PUT /api/score/match/<key>/stroke-order`; this round only, the course isn't changed).
- **One switch**: `events.use_handicaps`. Off means no strokes in any game. Match play, Nassau, Wolf and nine points give the difference from the lowest handicap; stroke play, Stableford and net skins give everyone their own. Plain skins is gross. Stroke play part way counts the strokes used so far.
- **The game a round is about** (`MAIN_ORDER` and `mainBoard()` in `_round_results.js`): Jeff Martin, Stableford, stroke play, match play by holes won, Nassau by its overall match, nine points, Wolf, Bingo Bango Bongo, net skins, skins: the first one the round plays. It ranks the main table (`rank_by`), the TV, the embed and the results, and decides the season, "Dave won" on the group's page and the share text. A group that picks only side games gets no stroke play added. Groups that started such a round before this was fixed have stroke play in their list and go by strokes: nothing tells them apart from a group that picked both.
- **Presses** run on the bet they were called on, over the holes still to be played in the order they're played: front nine holes, back nine holes, or all that's left. In a shotgun that starts on 10, a press on 3 runs to 9. A press past its bet is refused. A skins press is a second skins game. A group that walks off 10 without a shotgun set up can't tell the card so; its order is 1 to 18.
- **Blank hole**: a ball picked up, or a score nobody typed. While the round is on it waits, and the scorecard says what it will count as, for holes that player has played past in the order they play them (`past`), never for holes still to come in a shotgun or for a slower group. Finished: lost in a match, the worst score in skins, net skins, nine points and Wolf, and no place in stroke play. Two things count sooner: in a Wolf pair the other ball counts right away, and in skins and net skins a blank is the worst score once that player has a score on a hole they play later, so the card never promises more skins than the next hole pays. Type the score after all and it counts like any other. Stableford needs nothing: no score is no points. A hole nobody scored counts for nobody, and somebody without a single score isn't in the round. Somebody who goes home early has blanks too: with two others tied on a skin it changes nothing, in nine points they are last on those holes.
- **Stroke play needs every hole** (Rule 3.3c, `roundEnd()` in `_game_scoring.js`). Once the round is finished:
  1. Played to the end, so somebody has a score on the last hole they play (18 or 9, in a shotgun the hole before their start): everybody needs a score on every hole.
  2. Nobody has one there, so rain or dark stopped it: a group's own last hole is the end of its round. The holes before it are needed, that one itself isn't, because some putt out in the dark and some don't. Groups that stopped after different holes are compared by score to par, whoever got further. Somebody who went home while the group played on has no place.
  3. A hole nobody has a score on was closed, and isn't needed, when two sides or more played past it. With one side past it, that side picked up. One side alone in the round misses nothing.

  A group is a play group, each team with its own card, or everybody on the one card; in a shotgun, those who started on the same hole. More than four golfers on one card (every Trip pass round, or "Use one card instead") are several groups and nobody said who is in which, so there each side goes by its own last hole. Golfers are counted, not teams, and only those with a score. Somebody who went home from such a card keeps a place in a round that was stopped, because that looks the same as a group that was behind; the finish question names them with their last hole (`sooner`, two holes or more behind the furthest). Who has no place stands below the others with their score and a line that says which hole. They don't win, and in the season they get no points for a place (show-up points they do). A round can end without a winner. When it was stopped the results say "The round stopped early. Places go by score to par on the holes played." The scorecard, a team's own card and both finish questions say beforehand who gets no place. Every ending is a row in `tests/games-right.test.mjs`. Doesn't touch the Jeff Martin game.
- **Trip total in strokes** (`combineRounds`): whoever missed a day, or a hole of a finished day, has no place and stands below those who played them all (Rule 3.3). A day still on isn't missed yet. Points, holes won and skins just add up. Level players share the place, in strokes once every day is over, also when rain or dark left one of them a hole further.
- **Nine holes and strokes given for 18**: nothing is halved. The start page and a trip's next day say how many strokes fall on these nine, and the group can change them.

### Partner matches: 2 v 2 and 1 v 2 (FL-79)
For match play and Nassau with exactly three or four single golfers. `functions/_partners.js` works it out, `roundResults()` calls it, `tests/partners.test.mjs` has the worked examples.
- Every golfer stays an entry with their own scores. Who plays together is in the round's settings: `events.bet_config_json.partners = { sides: [[[id, id], [id, id]]], out: {} }`. No column, no migration.
- **A hole:** the side's lower net score counts. One partner without a score: the other's counts. Nobody on a side has one: that side loses the hole. Nobody in the match has one: it counts for nobody.
- **Strokes:** the lowest of the three or four gets none, the others the full difference.
- **Won while the round is on** only when a side is further ahead than the holes that are still open. A hole is settled when all in the match have a score on it, or both sides have a ball and somebody has a score on a later hole.
- **Stopped early** (rain, dark, going home): after Finish the side that's up on the holes played has won, "1 up after 13 holes". Level is halved. A hole only one side holed out on counts as lost; clear that score to leave the hole out. Stroke play's rule about missing scores doesn't touch a match.
- **Going home:** the partner plays on alone. Both gone: the holes they miss are lost.
- **Taken off the round:** name, strokes, scores and presses are copied to `partners.out` in the same step that deletes the entry. They count in the match and its points tally only. Nobody has a score yet: the sides are cleared.
- **A press** belongs to the side. The same bet on the same hole by both partners is one press.
- **Nothing is picked for them.** A group that asks for sides picks who plays together before the round can start, and the pairs stand beside the Start button. A name that changed asks again.
- **Changing sides** counts the round again from hole 1. Refused with a press on, after somebody was taken off, and once the round is finished.
- **Points tally:** each match, Nassau bet and press is one value for each golfer. The one alone in 1 v 2 plays both, so wins or loses two.
- **Season:** the two sides are two entries: 1 for the win, 0, and half each when halved.
- **Partners who switch** (2 v 2, match play without a Nassau): `sides` holds all three pairings, in the order they are played. Three matches of six holes each, three on a nine hole round, by the holes as they play them. Nothing carries over. Who won most of the three matches wins the day, a halved one is half, level golfers share the place. A match somebody began counts when rain stops the round, one nobody began counts for nobody. A press ends with its match. Changing it is refused once the first match is done. Season: four golfers placed by matches won. On a trip such a day makes the total go by strokes.
- **Plans:** sides start at Foursome. Free has none: its pages don't show them and the server says no (Chris, Jan 1, 2027: "Paid only"). `SIDE_GAMES` in `functions/_plan_limits.js` is the one line that decides.

## Entering scores
- Strokes per hole must be 1 to 20.
- Tap a number and it's saved (FL-93). There is no box to type in and no Save button. The pad offers the likely numbers for the hole's par; "Other" has 1 to 20 and "Clear this score".
- **Undo** takes back the last tap, for a minute, also back to blank. It goes away once that score has changed in some other way or the card is locked.
- When the tap fills the hole, the page goes on to the next hole that still needs a score. It stays when an older hole was fixed, when a pick is still missing (Bingo Bango Bongo, Wolf) and with Jeff Martin; a "Go to hole N" button is there then. A tap in the moment after the page turned by itself is ignored, so it can't land on the wrong hole.
- A card opens on the hole after the last one played, in play order, or on that hole if someone is still missing there. A hole left out on purpose (a pick-up) doesn't pull it back.
- **Press** asks who pressed, says what it does, then confirms.
- Without signal scores wait on the phone and send when it comes back; the chip at the top shows what is waiting.
- A team can submit its card, which locks it.
- Hole score changes are written to the audit log.

## Leaderboard order (stroke play)
From `functions/_leaderboard_rank.js`:
1. Teams that have not posted a hole sit below everyone who has. In a finished round, teams with a hole missing come just above them, without a place.
2. Lower score to par wins.
3. Same score: more holes played ranks higher.
4. Both finished and level: card-off on the last 9, then last 6, last 3, last hole.
5. Still level: whoever posted first stays ahead. A full tie after the card-off shows as a shared place.

The leaderboard API is cached at the edge for 5 seconds, so the page is never more than a few seconds behind.

## Season standings
From `functions/_season.js`. Any completed round of any game can count toward a group's season.
- Each round's main game decides the finishing order (the organizer can pick which game; otherwise Jeff Martin, then Stableford, then stroke play, and so on, the same order as the leaderboard; Nassau goes by its overall match).
- In stroke play a card with a hole missing has no place: it counts as finishing behind everyone who has one.
- Every player on an entry gets that entry's points.
- Points rule, set per season: **beat the field** (1 point for every entry you finish ahead of, half for a tie) or **points by place** (for example 5, 3, 2, 1; last place gets 0).
- Optional: show-up points, a weight per round (2 = double points), and "best N rounds count".
- Players are matched by name; the organizer can add aliases ("chris m" = "Chris Martin").
- A season started in December belongs to next year but starts Dec 1, so a December round counts.
- Leagues (FL-51): a season with `picked_only = 1` counts only completed rounds whose `events.season_id` is that season (its dates still apply if set). A plain date season leaves out rounds put in a league, so no round counts in two tables. All time counts every round. Deleting a league frees its rounds; no scores change.

## No signal on the course
Rebuilt as one piece in FL-84 (Dec 2026). Code: `src/offline/` on the phone, `functions/_typed.js` on the server.

**On the phone**
- Every tap (scores, Bingo Bango Bongo, Wolf, Press, your hole, mulligans) is stored on the phone first (IndexedDB) and then sent. Closing the page, a dead spot or a slow server doesn't lose it. The line at the bottom says "saved" once the server has it, or "saved on this phone" after 3 seconds without an answer.
- One waiting entry per card and hole, with one value per box. Changing a box again replaces that value only. Only boxes this phone changed are sent, never blank or unchanged ones, so two phones can each enter a player on the same hole.
- Up to four holes send at the same time, each with a time limit (15 to 45 seconds), so a stuck one doesn't hold up the rest. A box changed while it's being sent goes again with the new number.
- No signal, 5xx, 408, 425, 429 and a wifi sign-in page are tried again for as long as it takes: when signal comes back, when the page is looked at again, after any save that gets through, and on a timer (2 to 30 seconds).
- A refusal from the server (round closed, link replaced) stays on the phone with its reason and is tried again now and then; while the page is open it looks every 15 seconds if the round is open again. The chip says "N didn't go in". The list that opens names the hole, the player, the score and the reason. Only "Remove" there takes a score off the phone.
- If the organizer makes a new link, opening it on the same phone shows what still waits for the old one, and moves it over once the old link has refused it.
- If the phone can't store a score (no room left, some private windows), it still sends, but only while that page stays open. The page says "Keep this page open", asks before it closes, and stores the score as soon as there is room.
- Scores only send while a page of the site is open. What's left goes out the next time any page of the site is opened on that phone.

**On screen**
- The card is the server's card plus what still waits on the phone (dotted underline). The phone keeps its own copy of the last card, so it opens with no signal and shows every saved score.
- "Invalid link" only appears when the server says so. With no signal the page says that, and opens by itself later.
- Submit final and Finish round first send everything on that phone for that card, from an older link too, and don't lock the round while something waits. Only a score for a player the organizer took off the card doesn't hold them up, because it can never count. They can't know about scores waiting on another phone.
- A scorecard that stays blank (its script didn't load, or stopped with an error) opens itself again, three times at most, then shows a "Try again" button. That small script sits in `index.html`; its hash is in `public/_headers`, and `tests/blank-page.test.mjs` fails if the two don't match.
- The site's page and its files are kept as a set (`public/sw.js`), from the first visit. A new version replaces the set only once all of it has arrived.

**Two phones, one box: typed last wins** (Chris, Dec 26, 2026)
- Each save carries the time the box was typed, in the server's time. The phone works out how far off its own clock is from the `X-Server-Time` header on every scorecard answer.
- The server keeps the winning time per box in `score_stamps` and leaves an older one out, in the same database step as the write. The phone then shows what counts and says someone entered it later.
- The time is all the server goes by. A change to a score that is on screen always gets a later time than that score has, so correcting what you see works on a phone with a wrong clock too. A time in the future counts as now.
- Saving the number that is already there counts as well: an older one waiting on another phone then can't replace it.
- A score saved before FL-84 has no time in `score_stamps`. It counts as typed when it was saved (`updated_at`), so an older score still waiting on a phone can't bring back what was corrected since.
- An organizer's fix in the admin counts as typed at that moment, so an older score from a phone can't undo it.
- A save without a time (a page loaded before FL-84, a script) counts as typed when it arrives.
- Presses and mulligans are added, not replaced, so each tap has its own id and a resend counts once.

**Undo** (FL-93, no database change)
- A box holds **the newest score nobody took back**, whoever typed it and in whatever order things reached the server.
- To know that, the server keeps each score of a box as a row of its own in `score_stamps`: `cell` is `op:b:<box>#<tap id>`, `typed_at` when it was typed, `claim` the strokes, `-` for cleared or `x` once taken back. A save adds a row, an Undo marks one `x`, then the box is set to the newest row that is left (`writeScores` in `functions/_typed.js`). A score from before FL-93, or one the organizer typed, gets its row from the box just before something is put over it.
- So an Undo takes back its own tap and nothing else. It can come before its tap, after it or twice. A score another phone typed earlier but sent later still goes in.
- A score typed over one that hasn't been sent takes that one along (`before`), with its own time and id, so Undo can give it back.
- An Undo is no score. Its time is the tap's with a minus, and it carries the tap's id. The page from before FL-93 sends only the time; the server then takes back the tap of that time and nothing else.
- The same number tapped twice is one score, and one Undo.
- Best ball: the team score is worked out again after every save. A team score the organizer typed after the newest player score stands. With too few players left to count, the organizer's comes back, and one that only the players made goes away. A team score can be 20 at most: if an Undo makes the players' own come to more (12 and 12, best 2), the team score stays as it was.

| What happened | An Undo of the last tap leaves |
|---|---|
| 8, then 5, on one phone, with or without signal, before or after they are sent | 8 |
| Another phone or the organizer typed a score before the tap, seen here or not, arrived or still on its way | that score |
| Another phone or the organizer typed a score after the tap | that score |
| The tap got in but its answer was lost | what was there before it |
| 5 waits here, another phone types 7, then 6 here | 7 |
| Nothing else was ever typed | blank |

`tests/undo-phone.test.mjs` runs the phone's own code against the routes through all of these, on all three cards, and then at random.

**Double taps.** A second tap on the same spot within half a second counts only if it lands on the same button (`src/scorecard/doubleTap.js`); with a mouse, a double click. If the first tap closed a panel or moved the page, what is under the thumb now belongs to someone else.
