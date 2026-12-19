// FL-15: the paid group plans a group can ask for from its season page.
// Names and prices match the home page's plan list. FL-58: League joins,
// and a group sees only the plans above its own.
export const UPGRADE_OPTIONS = [
  { id: 'foursome', name: 'Foursome', price: '$29', sub: 'Up to 4 players, past seasons, rivals and partners' },
  { id: 'crew', name: 'Crew', price: '$79', sub: 'Up to 16 players and everything in Foursome' },
  { id: 'league', name: 'League', price: '$149', sub: '17 players and up, custom points, more than one league table' },
];

const LADDER = ['group_free', 'foursome', 'crew', 'league'];

export function optionsAbove(currentPlan = 'group_free') {
  const i = LADDER.indexOf(currentPlan);
  return UPGRADE_OPTIONS.filter((o) => LADDER.indexOf(o.id) > Math.max(i, 0));
}
