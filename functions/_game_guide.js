// Game guide: how-to-play text, player-count rules and setup presets.
//
// Shared by the server (/manage/api/formats, public rules) and the React
// admin (wizard, event page). Pure data + pure functions, no imports, so
// Vite can bundle it into the browser build and Pages Functions can run it.
//
// WRITING RULE for every `rules` entry: ASD-STE100 Simplified Technical
// English. Short sentences (procedure steps 20 words or fewer, descriptions
// 25 or fewer), active voice, one instruction per sentence, simple
// approved words, numbered steps for procedures. Golf words (hole, par,
// stroke, handicap, skin, tee, green, press) are technical names and are
// permitted. tests/setup.test.mjs checks the sentence lengths.

// ── How to play ──────────────────────────────────────────────
// Each entry: { title, summary, players, steps[], scoring[], notes[] }
//   summary  — one descriptive sentence
//   players  — who plays, in one short phrase
//   steps    — numbered procedure (what the golfers do)
//   scoring  — how the app counts the result
//   notes    — optional cautions
export const GAME_GUIDE = {
  scramble: {
    title: 'Scramble',
    summary: 'Each team plays one ball. The team uses the best shot each time.',
    players: 'Teams of 2 to 4 players',
    steps: [
      'All players on the team hit a tee shot.',
      'Select the best ball.',
      'Put a mark at that ball.',
      'All players hit the next shot from within one club length of the mark.',
      'Do steps 2 to 4 again until the ball is in the hole.',
      'Write one score for the team on each hole.',
    ],
    scoring: [
      'The team with the lowest total score is first.',
      'The leaderboard shows each team score against par.',
    ],
    notes: ['Do not move the ball nearer to the hole.'],
  },
  texas_scramble: {
    title: 'Texas scramble',
    summary: 'A scramble with one more rule: the team must use some tee shots from each player.',
    players: 'Teams of 4 players',
    steps: [
      'Before the round, agree on the minimum number of tee shots for each player. Four is usual.',
      'Play each hole as a scramble.',
      'Make a record of whose tee shot the team uses.',
      'Make sure that each player has the minimum number of tee shots at the end.',
      'Write one score for the team on each hole.',
    ],
    scoring: ['The team with the lowest total score is first.'],
    notes: ['The organizer checks the tee shot count. The app does not check it.'],
  },
  alternate_shot: {
    title: 'Alternate shot',
    summary: 'Two partners play one ball. They hit the shots one after the other.',
    players: 'Teams of 2 players',
    steps: [
      'Player A hits the tee shot on the odd holes.',
      'Player B hits the tee shot on the even holes.',
      'After the tee shot, the partners hit the ball one after the other.',
      'Continue until the ball is in the hole.',
      'Write one score for the team on each hole.',
    ],
    scoring: ['The team with the lowest total score is first.'],
    notes: ['A penalty stroke does not change whose turn it is.'],
  },
  chapman: {
    title: 'Chapman (Pinehurst)',
    summary: 'Two partners hit tee shots, change balls, then select one ball.',
    players: 'Teams of 2 players',
    steps: [
      'Both partners hit a tee shot.',
      'Each partner hits the second shot with the ball of the other partner.',
      'Select the better ball after the second shots.',
      'The partner who did not hit that second shot hits the third shot.',
      'Hit the ball one after the other until it is in the hole.',
      'Write one score for the team on each hole.',
    ],
    scoring: ['The team with the lowest total score is first.'],
  },
  best_ball: {
    title: 'Best ball (four-ball)',
    summary: 'Each player plays their own ball. The best score on each hole is the team score.',
    players: 'Teams of 2. Teams of 3 or 4 can also play.',
    steps: [
      'Each player plays their own ball from tee to hole.',
      'Write the score for each player on each hole.',
      'If a player cannot help the team on a hole, that player can pick up.',
    ],
    scoring: [
      'The app uses the lowest player score as the team score for the hole.',
      'When the event counts 2 scores, the app adds the 2 lowest scores.',
      'The team with the lowest total is first.',
    ],
  },
  shamble: {
    title: 'Shamble',
    summary: 'All players tee off. The team picks the best drive. Then each player plays their own ball.',
    players: 'Teams of 4. Teams of 2 or 3 can also play.',
    steps: [
      'All players hit a tee shot.',
      'The team picks the best tee shot.',
      'Each player puts a ball at that spot.',
      'Each player plays their own ball into the hole.',
      'Write the score for each player on each hole.',
    ],
    scoring: [
      'The app adds the lowest player scores on each hole. The event sets how many scores count.',
      'The team with the lowest total is first.',
    ],
  },
  stroke_play: {
    title: 'Stroke play',
    summary: 'Count all strokes for the round. The lowest total is first.',
    players: 'Any number of players or teams',
    steps: [
      'Play each hole until the ball is in the hole.',
      'Count all strokes, including penalty strokes.',
      'Write the score for each hole.',
    ],
    scoring: [
      'Gross score is the total of all strokes.',
      'Net score is the gross score minus the handicap.',
      'The lowest score is first.',
    ],
  },
  match_play: {
    title: 'Match play',
    summary: 'Each hole is a separate contest. The lowest net score gets the hole.',
    players: '2 players or 2 teams. More sides are permitted.',
    steps: [
      'Play each hole.',
      'Write the score for each side on each hole.',
    ],
    scoring: [
      'The side with the lowest net score on a hole wins that hole.',
      'If two or more sides have the same low score, they share the hole. A halved hole counts half.',
      'The side with the most holes won at the end is first.',
    ],
    notes: [
      'If you do not complete a hole, or you give it up, you lose the hole.',
      'A hole with no score counts as lost when the round is finished.',
      'The app gives handicap strokes as a difference from the lowest handicap.',
      'The scorecard shows the holes where each side gets a stroke.',
    ],
  },
  // FAIR-79: shown in a round where three or four golfers play as two sides.
  sides: {
    title: '2 v 2 and 1 v 2',
    summary: 'Two partners play against two golfers, or against one. Each golfer plays their own ball.',
    players: '4 golfers in two pairs, or 1 golfer against a pair',
    steps: [
      'Agree on the sides and the handicap strokes before you start.',
      'Each golfer plays their own ball on each hole.',
      'Write the score for each golfer.',
      'If your partner has the better score, you can pick up your ball.',
    ],
    scoring: [
      'The lower net score of a pair is the score of that side for the hole.',
      'The side with the lower score wins the hole. The same score is a halved hole.',
      'A side wins the match when it is up by more holes than there are left to play.',
      'If rain stops the round, the side that is up on the holes played wins.',
    ],
    notes: [
      'If one partner has no score on a hole, the score of the other partner counts.',
      'If both partners have no score, that side loses the hole when the round is finished.',
      'The golfer with the fewest strokes gets none. The others get the full difference.',
      'If a partner goes home, the other partner plays alone for the side.',
      'A press is for the side. Two partners cannot press the same game on the same hole twice.',
    ],
  },
  switching: {
    title: 'Switching partners',
    summary: 'Four golfers play three short matches. Each golfer plays with each other golfer one time. Some groups call it Sixes, Round Robin or Hollywood.',
    players: '4 golfers',
    steps: [
      'Agree on who starts together and on the handicap strokes.',
      'Play the first 6 holes as 2 v 2. In a round of 9 holes, play 3.',
      'Change partners and play the next 6 holes as a new match.',
      'Change again for the last 6 holes.',
    ],
    scoring: [
      'Each match has its own winner. Nothing moves to the next match.',
      'The golfer who wins the most matches wins the day. A halved match counts half.',
      'Golfers with the same number of matches share the place.',
    ],
    notes: [
      'A press ends with the match that it starts in.',
      'If rain stops the round, a match that started counts. A match that did not start counts for nobody.',
      'The handicap strokes stay on the holes on the card.',
    ],
  },
  skins: {
    title: 'Skins',
    summary: 'Each hole has a prize, called a skin. One score must be lower than all others to get it.',
    players: '2 or more players or teams',
    steps: [
      'Play each hole.',
      'Write the score for each side on each hole.',
    ],
    scoring: [
      'The side with the only lowest score on a hole gets the skin.',
      'If two or more sides have the same lowest score, nobody gets the skin.',
      'That skin moves to the next hole. This is a carryover.',
      'The next side that gets a hole alone gets all skins that moved.',
    ],
    notes: [
      'Skins use gross scores.',
      'If you pick up your ball, you have the worst score on that hole. The app counts this when the round is finished.',
      'For a shotgun start, the app uses the order that each team plays the holes.',
      'A press is a second skins game. It starts on that hole and has its own skins.',
    ],
  },
  net_skins: {
    title: 'Net skins',
    summary: 'Skins with handicap strokes. Each side gets its full handicap strokes on the hardest holes.',
    players: '2 or more players or teams',
    steps: [
      'Play each hole.',
      'Write the gross score for each side on each hole.',
    ],
    scoring: [
      'The app removes the handicap strokes from each score.',
      'The side with the only lowest net score on a hole gets the skin.',
      'If two or more sides have the same lowest net score, the skin moves to the next hole.',
    ],
    notes: [
      'The app uses the hole handicaps on the scorecard. Hole handicap 1 gets the first stroke.',
      'If the hole handicaps are missing, the app uses a standard order. The scorecard shows the holes.',
      'If you pick up your ball, you have the worst score on that hole. The app counts this when the round is finished.',
    ],
  },
  stableford: {
    title: 'Stableford',
    summary: 'Each hole gives points for the score against par. The most points is first.',
    players: 'Any number of players or teams',
    steps: [
      'Play each hole.',
      'Write the score for each hole.',
      'If your score cannot get a point, you can pick up your ball.',
    ],
    scoring: [
      'Double bogey or more: 0 points.',
      'Bogey: 1 point. Par: 2 points. Birdie: 3 points.',
      'Eagle: 4 points. Albatross: 5 points.',
      'When handicaps are on, the app uses net scores. Strokes fall on the hardest holes first.',
      'The side with the most points is first.',
    ],
    notes: ['For a hole that you did not complete, write a score of double bogey or more.'],
  },
  bingo_bango_bongo: {
    title: 'Bingo Bango Bongo',
    summary: 'Each hole has three points. The order of play is important.',
    players: 'Usually 3 or 4 players. 2 or more players can play.',
    steps: [
      'Bingo: the first player with the ball on the green gets 1 point.',
      'Bango: the player with the ball nearest the hole, after all balls are on the green, gets 1 point.',
      'Bongo: the first player with the ball in the hole gets 1 point.',
      'The scorer adds the three points in the app on each hole.',
    ],
    scoring: ['The player with the most points at the end is first.'],
    notes: ['The player farthest from the hole always plays first.'],
  },
  nassau: {
    title: 'Nassau',
    summary: 'Three match play games in one round: the front 9, the back 9 and all 18 holes.',
    players: '2 players or 2 teams. More sides can play.',
    steps: [
      'Play each hole as match play.',
      'A side that is behind can start a press. A press is a new game on one of the three games.',
      'A press starts on that hole. It ends where the game that it is on ends.',
      'The scorer adds each press in the app.',
    ],
    scoring: [
      'The app counts holes for each side on the front 9, the back 9 and all 18 holes.',
      'Each of the three games has its own result.',
      'Each press has its own result.',
      'A round of 9 holes is one match, not three.',
    ],
    notes: ['The app gives handicap strokes as a difference from the lowest handicap.'],
  },
  wolf: {
    title: 'Wolf',
    summary: 'On each hole one player is the wolf. The wolf selects a partner or plays alone.',
    players: 'Usually 4 players. 3, 5 or more players can play.',
    steps: [
      'Agree on the order of play. The first player in the order is the wolf on hole 1.',
      'The wolf hits the tee shot first.',
      'The wolf watches the tee shot of each other player.',
      'After a tee shot, the wolf can select that player as partner.',
      'If the wolf selects no partner, the wolf plays alone. This is a lone wolf.',
      'The scorer adds the wolf and the partner in the app on each hole.',
      'On the next hole, the next player in the order is the wolf.',
    ],
    scoring: [
      'If the wolf and partner have the better ball, each of them gets 2 points.',
      'If the opponents have the better ball, each opponent gets 3 points.',
      'A lone wolf with the best ball gets 4 points.',
      'If a lone wolf loses the hole, each other player gets 2 points.',
      'A tie on the hole gives no points.',
    ],
    notes: [
      'When handicaps are on, the app uses net scores.',
      'If one player of a pair picks up, the other ball counts. If a side has no ball left, it loses the hole when the round is finished.',
    ],
  },
  nine_points: {
    title: 'Nine Points',
    summary: 'Each hole has 9 points. The players share the points by their scores.',
    players: 'Usually 3 players. 2, 4 or more players can play.',
    steps: [
      'Play each hole.',
      'Write the score for each player on each hole.',
    ],
    scoring: [
      'Lowest score gets 5 points, second gets 3 points, third gets 1 point.',
      'If two players tie for low, each gets 4 points. The third gets 1 point.',
      'If two players tie for high, each gets 2 points. The low player gets 5 points.',
      'If all three tie, each gets 3 points.',
      'With four players, the points are 5, 3, 1 and 0. Players who tie share the points of their places.',
    ],
    notes: [
      'When handicaps are on, the app uses net scores.',
      'If you pick up your ball, you are last on that hole. The app counts this when the round is finished.',
      'If the round has more than one group, each group plays for its own 9 points.',
    ],
  },
  jeff_martin: {
    title: 'Jeff Martin (Stableford scramble)',
    summary: 'A scramble with Stableford points, a "your hole" bonus and mulligans.',
    players: 'Teams of 2 to 4 players',
    steps: [
      'Play each hole as a scramble.',
      'A player can make a hole "your hole". That player plays all shots on that hole with no help.',
      'If a player completes "your hole", the scorer marks it in the app. The team gets 1 stroke off that hole.',
      'Each player can use 2 mulligans in each group of 6 holes.',
      'The scorer records each mulligan in the app.',
    ],
    scoring: [
      'Double bogey or more: 0 points.',
      'Bogey: 1 point. Par: 2 points. Birdie: 3 points.',
      'Eagle: 4 points. Albatross: 5 points. Better: 6 points.',
      'The team with the most points is first.',
    ],
  },
};

