// FL-15: the paid group plans a group can ask for from its season page.
// Names and prices match the home page's plan list. FL-58: League joins,
// and a group sees only the plans above its own.
import { GROUP_PLANS } from '../../functions/_season.js';

// FL-72: "about $7 each for four", from the plan's price and player cap,
// rounded down to whole dollars. League has no cap, so no line.
const COUNT_WORDS = { 2: 'two', 3: 'three', 4: 'four' };
export function perPlayerLine(planId) {
  const p = GROUP_PLANS[planId];
  if (!p || !p.price || !p.players) return '';
  const each = Math.floor(p.price / p.players);
  return `about $${each} each for ${COUNT_WORDS[p.players] || p.players}`;
}

export const UPGRADE_OPTIONS = [
  { id: 'foursome', name: 'Foursome', price: `$${GROUP_PLANS.foursome.price}`, sub: 'Up to 4 players, past seasons, rivals and partners',
    adds: ['Rounds kept all season', 'Head-to-head records', 'One-tap rematch'] },
  { id: 'crew', name: 'Crew', price: `$${GROUP_PLANS.crew.price}`, sub: 'Up to 16 players and everything in Foursome',
    adds: ['Up to 16 players', 'Rounds kept all season, head-to-head and rematch', 'Your group name, logo and colors'] },
  { id: 'league', name: 'League', price: `$${GROUP_PLANS.league.price}`, sub: '17 players and up, custom points, more than one league table',
    adds: ['No player limit', 'Points by place, your way', 'More than one league table'] },
].map((o) => ({ ...o, perPlayer: perPlayerLine(o.id) }));

const LADDER = ['group_free', 'foursome', 'crew', 'league'];

export function optionsAbove(currentPlan = 'group_free') {
  const i = LADDER.indexOf(currentPlan);
  return UPGRADE_OPTIONS.filter((o) => LADDER.indexOf(o.id) > Math.max(i, 0));
}
