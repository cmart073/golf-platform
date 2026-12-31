// FL-71: pages people search for (golf groups, skins, match play, nassau,
// golf trips). One list feeds the React pages and the Pages Function that
// puts each page's own title and description into the served HTML.
// Game rules come from _game_guide.js; nothing new is written here.
import { GROUP_PLANS } from './_season.js';

const TRIP = GROUP_PLANS.trip;
const FOURSOME = GROUP_PLANS.foursome;

// FL-92: the games a Free round has (FREE_GAMES in _free_start.js, plus
// skins). Any other game on these pages is marked "Foursome and up", and a
// page about one sends people to Foursome (cta: 'foursome').
// tests/buddy-pages.test.mjs keeps this list and the pages true.
export const FREE_ROUND_GAMES = ['match_play', 'stroke_play', 'skins'];
export const FOURSOME_CTA = `Get Foursome, $${FOURSOME.price} a season`;

export const SEO_PAGES = {
  '/golf-groups': {
    title: 'Live scoring for golf groups',
    description: `Live scorecard and leaderboard for your golf group: match play and skins free for up to 4 players, Nassau and wolf from $${FOURSOME.price} a season. No app.`,
    heading: 'Live scoring for your golf group',
    intro: 'Type your names, text your buddies the leaderboard link, and everyone sees the scores, skins and who is up as you play. Match play, stroke play and skins are free for up to four players, with no app and no account.',
    games: ['match_play', 'skins', 'nassau', 'wolf'],
    cta: 'free',
  },
  '/skins': {
    title: 'Golf skins scoring app',
    description: 'Score golf skins live on your phone: carryovers worked out for you, skins on a live leaderboard. Start a free round, no app.',
    heading: 'Golf skins, scored live',
    intro: 'Each hole is worth a skin. Enter scores as you play and the app works out who wins each skin and when skins carry over.',
    games: ['skins'],
    cta: 'free',
  },
  '/match-play': {
    title: 'Match play scorecard',
    description: 'A live match play scorecard: holes won, match status as you go and net strokes for your group. Start a free round, no app.',
    heading: 'Match play, hole by hole',
    intro: 'Each hole is its own contest. The app keeps the holes won for each side as you go, with strokes for net if you give them.',
    games: ['match_play'],
    cta: 'free',
  },
  '/nassau': {
    title: 'Nassau scoring',
    description: `Score a Nassau live: front 9, back 9 and overall match, with presses. On every phone in your group, no app. $${FOURSOME.price} a season.`,
    heading: 'Nassau, front, back and overall',
    intro: 'Three match play games in one round. The app keeps all three, and each press you add, as you play.',
    plan_note: `Nassau comes with the paid group plans, from $${FOURSOME.price} a season for up to ${FOURSOME.players} players. Book now, and you can pick Nassau once Chris has set your group up. Free rounds have match play, stroke play and skins.`,
    games: ['nassau'],
    cta: 'foursome',
  },
  '/golf-trips': {
    title: 'Golf trip leaderboard',
    description: `One leaderboard for your whole golf trip: up to ${TRIP.players} players, up to ${TRIP.trip_days} days, scrambles and team games. Trip pass $${TRIP.price}.`,
    heading: 'One leaderboard for the whole trip',
    intro: `Bachelor party, buddies trip, member-guest weekend: the Trip pass covers up to ${TRIP.players} players and up to ${TRIP.trip_days} days within one week, with scrambles, teams and shotgun starts. $${TRIP.price} for the trip.`,
    games: ['scramble', 'skins', 'match_play'],
    cta: 'trip',
  },
};

export const SEO_PATHS = Object.keys(SEO_PAGES);

// FL-94: every page whose served HTML gets its own title and description.
// The search pages above, plus pages that have their own React page.
export const START_TITLE = 'Start a free round';
export const PAGE_META = {
  ...SEO_PAGES,
  '/start': {
    title: START_TITLE,
    description: 'Type two names and your round is live on every phone: match play or stroke play, with skins if you like. Free for up to 4 players. No app, no email, no card.',
  },
  '/outings': {
    title: 'Live scoring for golf outings',
    description: `Your outing live on every phone and the clubhouse TV. I set it up: event, QR scorecards, skins, sponsors and results. $${GROUP_PLANS.outing.price} an event, no app.`,
  },
  '/book': {
    title: 'Book your outing, trip or season',
    description: 'Tell me about your outing, golf trip, group or course. No payment now: I write back within one business day.',
  },
};