// Map stored event game ids to guide keys (BBB is three ids in the DB).
export function guideKeyForGame(gameId) {
  if (['bingo', 'bango', 'bongo'].includes(gameId)) return 'bingo_bango_bongo';
  return gameId;
}

// ── Player-count rules ───────────────────────────────────────
// sides = number of teams/players the game compares (one "team" row each).
// min/max are hard limits (block); ideal is the classic count (warn when off).
// Player counts. min is the least the scoring can work with (a hard stop).
// ideal is the usual count; any other count is allowed with a heads-up,
// because groups change these games to fit more or fewer players.
export const GAME_SIDES = {
  stroke_play: { min: 1 },
  jeff_martin: { min: 1 },
  match_play: { min: 2, ideal: 2 },
  nassau: { min: 2, ideal: 2 },
  skins: { min: 2 },
  net_skins: { min: 2 },
  stableford: { min: 1 },
  bingo: { min: 2, ideal: 4 },
  bango: { min: 2, ideal: 4 },
  bongo: { min: 2, ideal: 4 },
  wolf: { min: 3, ideal: 4 },
  nine_points: { min: 2, ideal: 3 },
};

// ── Presets ("What are you running?") ────────────────────────
// team_size 1 means each player is their own side (individual).
// rules_key picks the how-to-play text when the preset renames a format
// (e.g. a Texas scramble still scores as team stroke play).
export const PRESETS = [
  {
    id: 'charity_scramble', group: 'outing', icon: '🎗️',
    label: 'Charity scramble',
    blurb: 'Teams of 4 play the best shot. The classic outing.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 4,
    use_handicaps: false, start_type: 'shotgun', rules_key: 'scramble',
  },
  {
    id: 'texas_scramble', group: 'outing', icon: '🤠',
    label: 'Texas scramble',
    blurb: 'A scramble where every player must have some drives used.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 4,
    use_handicaps: false, start_type: 'shotgun', rules_key: 'texas_scramble',
  },
  {
    id: 'individual_stroke', group: 'outing', icon: '⛳',
    label: 'Individual stroke play',
    blurb: 'Everyone plays their own ball. Gross and net.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 1,
    use_handicaps: true, start_type: 'tee_times', rules_key: 'stroke_play',
  },
  {
    id: 'alternate_shot', group: 'outing', icon: '🔁',
    label: 'Alternate shot',
    blurb: 'Pairs share one ball and take turns.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 2,
    use_handicaps: false, start_type: 'standard', rules_key: 'alternate_shot',
  },
  {
    id: 'chapman', group: 'outing', icon: '🔀',
    label: 'Chapman / Pinehurst',
    blurb: 'Pairs both drive, swap balls, then pick one.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 2,
    use_handicaps: false, start_type: 'standard', rules_key: 'chapman',
  },
  {
    id: 'best_ball', group: 'outing', icon: '🎱',
    label: 'Best ball (four-ball)',
    blurb: 'Pairs play their own balls. The best score on each hole counts.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 2, balls_counted: 1,
    use_handicaps: false, start_type: 'standard', rules_key: 'best_ball',
  },
  {
    id: 'shamble', group: 'outing', icon: '🏌️',
    label: 'Shamble',
    blurb: 'Pick the best drive, then everyone plays their own ball in.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 4, balls_counted: 2,
    use_handicaps: false, start_type: 'shotgun', rules_key: 'shamble',
  },
  {
    id: 'jeff_martin', group: 'outing', icon: '🎖️',
    label: 'Jeff Martin Stableford',
    blurb: 'Stableford scramble with "your hole" and mulligans.',
    games: ['jeff_martin'], scoring_mode: 'distributed', team_size: 4,
    use_handicaps: false, start_type: 'standard', rules_key: 'jeff_martin',
  },
  {
    id: 'stableford', group: 'outing', icon: '⭐',
    label: 'Stableford',
    blurb: 'Points for each hole against par. Net with handicaps.',
    games: ['stableford', 'net_skins'], scoring_mode: 'distributed', team_size: 1,
    use_handicaps: true, start_type: 'tee_times', rules_key: 'stableford',
  },
  {
    id: 'friends_match', group: 'friends', icon: '🥊',
    label: 'Match with friends',
    blurb: 'Hole-by-hole match plus skins and Bingo Bango Bongo.',
    games: ['match_play', 'skins', 'bingo', 'bango', 'bongo'], scoring_mode: 'single', team_size: 1,
    use_handicaps: true, start_type: 'standard', rules_key: 'match_play',
  },
  {
    id: 'nassau', group: 'friends', icon: '💰',
    label: 'Nassau',
    blurb: 'Front, back and overall matches, with presses.',
    games: ['match_play', 'nassau', 'skins'], scoring_mode: 'single', team_size: 1,
    use_handicaps: true, start_type: 'standard', rules_key: 'nassau',
  },
  {
    id: 'skins_game', group: 'friends', icon: '🏆',
    label: 'Skins game',
    blurb: 'Win a hole outright to take the skin. Ties carry over.',
    games: ['skins'], scoring_mode: 'single', team_size: 1,
    use_handicaps: false, start_type: 'standard', rules_key: 'skins',
  },
  {
    id: 'wolf', group: 'friends', icon: '🐺',
    label: 'Wolf',
    blurb: 'Four players. The wolf picks a partner or goes alone.',
    games: ['wolf'], scoring_mode: 'single', team_size: 1,
    use_handicaps: false, start_type: 'standard', rules_key: 'wolf',
  },
  {
    id: 'nine_points', group: 'friends', icon: '🎯',
    label: 'Nine Points',
    blurb: 'Three players split 9 points on every hole.',
    games: ['nine_points'], scoring_mode: 'single', team_size: 1,
    use_handicaps: true, start_type: 'standard', rules_key: 'nine_points',
  },
  {
    id: 'custom', group: 'custom', icon: '🛠️',
    label: 'Build your own',
    blurb: 'Pick any mix of games yourself.',
    games: ['stroke_play'], scoring_mode: 'distributed', team_size: 4,
    use_handicaps: false, start_type: 'standard', rules_key: 'stroke_play',
  },
];

