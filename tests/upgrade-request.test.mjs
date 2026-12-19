// FL-15: upgrade request from a Free group's season page.
import assert from 'node:assert/strict';
import { cleanUpgrade, upgradeNotes, UPGRADE_PLANS } from '../functions/_upgrade_request.js';
import { UPGRADE_OPTIONS } from '../src/lib/plans.js';
import { GROUP_PLANS } from '../functions/_season.js';

const t = async (name, fn) => { await fn(); console.log('PASS', name); };
const good = { plan: 'foursome', name: 'Mike', email: 'mike@example.com', note: 'Tuesday group' };

await t('a good request is accepted', () => {
  const c = cleanUpgrade(good);
  assert.equal(c.error, undefined);
  assert.equal(c.value.plan.label, 'Group: Foursome');
  assert.equal(c.value.token, null);
});

await t('bad input is refused with a plain message', () => {
  assert.match(cleanUpgrade(null).error, /Invalid/);
  assert.match(cleanUpgrade([]).error, /Invalid/);
  assert.match(cleanUpgrade({ ...good, name: '  ' }).error, /name/);
  assert.match(cleanUpgrade({ ...good, email: 'nope' }).error, /email/);
  assert.match(cleanUpgrade({ ...good, plan: 'nope' }).error, /pick a plan/);
  assert.match(cleanUpgrade({ ...good, plan: 'group_free' }).error, /pick a plan/);
});

await t('FL-58: any group plan may ask for a plan above its own', () => {
  assert.equal(cleanUpgrade({ ...good, plan: 'league' }).value.plan.label, 'Group: League');
  assert.equal(cleanUpgrade({ ...good, plan: 'league' }, 'crew').value.plan.id, 'league');
  assert.match(cleanUpgrade({ ...good, plan: 'foursome' }, 'crew').error, /bigger plan/);
  assert.match(cleanUpgrade({ ...good, plan: 'crew' }, 'crew').error, /bigger plan/);
  assert.match(cleanUpgrade({ ...good, plan: 'league' }, 'league').error, /bigger plan/);
});

await t('honeypot is quietly dropped', () => {
  assert.equal(cleanUpgrade({ ...good, website: 'x' }).bot, true);
});

await t('long fields are capped and control characters removed', () => {
  const c = cleanUpgrade({ ...good, name: 'a'.repeat(500), note: 'n'.repeat(5000) + '\u0000' });
  assert.equal(c.value.name.length, 120);
  assert.equal(c.value.note.length, 1000);
  assert.ok(!/\u0000/.test(cleanUpgrade({ ...good, note: 'a\u0000b' }).value.note));
});

await t('only a well-formed scorecard key is kept', () => {
  assert.equal(cleanUpgrade({ ...good, scorer_token: 'A'.repeat(32) }).value.token, 'A'.repeat(32));
  assert.equal(cleanUpgrade({ ...good, scorer_token: "' or 1=1" }).value.token, null);
  assert.equal(cleanUpgrade({ ...good, scorer_token: 42 }).value.token, null);
});

await t('notes name the group and never hold the key', () => {
  const n = upgradeNotes({ slug: 'tuesday', note: 'hi', verified: true });
  assert.match(n, /\/o\/tuesday\/season/);
  assert.match(n, /own scorecard device/);
  assert.match(upgradeNotes({ slug: 'x', note: '', verified: false }), /Not sent/);
});

await t('plan lists match the paid group plans', () => {
  assert.deepEqual(UPGRADE_PLANS.map(p => p.id), UPGRADE_OPTIONS.map(p => p.id));
  for (const p of UPGRADE_OPTIONS) {
    assert.ok(GROUP_PLANS[p.id]?.extras, `${p.id} is a paid group plan`);
    assert.equal(p.price, `$${GROUP_PLANS[p.id].price}`);
  }
});

await t('FL-36: the request is saved with the group id, and still saves before migration 0031', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../functions/api/public/org/[orgSlug]/upgrade-request.js', import.meta.url), 'utf8');
  assert.match(src, /created_at, org_id\)/);
  assert.match(src, /'season_upgrade', \?, \?\)`\s*\)\.bind\([^)]*org\.id\)/);
  assert.match(src, /no such column/);
  const ui = readFileSync(new URL('../src/components/UpgradeRequest.jsx', import.meta.url), 'utf8');
  assert.ok(!ui.includes('stay as they are'), 'done text tells the truth');
  assert.match(ui, /kept for up to 14 days/);
});

await t('FL-36: admin shows open upgrade requests first, with days left', async () => {
  const { holdDaysLeft, sortLeadsForAdmin } = await import('../src/lib/upgradeHold.js');
  const now = Date.parse('2026-12-20T12:00:00Z');
  const day = 86400000;
  const L = (id, source, status, ageDays) => ({ id, source, status, created_at: new Date(now - ageDays * day).toISOString() });
  const leads = [L('a', 'landing', 'new', 0), L('b', 'season_upgrade', 'new', 2), L('c', 'season_upgrade', 'closed', 1), L('d', 'season_upgrade', 'contacted', 10), L('e', 'season_upgrade', 'new', 15)];
  assert.equal(holdDaysLeft(leads[1], now), 12);
  assert.equal(holdDaysLeft(leads[2], now), null);
  assert.equal(holdDaysLeft(leads[4], now), null);
  assert.deepEqual(sortLeadsForAdmin(leads, now).map(l => l.id), ['d', 'b', 'a', 'c', 'e']);
});

console.log('All upgrade request tests passed');
