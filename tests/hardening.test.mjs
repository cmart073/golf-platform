// Input cleaning used by the admin and public endpoints.
import assert from 'node:assert/strict';
import { cleanSlug, cleanUrl } from '../functions/_shared.js';
import { sameOrigin } from '../functions/_rate_limit.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('slugs keep only letters, numbers and dashes', () => {
  assert.equal(cleanSlug('Spring Scramble 2027'), 'spring-scramble-2027');
  assert.equal(cleanSlug('../../Admin<script>'), 'admin-script');
  assert.equal(cleanSlug('Café Open'), 'cafe-open');
  assert.equal(cleanSlug('---'), '');
  assert.equal(cleanSlug('x'.repeat(200)).length, 80);
});

t('only http and https addresses are accepted', () => {
  assert.equal(cleanUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
  assert.equal(cleanUrl(''), null);
  assert.equal(cleanUrl(null), null);
  assert.equal(cleanUrl('javascript:alert(1)'), undefined);
  assert.equal(cleanUrl('data:text/html,hi'), undefined);
  assert.equal(cleanUrl('https://a b.com'), undefined);
  assert.equal(cleanUrl('not a url'), undefined);
});

t('posts from another site are refused', () => {
  const req = (origin) => new Request('https://fairwayslive.com/api/public/lead', { method: 'POST', headers: origin ? { Origin: origin } : {} });
  assert.equal(sameOrigin(req('https://fairwayslive.com')), true);
  assert.equal(sameOrigin(req(null)), true);
  assert.equal(sameOrigin(req('https://evil.example')), false);
});


// FL-1 hole sponsors: name and hole checks.
const { cleanSponsorName, cleanHoleNumber, holeSponsorMap } = await import('../functions/_sponsors.js');

t('sponsor names are plain, trimmed and at most 60 characters', () => {
  assert.equal(cleanSponsorName(null), null);
  assert.equal(cleanSponsorName('   '), null);
  assert.equal(cleanSponsorName('  Acme\u0007  Hardware\n'), 'Acme Hardware');
  assert.equal(cleanSponsorName('Bob\u202eevil'), 'Bobevil');
  assert.equal(cleanSponsorName('x'.repeat(60)), 'x'.repeat(60));
  assert.ok(cleanSponsorName('x'.repeat(61)).error);
  assert.ok(cleanSponsorName(42).error);
  assert.equal(cleanSponsorName('<b>Acme</b>'), '<b>Acme</b>', 'kept as text; React escapes it');
});

t('sponsor hole must be a whole number on the course, or the whole event', () => {
  assert.deepEqual(cleanHoleNumber(null, 18), { value: null });
  assert.deepEqual(cleanHoleNumber('', 18), { value: null });
  assert.deepEqual(cleanHoleNumber(7, 18), { value: 7 });
  assert.deepEqual(cleanHoleNumber('9', 9), { value: 9 });
  assert.ok(cleanHoleNumber(10, 9).error);
  assert.ok(cleanHoleNumber(0, 18).error);
  assert.ok(cleanHoleNumber(7.5, 18).error);
  assert.ok(cleanHoleNumber('7; DROP TABLE x', 18).error);
  assert.ok(cleanHoleNumber(-1, 18).error);
  assert.deepEqual(cleanHoleNumber(18, undefined), { value: 18 });
});

t('hole sponsor map keeps hole rows only, first wins', () => {
  const m = holeSponsorMap([
    { hole_number: null, logo_url: 'https://a', name: 'Event' },
    { hole_number: 7, logo_url: 'https://b', name: 'Acme', link_url: 'https://acme' },
    { hole_number: 7, logo_url: 'https://c', name: 'Second' },
    { logo_url: 'https://d' },
  ]);
  assert.deepEqual(Object.keys(m), ['7']);
  assert.deepEqual(m[7], { name: 'Acme', logo_url: 'https://b', link_url: 'https://acme' });
  assert.deepEqual(holeSponsorMap(undefined), {});
});

console.log('All hardening tests passed');


// FL-12: brand copy stays location-free (no town or state tag on the public site).
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const files = ['index.html', ...readdirSync(new URL('src/pages/', root)).filter((f) => f.endsWith('.jsx')).map((f) => `src/pages/${f}`)];
  t('public site copy names no town or state', () => {
    for (const f of files) {
      let text = readFileSync(new URL(f, root), 'utf8');
      // FL-27: the Terms name the county for court disputes (legal text, not
      // brand copy). That one constant is the only place allowed.
      if (f === 'src/pages/Legal.jsx') text = text.replace("const VENUE_COUNTY = 'Peoria';", '');
      assert.doesNotMatch(text, /peoria|central illinois|bloomington|, IL\b/i, `${f} has a location tag`);
    }
  });
}

