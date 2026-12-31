// Private games: Jeff Martin is Chris's own family game (Chris, Dec 21,
// 2026). Customers never see it listed and the server refuses it for any
// org he hasn't set it up in. Events that already use it keep working.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  usesPrivateGame, privateGamesAllowed, checkPrivateGames, PRIVATE_GAME_ORGS, PRIVATE_GAME_NOTE,
} from '../functions/_plan_limits.js';
import { PRESETS, PUBLIC_PRESETS, presetsFor, isPrivateGame, getPreset } from '../functions/_game_guide.js';
import { listFormatsForUI } from '../functions/_format_registry.js';

const org = { data: { access: { owner: false } } };
const owner = { data: { access: { owner: true } } };
let passed = 0;
const t = async (name, fn) => { await fn(); passed++; };

// Fake D1: `used` is the set of org ids that already have a Jeff Martin event.
function fakeDb(used = []) {
  return {
    prepare(sql) {
      let args = [];
      return {
        bind(...a) { args = a; return this; },
        async first() {
          assert.match(sql, /jeff_martin/);
          return used.includes(args[0]) ? { y: 1 } : null;
        },
      };
    },
  };
}

await t('which formats count as private', () => {
  assert.equal(usesPrivateGame({ format_preset: 'jeff_martin' }), true);
  assert.equal(usesPrivateGame({ games: ['stroke_play', 'jeff_martin'] }), true);
  assert.equal(usesPrivateGame({ format_preset: 'custom', games: ['stroke_play', 'skins'] }), false);
  assert.equal(usesPrivateGame(null), false);
  assert.equal(isPrivateGame('jeff_martin'), true);
  assert.equal(isPrivateGame('stableford'), false);
});

await t('pickers hide it from customers, the owner still has it', () => {
  assert.ok(!PUBLIC_PRESETS.some((p) => p.id === 'jeff_martin'));
  assert.ok(!presetsFor(false).some((p) => /jeff|martin/i.test(JSON.stringify(p))));
  assert.ok(presetsFor(true).some((p) => p.id === 'jeff_martin'));
  assert.equal(PUBLIC_PRESETS.length, PRESETS.length - 1);
  assert.ok(getPreset('jeff_martin'), 'still a known preset so old events and the owner keep it');
  const pub = JSON.stringify(listFormatsForUI());
  assert.ok(!/jeff|martin/i.test(pub), 'customer format list names no Jeff Martin');
  assert.ok(listFormatsForUI({ showPrivate: true }).some((f) => f.id === 'jeff_martin'));
});

await t('server: owner, family orgs and orgs already using it pass; everyone else 403', async () => {
  const db = fakeDb(['org_used']);
  const jm = { format_preset: 'jeff_martin', games: ['jeff_martin'] };
  assert.equal(await checkPrivateGames(owner, db, 'org_any', jm), null, 'owner');
  for (const id of PRIVATE_GAME_ORGS) assert.equal(await checkPrivateGames(org, db, id, jm), null, id);
  assert.equal(await checkPrivateGames(org, db, 'org_used', jm), null, 'org that already uses it');
  const no = await checkPrivateGames(org, db, 'org_customer', jm);
  assert.equal(no.status, 403);
  const body = await no.json();
  assert.equal(body.error, PRIVATE_GAME_NOTE);
  assert.ok(!/jeff|martin/i.test(JSON.stringify(body)), 'the refusal never names the game');
  assert.equal((await checkPrivateGames(org, db, 'org_customer', { games: ['jeff_martin'] })).status, 403, 'game alone');
  assert.equal((await checkPrivateGames(org, db, 'org_customer', { format_preset: 'jeff_martin', games: ['stroke_play'] })).status, 403, 'preset alone');
  assert.equal((await checkPrivateGames(org, db, null, jm)).status, 403, 'no org');
  // Only a change counts: an event already saved with it keeps it.
  assert.equal(await checkPrivateGames(org, db, 'org_customer', jm, { games: ['jeff_martin'] }), null);
  // Other games never touch the database.
  assert.equal(await checkPrivateGames(org, { prepare() { throw new Error('no query'); } }, 'org_customer', { games: ['stroke_play'] }), null);
  assert.equal(await privateGamesAllowed(org, db, 'org_customer'), false);
});

await t('every route that sets games runs the check', () => {
  const routes = [
    'functions/manage/api/orgs/[orgId]/events.js',
    'functions/manage/api/events/[eventId]/game-settings.js',
    'functions/manage/api/events/[eventId]/clone.js',
    'functions/api/score/match/[scorerToken]/round.js',
  ];
  for (const p of routes) assert.match(readFileSync(p, 'utf8'), /checkPrivateGames\(/, p);
  assert.match(readFileSync('functions/manage/api/formats.js', 'utf8'), /showPrivate/);
  // The Free play-now start only offers its own short game list.
  assert.ok(!/jeff_martin/.test(readFileSync('functions/_free_start.js', 'utf8')));
});

await t('nothing a customer reads names Jeff Martin', () => {
  // Public pages, marketing, SEO pages, how-to-play lists and the group note.
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const files = [
    'index.html', ...walk('public').filter((f) => /\.(html|xml|txt|json|webmanifest|js)$/.test(f)),
    'functions/_seo_pages.js', 'functions/_seo_page_fn.js', 'functions/_og.js', 'functions/_play_groups.js',
    'functions/golf-groups.js', 'functions/golf-trips.js', 'functions/match-play.js', 'functions/nassau.js', 'functions/skins.js',
    'src/pages/Groups.jsx', 'src/pages/Trips.jsx', 'src/pages/Game.jsx', 'src/pages/Outings.jsx', 'src/pages/Book.jsx', 'src/lib/samples.js', 'src/lib/planList.js', 'src/pages/wizard/PresetStep.jsx',
    ...walk('src/pages').filter((f) => /Home|Landing|Pricing|Faq|FAQ|Buddy|Legal|Plans/.test(f)),
  ];
  for (const f of files) {
    let src = '';
    try { src = readFileSync(f, 'utf8'); } catch { continue; }
    assert.ok(!/jeff[\s_-]?martin/i.test(src), `${f} names Jeff Martin`);
  }
});

console.log(`private-games tests passed (${passed})`);
