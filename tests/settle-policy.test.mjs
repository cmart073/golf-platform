// FL-29: points tally (settle-up) rules. Run: node tests/settle-policy.test.mjs
import assert from 'node:assert/strict';
import { settleAllowed, settleDefault, unitLabel, TALLY_DISCLAIMER, TALLY_TITLE } from '../functions/_settle_policy.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('plan defaults: groups on, outings and Free off', () => {
  for (const p of ['foursome', 'crew', 'league']) assert.equal(settleDefault(p), true, p);
  for (const p of ['full', 'group_free', 'free', null, undefined, 'nonsense']) assert.equal(settleDefault(p), false, String(p));
  assert.equal(settleAllowed('{}', 'crew'), true);
  assert.equal(settleAllowed(null, 'full'), false);
  assert.equal(settleAllowed('not json', 'league'), true);
  assert.equal(settleAllowed('[1,2]', 'full'), false);
});

t('an explicit switch wins over the plan default', () => {
  assert.equal(settleAllowed('{"settle_enabled":true}', 'full'), true);
  assert.equal(settleAllowed('{"settle_enabled":false}', 'crew'), false);
  assert.equal(settleAllowed({ settle_enabled: false, multipliers: { skins: 2 } }, 'league'), false);
  // Only real booleans count.
  assert.equal(settleAllowed('{"settle_enabled":"yes"}', 'full'), false);
  assert.equal(settleAllowed('{"settle_enabled":1}', 'full'), false);
});

t('units are short and plain, else "points"', () => {
  assert.equal(unitLabel('$'), '$');
  assert.equal(unitLabel(' pts '), 'pts');
  assert.equal(unitLabel('€'), '€');
  assert.equal(unitLabel('<a>'), 'points');
  assert.equal(unitLabel(''), 'points');
  assert.equal(unitLabel('dollars'), 'points');
  assert.equal(unitLabel('$1'), 'points');
  assert.equal(unitLabel(null), 'points');
  assert.equal(unitLabel(5), 'points');
});

t('tally wording is fixed', () => {
  assert.equal(TALLY_TITLE, 'Points tally');
  assert.equal(TALLY_DISCLAIMER, "These numbers are your group's own record. Fairways Live doesn't hold, collect or pay out money. Follow the law where you play.");
  assert.ok(!/venmo|paypal|stripe|cash ?app|zelle/i.test(TALLY_DISCLAIMER));
});
