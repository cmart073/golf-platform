// FL-71: pages people search for (golf groups, skins, match play, nassau,
// golf trips). One list feeds the React pages and the Pages Function that
// puts each page's own title and description into the served HTML.
// The pages themselves: src/pages/Groups.jsx, Trips.jsx and Game.jsx (FL-98).
import { GROUP_PLANS } from './_season.js';

const TRIP = GROUP_PLANS.trip;
const FOURSOME = GROUP_PLANS.foursome;

// FL-92: the games a Free round has (FREE_GAMES in _free_start.js, plus
// skins). Any other game on these pages is marked "Foursome and up", and a
// page about one sends people to Foursome.
// tests/buddy-pages.test.mjs keeps this list and the pages true.
export const FREE_ROUND_GAMES = ['match_play', 'stroke_play', 'skins'];
export const FOURSOME_CTA = `Get Foursome, $${FOURSOME.price} a season`;

export const SEO_PAGES = {
  '/golf-groups': {
    title: 'Live scoring for golf groups',
    description: `Live scorecard and leaderboard for your golf group: match play and skins free for up to 4 players, Nassau and wolf from $${FOURSOME.price} a season. No app.`,
  },
  '/skins': {
    title: 'Golf skins scoring app',
    description: 'Score golf skins live on your phone: carryovers worked out for you, skins on a live leaderboard. Start a free round, no app.',
  },
  '/match-play': {
    title: 'Match play scorecard',
    description: 'A live match play scorecard: holes won, match status as you go and net strokes for your group. Start a free round, no app.',
  },
  '/nassau': {
    title: 'Nassau scoring',
    description: `Score a Nassau live: front 9, back 9 and overall match, with presses. On every phone in your group, no app. $${FOURSOME.price} a season.`,
  },
  '/golf-trips': {
    title: 'Golf trip leaderboard',
    description: `One leaderboard for your whole golf trip: up to ${TRIP.players} players, up to ${TRIP.trip_days} days, scrambles and team games. Trip pass $${TRIP.price}.`,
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
  '/courses': {
    title: 'Live scoring for golf courses',
    description: 'Leagues, member events and club scrambles on one plan: live on phones, your clubhouse TV and your own website, in your colors. April 1 to October 31.',
  },
  '/pricing': {
    title: 'Pricing',
    description: `Free for up to ${GROUP_PLANS.group_free.players} players. Groups from $${FOURSOME.price} a season, golf trips $${TRIP.price}, outings from $${GROUP_PLANS.outing.price}. No card on the site: one invoice, by email.`,
  },
  '/sample': {
    title: 'Sample leaderboard',
    description: 'A made-up golf outing you can play with: post a score and watch the live leaderboard move, on a phone or on the clubhouse TV.',
  },
  '/book': {
    title: 'Book your outing, trip or season',
    description: 'Tell me about your outing, golf trip, group or course. No payment now: I write back within one business day.',
  },
};
