// Leaderboard embed (FL-20): framing allowed only on /embed/*, service
// worker stays away, helpers build safe snippets and rows.
// Run: node tests/embed.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { embedPath, embedSnippet, embedRows, embedScore, embedThru, embedPollMs } from '../src/lib/embed.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Parse public/_headers into [{ path, lines }].
function blocks(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) out.push({ path: raw.trim(), lines: [] });
    else out[out.length - 1].lines.push(raw.trim());
  }
  return out;
}
const hdr = blocks(read('public/_headers'));
const block = (p) => hdr.find((b) => b.path === p);

t('site-wide rule still refuses framing by other sites', () => {
  const all = block('/*');
  assert.ok(all.lines.includes('X-Frame-Options: SAMEORIGIN'));
  const csp = all.lines.find((l) => l.startsWith('Content-Security-Policy:'));
  assert.match(csp, /frame-ancestors 'self';/);
  assert.match(csp, /frame-src 'none'/);
});

t('/embed/* detaches the no-framing headers and allows any site to frame it', () => {
  const e = block('/embed/*');
  assert.ok(e, '/embed/* block missing');
  assert.ok(e.lines.includes('! X-Frame-Options'));
  assert.ok(e.lines.includes('! Content-Security-Policy'));
  const csp = e.lines.find((l) => l.startsWith('Content-Security-Policy:'));
  assert.match(csp, /frame-ancestors \*;/);
  // Everything else in the policy matches the site-wide one.
  const site = block('/*').lines.find((l) => l.startsWith('Content-Security-Policy:'));
  assert.equal(csp.replace('frame-ancestors *', "frame-ancestors 'self'"), site);
  assert.ok(!e.lines.some((l) => /^X-Frame-Options:/i.test(l)));
});

t('no other block allows framing', () => {
  for (const b of hdr) {
    if (b.path === '/embed/*') continue;
    for (const l of b.lines) {
      assert.ok(!/frame-ancestors \*/.test(l), `${b.path} allows framing`);
      assert.ok(!/^!\s*(X-Frame-Options|Content-Security-Policy)/i.test(l), `${b.path} detaches a framing header`);
    }
  }
});

t('service worker leaves /embed/ to the network, before the page branch', () => {
  const sw = read('public/sw.js');
  const skip = sw.indexOf("p.startsWith('/embed/')) return;");
  const nav = sw.indexOf("request.mode === 'navigate'");
  assert.ok(skip > 0 && nav > 0 && skip < nav);
  const m = sw.match(/const PLAYER_PAGE = (\/.*\/);/);
  assert.ok(m && !new Function(`return ${m[1]}`)().test('/embed/o/a/e/b'));
  assert.match(read('src/main.jsx'), /!location\.pathname\.startsWith\('\/embed\/'\)/);
});

t('embed route is registered with no app bars', () => {
  assert.match(read('src/App.jsx'), /<Route path="\/embed\/o\/:orgSlug\/e\/:eventSlug" element=\{<EmbedLeaderboard \/>\} \/>/);
});

t('paths and snippets only for clean slugs and origins', () => {
  assert.equal(embedPath('weaverridge', 'red-white-blue'), '/embed/o/weaverridge/e/red-white-blue');
  assert.equal(embedPath('a"b', 'x'), null);
  assert.equal(embedPath('ok', '<script>'), null);
  assert.equal(embedPath('', 'x'), null);
  assert.equal(
    embedSnippet('https://fairwayslive.com', 'org', 'ev'),
    '<iframe src="https://fairwayslive.com/embed/o/org/e/ev" title="Live leaderboard" width="100%" height="600" style="border:0" loading="lazy"></iframe>',
  );
  assert.equal(embedSnippet('javascript:alert(1)', 'org', 'ev'), '');
  assert.equal(embedSnippet('https://x.com"onload="a', 'org', 'ev'), '');
});

t('rows: places, score and thru; hidden board gives none', () => {
  const data = {
    event: { holes: 18, status: 'live', enabled_games: [] },
    teams: [
      { team_name: 'Smith', holes_completed: 18, to_par: -4, card_off_tied: false },
      { team_name: 'Jones', holes_completed: 9, to_par: -2 },
      { team_name: 'Lee', holes_completed: 9, to_par: -2 },
      { team_name: 'Kim', holes_completed: 0, to_par: 0 },
    ],
  };
  const rows = embedRows(data);
  assert.deepEqual(rows.map((r) => r.pos), ['1', 'T2', 'T2', '–']);
  assert.deepEqual(rows.map((r) => r.thru), ['F', '9', '9', '–']);
  assert.equal(rows[0].score, '-4');
  assert.equal(rows[3].score, '–');
  assert.deepEqual(embedRows({ ...data, hidden: true }), []);
  assert.deepEqual(embedRows(null), []);
});

t('points games show points', () => {
  assert.equal(embedScore({ holes_completed: 3, sf_points: 9 }, 'stableford'), '9 pts');
  assert.equal(embedScore({ holes_completed: 3, jm_points: 5 }, 'jeff_martin'), '5 pts');
  assert.equal(embedThru({ holes_completed: 9 }, 9), 'F');
});

t('polls every 30 s while live, 5 min once final', () => {
  assert.equal(embedPollMs({ event: { status: 'live' } }), 30000);
  assert.equal(embedPollMs({ event: { status: 'completed' } }), 300000);
  assert.equal(embedPollMs(null), 30000);
});