// Private games: Chris's own family game. Never listed, offered or
// explained to customers (Chris, Dec 21, 2026). Events that already use it
// keep scoring; the server refuses it for everyone else (_plan_limits.js
// checkPrivateGames).
export const PRIVATE_GAMES = ['jeff_martin'];
export const PRIVATE_PRESETS = ['jeff_martin'];
export function isPrivateGame(id) { return PRIVATE_GAMES.includes(id); }
export function isPrivatePreset(id) { return PRIVATE_PRESETS.includes(id); }
// Presets a customer can see in the picker.
export const PUBLIC_PRESETS = PRESETS.filter((p) => !isPrivatePreset(p.id));
export function presetsFor(showPrivate = false) { return showPrivate ? PRESETS : PUBLIC_PRESETS; }

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

// Guide keys to show for an event: the preset's own rules first (it may
// rename the main format), then every enabled game, without repeats.
export function guideKeysForEvent(enabledGames = [], presetId = null) {
  const keys = [];
  const preset = presetId ? getPreset(presetId) : null;
  if (preset?.rules_key && GAME_GUIDE[preset.rules_key]) keys.push(preset.rules_key);
  for (const g of enabledGames) {
    const k = guideKeyForGame(g);
    // A renamed team format already explains stroke play scoring.
    if (k === 'stroke_play' && keys.length > 0 && preset && preset.rules_key !== 'stroke_play'
      && ['scramble', 'texas_scramble', 'alternate_shot', 'chapman', 'best_ball', 'shamble'].includes(preset.rules_key)) continue;
    if (GAME_GUIDE[k] && !keys.includes(k)) keys.push(k);
  }
  return keys;
}

