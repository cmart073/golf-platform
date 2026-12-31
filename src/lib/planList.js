// FL-98: every plan in one line each: who it's for, the price, the one thing
// it adds, and the rest behind a tap. Prices and player counts come from
// functions/_season.js and functions/_pricing.js, never from here.
import { GROUP_PLANS } from '../../functions/_season.js';
import { FOUNDING, SEASON_ONSITE_LINE, foundingOpen, nonprofitPrice } from '../../functions/_pricing.js';
import { START_PATH, bookLink } from './startLinks.js';

const usd = (n) => `$${n.toLocaleString('en-US')}`;
const P = GROUP_PLANS;

export function planList(now = new Date()) {
  const open = foundingOpen(now);
  return [
    { id: 'free', name: 'Free', price: '$0', who: `2 to ${P.group_free.players} players, one round.`, plus: 'Try it this weekend.', go: 'Start a free round', href: START_PATH,
      items: ['Live scorecard and leaderboard on every phone', 'Match play or stroke play, with skins if you like', 'Strokes for one player, scored as net', 'Deleted 72 hours after your last score'] },
    { id: 'foursome', name: 'Foursome', price: usd(P.foursome.price), per: 'a season', who: `Up to ${P.foursome.players} players, all season.`, plus: 'Keeps every round and who beat who.', go: 'Get Foursome',
      items: ['Everything in Free, and your rounds stay', 'Season table, head-to-head and best-partner records', 'Every group game: Nassau, wolf, bingo bango bongo and more', 'Rematch in one tap, and double points for your majors'] },
    { id: 'crew', name: 'Crew', price: usd(P.crew.price), per: 'a season', who: `Up to ${P.crew.players} players.`, plus: 'Room for everybody, in your colors.', go: 'Get Crew',
      items: ['Everything in Foursome', 'Your group name, logo and colors', 'Count only your best rounds, if you like'] },
    { id: 'league', name: 'League', price: usd(P.league.price), per: 'a season', who: `${P.crew.players + 1} players and up.`, plus: 'Points your way, no player limit.', go: 'Get League',
      items: ['Everything in Crew', 'Points by place: 5, 3, 2, 1 or your own', 'More than one league table', 'I set up your season and rules with you'] },
    { id: 'trip', name: 'Trip pass', price: usd(P.trip.price), per: 'a trip', who: `Up to ${P.trip.players} players, up to ${P.trip.trip_days} days.`, plus: 'One leaderboard for the whole trip.', go: 'Set up our trip',
      items: [`Up to ${P.trip.trip_days} days within one week`, 'Scrambles, teams and shotgun starts', 'Your week starts with your first score', `Open for ${P.trip.keep_days} days after your last day, then read-only`] },
    { id: 'outing', name: 'Outing', price: usd(P.outing.price), per: 'an event', who: 'One event at one course.', plus: 'I set it all up.', go: 'Ask for our date', nonprofit: usd(nonprofitPrice('outing')),
      items: ['I build the event and load your teams', 'Printed QR scorecards, one per team', 'Leaderboard on phones and the clubhouse TV', 'Skins and side games next to the scramble', 'Sponsor logos on the board', 'Results sheet the same day'] },
    { id: 'outing_onsite', name: 'Outing + On-site', price: usd(P.outing_onsite.price), per: 'an event', who: 'One event, and I\u2019m there.', plus: 'I run the scoring desk all day.', go: 'Ask for our date', nonprofit: usd(nonprofitPrice('outing_onsite')),
      items: ['Everything in Outing', 'At registration and at the turn', 'I set up the TV or big screen', 'Score fixes handled for you', 'Local events. Farther away by arrangement'] },
    { id: 'season', name: 'Course Season', price: usd(open ? FOUNDING.price : FOUNDING.standard), per: open ? `for ${FOUNDING.season}` : 'a season', who: 'Every club-run event at one course.', go: 'Ask about our course',
      plus: open ? `If you book by March 1, ${FOUNDING.season}. ${usd(FOUNDING.standard)} after that.` : 'Leagues, member events and scrambles.', nonprofit: `${usd(nonprofitPrice('course_season'))}, off the standard rate`,
      items: ['April 1 to October 31', 'Leagues with their own tables', 'Your logo and colors on every board', SEASON_ONSITE_LINE] },
  ].map((p) => ({ href: bookLink(p.id), ...p }));
}
export const GROUP_IDS = ['free', 'foursome', 'crew', 'league'];

// The answers on /pricing -> one plan.
export function pickPlan({ what, many, keep, there }) {
  if (what === 'trip') return 'trip';
  if (what === 'event') return there === 'yes' ? 'outing_onsite' : 'outing';
  if (what === 'course') return 'season';
  return { crew: 'crew', more: 'league' }[many] || (keep === 'year' ? 'foursome' : 'free');
}