// FL-10: one shared helper for API replies and tokens.
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const shared = await import('../functions/_shared.js');
  const tokens = await import('../functions/_tokens.js');
  const root = new URL('../functions/', import.meta.url);
  const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [`${dir}${e.name}`] : []);
  const files = walk('');

  await (async () => {
    const r = shared.json({ a: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Content-Type'), 'application/json');
    assert.equal(r.headers.get('Cache-Control'), null);
    assert.deepEqual(await r.json(), { a: 1 });
    const h = shared.json({}, 201, { 'Cache-Control': 'no-store' });
    assert.equal(h.status, 201);
    assert.equal(h.headers.get('Cache-Control'), 'no-store');
    assert.equal(h.headers.get('Content-Type'), 'application/json');
    const e = shared.err('nope', 404);
    assert.equal(e.status, 404);
    assert.deepEqual(await e.json(), { error: 'nope' });
    assert.equal(shared.err('x').status, 400);
    const w = shared.replyWith({ 'Cache-Control': 'public, max-age=5' });
    assert.equal(w.json({}).headers.get('Cache-Control'), 'public, max-age=5');
    assert.equal(w.err('x', 403).headers.get('Cache-Control'), 'public, max-age=5');
    assert.equal(w.err('x', 403).status, 403);
    console.log('PASS json/err/replyWith keep their headers');
  })();

  t('one token maker, same strength as before', () => {
    assert.equal(tokens.newToken, shared.newToken);
    const tok = shared.newToken();
    assert.match(tok, /^[A-Za-z0-9]{32}$/);
    assert.match(shared.newToken(12), /^[A-Za-z0-9]{12}$/);
    assert.match(shared.newId('lead_'), /^lead_[0-9a-f]{20}$/);
  });

  t('no function file keeps its own copy of the shared helpers', () => {
    const copy = /^(export\s+)?(async\s+)?function\s+(json|err|newId|newToken|now)\s*\(|^(export\s+)?(const|let|var)\s+(json|err|newId|newToken|now)\s*=/m;
    for (const f of files) {
      if (f === '_shared.js') continue;
      const text = readFileSync(new URL(f, root), 'utf8');
      assert.doesNotMatch(text, copy, `functions/${f} defines its own reply/token helper; import it from _shared.js`);
    }
  });

  t('routes keep the cache headers they had before the move', () => {
    const expect = {
      'api/public/org/[orgSlug]/event/[eventSlug]/leaderboard.js': 'public, max-age=5',
      'api/public/org/[orgSlug]/event/[eventSlug]/sponsors.js': 'public, max-age=30',
      'api/public/org/[orgSlug]/season.js': 'public, max-age=30',
      'manage/api/orgs/[orgId]/season.js': 'no-store',
      'manage/api/orgs/[orgId]/summary.js': 'no-store',
      'manage/api/courses/catalog.js': 'no-store',
      'manage/api/courses/scorecard.js': 'no-store',
      'owner/api/settings/course-data.js': 'no-store',
    };
    for (const [f, cc] of Object.entries(expect)) {
      const text = readFileSync(new URL(f, root), 'utf8');
      assert.ok(text.includes(`replyWith({ 'Cache-Control': '${cc}' })`), `${f} lost Cache-Control: ${cc}`);
    }
  });
}

// FL-29: no money-game wording in what players and organizers read. Scans
// quoted strings and JSX text in src/ (code names like bet_config_json are
// not text, so they pass). The Terms page keeps its "does not hold wagers"
// disclaimer until FL-27 replaces it.
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(jsx?|tsx?)$/.test(n)) files.push(p);
    }
  })(srcRoot);
  const BAD = /money games?|side ?bets?|\bwager|gambl|\bbetting\b/i;
  const ALLOW = new Set(['pages/Legal.jsx']);
  t('no money-game wording in site text', () => {
    const hits = [];
    for (const f of files) {
      const rel = f.slice(srcRoot.length + 1).split('\\').join('/');
      if (ALLOW.has(rel)) continue;
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
      const texts = [];
      for (const m of code.matchAll(/'([^'\\\n]|\\.)*'|"([^"\\\n]|\\.)*"|`([^`\\]|\\.)*`/g)) texts.push(m[0]);
      for (const m of code.matchAll(/>([^<>{}]+)</g)) texts.push(m[1]);
      for (const s of texts) if (BAD.test(s)) hits.push(`${rel}: ${s.trim().slice(0, 80)}`);
    }
    assert.deepEqual(hits, []);
  });
  t('the copy guard catches the old wording', () => {
    assert.ok(BAD.test('Side games and money games.'));
    assert.ok(BAD.test('Nassau, side bets, closest'));
    assert.ok(!BAD.test('bet_config_json'));
    assert.ok(!BAD.test('Side games: skins, wolf, nassau and more.'));
  });

  // Same string and JSX-text extraction as above, for one file.
  const textsOf = (f) => {
    const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const texts = [];
    for (const m of code.matchAll(/'([^'\\\n]|\\.)*'|"([^"\\\n]|\\.)*"|`([^`\\]|\\.)*`/g)) texts.push(m[0]);
    for (const m of code.matchAll(/>([^<>{}]+)</g)) texts.push(m[1]);
    return texts;
  };

  // FL-46: the home page shows no dollar amount next to a game word. Plan
  // prices ('$299', 'From $299.', 'Founding course rate $995 ...') carry no
  // game word, so they pass.
  const DOLLAR = /\$\s?\d/;
  const GAME = /\b(skins?|pot|carr(y|ies|ied)|nassau|wolf|press|stakes?|bet|winnings?)\b/i;
  const moneyOnGame = (s) => DOLLAR.test(s) && GAME.test(s);
  t('no dollar amounts on games on the public pages', () => {
    for (const f of [['pages', 'Landing.jsx'], ['pages', 'Groups.jsx'], ['pages', 'Game.jsx'], ['pages', 'Trips.jsx'], ['pages', 'Outings.jsx'], ['pages', 'Pricing.jsx'], ['lib', 'samples.js'], ['lib', 'planList.js']]) {
      const hits = textsOf(join(srcRoot, ...f)).filter(moneyOnGame).map((s) => s.trim().slice(0, 80));
      assert.deepEqual(hits, [], f[1]);
    }
  });
  t('the games dollar guard catches the old demo', () => {
    assert.ok(moneyOnGame('carries $40'));
    assert.ok(moneyOnGame('Pot: $80 · carried from 8'));
    assert.ok(!moneyOnGame('carries 2 skins'));
    assert.ok(!moneyOnGame('$1,500'));
    assert.ok(!moneyOnGame('Founding course rate $995 through March 1, 2027'));
  });

  // FL-49: the site sells no closest-to-the-pin or long-drive contest until
  // one exists. Remove this check in the patch that ships FL-3 contests.
  const CONTEST = /closest[ -]to[ -](the[ -])?pin|long[ -]drive|\bCTP\b/i;
  t('no closest-to-the-pin or long-drive promises in site text', () => {
    const hits = [];
    for (const f of files) {
      const rel = f.slice(srcRoot.length + 1).split('\\').join('/');
      if (ALLOW.has(rel)) continue;
      for (const s of textsOf(f)) if (CONTEST.test(s)) hits.push(`${rel}: ${s.trim().slice(0, 80)}`);
    }
    assert.deepEqual(hits, []);
  });
  t('the contest guard catches the old wording', () => {
    assert.ok(CONTEST.test('Skins, closest to the pin and long drive'));
    assert.ok(CONTEST.test('Closest to pin · 14'));
    assert.ok(CONTEST.test('CTP'));
    assert.ok(!CONTEST.test('Skins and side games alongside the scramble'));
    assert.ok(!CONTEST.test('Birdie · Hole 14'));
  });
}