// FL-26: the skins and net skins rules for an event that turned carryover
// off. Every other guide (and carryover on) is returned unchanged.
const NO_CARRY_SCORING = {
  skins: [
    'The side with the only lowest score on a hole gets the skin.',
    'If two or more sides have the same lowest score, nobody gets the skin.',
    'The skin does not move to the next hole. Each hole is worth 1 skin.',
  ],
  net_skins: [
    'The app removes the handicap strokes from each score.',
    'The side with the only lowest net score on a hole gets the skin.',
    'If two or more sides have the same lowest net score, nobody gets the skin. The skin does not move to the next hole.',
  ],
};

// FL-78: match play among more than two sides is "most holes won outright".
// entries is the number of sides on the scorecard (players or teams).
export function matchPlayManyScoring(entries) {
  return [
    `With ${entries} players, each hole goes to the lowest net score.`,
    'If two or more players have the same low score, they share the hole. A shared hole counts as a part of one hole.',
    `Match play (most holes won, all ${entries} players): the player with the most holes won at the end is first.`,
  ];
}

export function guideFor(key, { skinsCarryover = true, entries = null } = {}) {
  const g = GAME_GUIDE[key];
  if (g && key === 'match_play' && Number.isInteger(entries) && entries > 2) {
    return { ...g, scoring: matchPlayManyScoring(entries) };
  }
  if (!g || skinsCarryover !== false || !NO_CARRY_SCORING[key]) return g;
  return { ...g, scoring: NO_CARRY_SCORING[key] };
}

// FL-78: the standings title for match play on a scorecard with N sides.
export function matchPlayTitle(entries) {
  return Number.isInteger(entries) && entries > 2 ? `Match play (most holes won, all ${entries} players)` : 'Match Play';
}
