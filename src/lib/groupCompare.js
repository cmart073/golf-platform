// FL-65: the golf group compare table, built from the plan list and the
// plan feature flags so it can't drift from what the code allows.
import { GROUP_PLANS } from '../../functions/_season.js';
import { PLAN_FEATURES } from '../../functions/_plan_limits.js';
import { settleDefault } from '../../functions/_settle_policy.js';
import { perPlayerLine } from './plans.js';

export const COMPARE_PLANS = ['group_free', 'foursome', 'crew', 'league'];
const LABEL = { group_free: 'Free', foursome: 'Foursome', crew: 'Crew', league: 'League' };
const yes = (b) => (b ? 'Yes' : '\u2014');

export function compareColumns() {
  return COMPARE_PLANS.map((id) => ({ id, name: LABEL[id] }));
}

export function compareRows() {
  const P = (id) => GROUP_PLANS[id];
  const F = (id) => PLAN_FEATURES[id];
  const row = (label, fn) => ({ label, cells: COMPARE_PLANS.map(fn) });
  return [
    row('Players', (id) => (P(id).players ? `Up to ${P(id).players}` : 'No limit')),
    row('Rounds kept', (id) => (P(id).extras ? 'All season' : '72 hours')),
    row('Games', (id) => (P(id).extras ? 'Every group game' : 'Match or stroke play, skins')),
    row('Season table', (id) => yes(P(id).extras)),
    row('Head-to-head', (id) => yes(P(id).extras)),
    row('Rematch', (id) => yes(F(id).rematch)),
    row('Points tally', (id) => yes(settleDefault(id))),
    row('Logo and colors', (id) => yes(F(id).branding)),
    row('Price', (id) => (P(id).price ? `$${P(id).price} a season` : '$0')),
    row('Per player', (id) => (P(id).price ? (perPlayerLine(id) || '\u2014') : '$0')),
  ];
}