// FL-31, FL-90: alerts are for errors only. One place sends an alert email
// (sendAlertMail in _alert_mail.js), and on the site only _alert.js may use
// it: for errors and for the monitor's fixed-text test.
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
  walk(new URL('../functions', import.meta.url).pathname);
  t('only _alert.js sends alert emails, and only for errors', () => {
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      if (f.endsWith('/functions/_alert_mail.js')) {
        assert.equal((src.match(/MAIL_WORKER\.fetch\(/g) || []).length, 1, '_alert_mail.js has more than one send');
        assert.ok(!/reportError|_alert\.js'/.test(src), 'a failed alert email must never report itself');
      } else if (f.endsWith('/functions/_alert.js')) {
        assert.equal((src.match(/sendAlertMail\(/g) || []).length, 2, '_alert.js: one send for errors, one for the test');
        assert.ok(!/export function notify/.test(src), '_alert.js exports a request alert again');
      } else {
        assert.ok(!src.includes('sendAlertMail('), `${f} sends alert emails`);
        assert.ok(!src.includes('LEAD_WEBHOOK_URL'), `${f} posts leads to an outside webhook`);
      }
    }
  });
}

// FL-35: Free plan wording matches the 72-hour limit (copy guard).
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const { planList } = await import('../src/lib/planList.js');
  const card = (id) => planList().find((p) => p.id === id);
  for (const bad of ['forever', 'Every round counts', 'Season points table for 2']) {
    if (JSON.stringify(card('free')).includes(bad)) throw new Error(`FL-35: Free card still says "${bad}"`);
  }
  if (!card('free').items.includes('Deleted 72 hours after your last score')) throw new Error('FL-35: Free card must say 72 hours');
  if (card('foursome').items[0] !== 'Everything in Free, and your rounds stay') throw new Error('FL-35: Foursome keeps the rounds');
  if (read('src/components/UpgradeRequest.jsx').includes('stay as they are')) throw new Error('FL-35: upgrade done text');
  if (read('src/components/FreeStart.jsx').includes('Play another round')) throw new Error('FL-35: Free ready screen');
  if (!read('src/pages/Login.jsx').includes('Free group codes stop working')) throw new Error('FL-35: login fine print');
  if (!read('src/pages/SeasonStandings.jsx').includes('Free rounds are kept 72 hours after the last score')) throw new Error('FL-35: season 72h line');
  console.log('PASS FL-35 Free wording matches the 72-hour limit');
}

// FL-53: the help line sits where players and organizers are, and the
// address comes from one place.
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  t('help line is on the scorecard, scorer, season and admin pages', () => {
    for (const f of ['src/pages/ScoreEntry.jsx', 'src/pages/MatchScorer.jsx', 'src/pages/SeasonStandings.jsx', 'src/owner/OwnerHome.jsx']) {
      const src = read(f);
      assert.ok(src.includes("import HelpLine from '../components/HelpLine.jsx'") && src.includes('<HelpLine />'), `${f} has no help line`);
    }
    for (const f of ['src/pages/TVMode.jsx', 'src/pages/EmbedLeaderboard.jsx']) {
      assert.ok(!read(f).includes('HelpLine'), `${f} shows the help line on a big screen or embed`);
    }
  });
  t('help line takes the address from contact.js', () => {
    const src = read('src/components/HelpLine.jsx');
    assert.ok(src.includes('CONTACT_EMAIL') && src.includes('CONTACT_MAILTO'));
    assert.ok(!src.includes('@fairwayslive.com'), 'HelpLine hard-codes the address');
  });
}
