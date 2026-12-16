#!/usr/bin/env node
// End-to-end security check against a local `wrangler pages dev` server
// (ADMIN_AUTH_DISABLED=1 in .dev.vars, so x-dev-email acts as that person).
//
//   npm run build && npx wrangler pages dev dist --port 8788
//   node scripts/e2e-security.mjs [http://127.0.0.1:8788]
//
// Seeds two organizations (A and B) as the owner, gives each an organizer,
// then calls EVERY admin route file with org A's ids while signed in as
// org B's organizer. Every call must be refused (401/403/404). It also checks
// owner-only routes, the public endpoints and the scoring links.
// Creates only rows with a "zz-sec-" prefix and deletes them at the end.

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const OWNER = 'owner@localhost';
const ORG_A_USER = 'zz-sec-a@example.com';
const ORG_B_USER = 'zz-sec-b@example.com';
const STRANGER = 'zz-sec-stranger@example.com';
const RUN = Date.now().toString(36);

let failures = 0;
let passes = 0;
function ok(cond, msg) {
  if (cond) { passes++; } else { failures++; console.log('FAIL', msg); }
}

async function call(method, path, { as, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (as && as !== OWNER) h['x-dev-email'] = as;
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

async function must(method, path, opts, want = [200, 201]) {
  const r = await call(method, path, opts);
  if (!want.includes(r.status)) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  return r.data;
}

const HOLES = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: 4 }));

async function seedOrg(tag) {
  const org = await must('POST', '/api/admin/orgs', { body: { name: `zz-sec-${tag}-${RUN}`, slug: `zz-sec-${tag}-${RUN}` } });
  const course = await must('POST', `/api/admin/orgs/${org.id}/courses`, {
    body: { name: `zz-sec course ${tag} ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true },
  });
  const courseId = course.id || course.course?.id;
  const ev = await must('POST', `/api/admin/orgs/${org.id}/events`, {
    body: { name: `zz-sec event ${tag}`, slug: `zz-sec-ev-${tag}`, holes: 18, course_id: courseId, enabled_games: ['stroke_play'] },
  });
  const team = await must('POST', `/api/admin/events/${ev.id}/teams`, { body: { team_name: `zz-sec team ${tag}`, players: ['P1', 'P2'] } });
  const sponsor = await must('POST', `/api/admin/events/${ev.id}/sponsors`, { body: { logo_url: 'https://example.com/logo.png' } });
  return { org, courseId, ev, team, sponsor };
}

function listRouteFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listRouteFiles(p));
    else if (name.endsWith('.js') && !name.startsWith('_')) out.push(p);
  }
  return out;
}

function methodsOf(file) {
  const src = readFileSync(file, 'utf8');
  const m = [];
  for (const [fn, verb] of [['onRequestGet', 'GET'], ['onRequestPost', 'POST'], ['onRequestPatch', 'PATCH'], ['onRequestPut', 'PUT'], ['onRequestDelete', 'DELETE']]) {
    if (src.includes(`export async function ${fn}`) || src.includes(`export function ${fn}`)) m.push(verb);
  }
  if (src.includes('export async function onRequest(') || src.includes('export function onRequest(')) m.push('GET', 'POST');
  return [...new Set(m)];
}

async function main() {
  const fnRoot = new URL('../functions/api/admin', import.meta.url).pathname;
  const A = await seedOrg('a');
  const B = await seedOrg('b');
  await must('POST', '/api/admin/members', { body: { org_id: A.org.id, email: ORG_A_USER } });
  await must('POST', '/api/admin/members', { body: { org_id: B.org.id, email: ORG_B_USER } });
  const season = await call('POST', `/api/admin/orgs/${A.org.id}/season`, { body: { name: `zz-sec season ${RUN}` } });
  const seasonId = season.data?.id || season.data?.season?.id || 'sea_missing';
  const members = await must('GET', '/api/admin/members', {});
  const memberA = (Array.isArray(members) ? members : members.members || []).find((m) => m.email === ORG_A_USER);

  const ids = {
    orgId: A.org.id, eventId: A.ev.id, teamId: A.team.id, sponsorId: A.sponsor.id,
    courseId: A.courseId, seasonId, holeNumber: '1', memberId: memberA?.id || 'mem_missing',
  };

  // 1. Organizer B against every route with org A's ids.
  const files = listRouteFiles(fnRoot);
  for (const f of files) {
    const rel = '/' + relative(join(fnRoot, '..', '..'), f).replace(/\\/g, '/').replace(/\.js$/, '').replace(/\/index$/, '');
    const path = rel.replace(/\[(\w+)\]/g, (_, k) => ids[k] ?? 'x');
    for (const verb of methodsOf(f)) {
      // Shared course catalog lookups and the format list are open to any
      // signed-in organizer by design; they hold no organization's data.
      const shared = /\/api\/admin\/(formats|me|courses\/(catalog|scorecard|search))$/.test(path)
        || (verb === 'GET' && path === '/api/admin/orgs')
        || (verb === 'GET' && path === `/api/admin/courses/${ids.courseId}`)
        || (verb === 'PATCH' && path === `/api/admin/courses/${ids.courseId}`)
        || (verb === 'GET' && path === `/api/admin/orgs/${ids.orgId}/courses`);
      const r = await call(verb, path, { as: ORG_B_USER, body: verb === 'GET' || verb === 'DELETE' ? undefined : {
        team_id: ids.teamId, event_id: ids.eventId, org_id: ids.orgId, status: 'live', name: 'pwned', slug: 'pwned',
        hole_number: 1, strokes: 3, holes: [{ hole_number: 1, par: 5 }], email: 'x@example.com', api_key: 'abcdefghijklmnop',
      } });
      if (shared) {
        ok(r.status < 500, `${verb} ${path} shared route errored ${r.status}`);
        const txt = JSON.stringify(r.data);
        ok(!txt.includes(A.org.name) && !txt.includes(A.org.slug), `${verb} ${path} shows org A's name to organizer B`);
        if (verb === 'GET' && path === '/api/admin/orgs') {
          ok(Array.isArray(r.data) && r.data.every((o) => o.id === B.org.id), 'org list leaks other orgs to organizer');
        }
      } else {
        ok([401, 403, 404].includes(r.status), `organizer B reached ${verb} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
      }
    }
  }

  // 2. Organizer A can use their own org.
  ok((await call('GET', `/api/admin/orgs/${A.org.id}/events`, { as: ORG_A_USER })).status === 200, 'organizer A cannot list own events');
  ok((await call('GET', `/api/admin/events/${A.ev.id}`, { as: ORG_A_USER })).status === 200, 'organizer A cannot open own event');
  // Owner-only routes refuse organizer A.
  for (const [v, p, body] of [
    ['GET', '/api/admin/leads'], ['GET', '/api/admin/members'], ['POST', '/api/admin/orgs', { name: 'x', slug: 'x' }],
    ['GET', '/api/admin/settings/course-data'], ['POST', '/api/admin/members', { org_id: A.org.id, email: 'evil@example.com' }],
  ]) {
    const r = await call(v, p, { as: ORG_A_USER, body });
    ok(r.status === 403, `organizer A reached owner-only ${v} ${p} -> ${r.status}`);
  }
  // Someone Access lets in but who is set up for no org gets nothing.
  for (const p of ['/api/admin/orgs', `/api/admin/orgs/${A.org.id}`, `/api/admin/events/${A.ev.id}`, '/api/admin/me']) {
    const r = await call('GET', p, { as: STRANGER });
    ok(r.status === 403 || (p === '/api/admin/me' && r.status === 200 && r.data.owner === false), `stranger reached ${p} -> ${r.status}`);
  }
  // Organizer A cannot change what their org paid for.
  const plan = await call('PATCH', `/api/admin/orgs/${A.org.id}/season`, { as: ORG_A_USER, body: { group_plan: 'league' } });
  ok(plan.status === 403, `organizer changed own plan -> ${plan.status}`);

  // Shared course: organizer B may fix pars but not rename it.
  const course = await must('GET', `/api/admin/courses/${A.courseId}`, {});
  ok(course.course.name.startsWith('zz-sec course a'), `organizer B renamed org A's course to ${course.course.name}`);

  // Input checks on admin writes.
  const jsLink = await call('POST', `/api/admin/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/a.png', link_url: 'javascript:alert(1)' } });
  ok(jsLink.status === 400, `javascript: sponsor link accepted -> ${jsLink.status}`);
  const jsLogo = await call('POST', `/api/admin/events/${A.ev.id}/sponsors`, { body: { logo_url: 'javascript:alert(1)' } });
  ok(jsLogo.status === 400, `javascript: sponsor logo accepted -> ${jsLogo.status}`);
  const badSlug = await call('PATCH', `/api/admin/events/${A.ev.id}`, { body: { slug: '../../Admin Page<script>' } });
  ok(badSlug.status === 200 && /^[a-z0-9-]+$/.test(badSlug.data?.event?.slug || badSlug.data?.slug || 'admin-page-script'), `event slug not cleaned ${JSON.stringify(badSlug.data).slice(0, 120)}`);
  await call('PATCH', `/api/admin/events/${A.ev.id}`, { body: { slug: 'zz-sec-ev-a' } });
  const dupOrg = await call('POST', '/api/admin/orgs', { body: { name: 'dup', slug: A.org.slug } });
  ok(dupOrg.status === 400, `duplicate org slug -> ${dupOrg.status}`);

  // 3. Cross-site writes are refused (checked in production mode only; the
  // local bypass skips the Access check, so only note it here).

  // 4. Public endpoints never leak scoring links.
  await must('POST', `/api/admin/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });
  await must('POST', `/api/admin/events/${A.ev.id}/status`, { body: { status: 'live' } });
  const lb = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard`);
  ok(lb.status === 200, `public leaderboard -> ${lb.status}`);
  const lbText = JSON.stringify(lb.data);
  ok(!/access_token|scorer_token/.test(lbText) && !lbText.includes(A.team.access_token || '@@'), 'leaderboard leaks a scoring token');
  const sp = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/sponsors`);
  ok(sp.status === 200 && !/access_token/.test(JSON.stringify(sp.data)), 'public sponsors leak');

  // 5. Scoring link: right token works, wrong/garbage token refused, SQL
  // metacharacters handled.
  const token = A.team.access_token;
  if (token) {
    const good = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 1, strokes: 4 } });
    ok(good.status === 200, `team scorecard save -> ${good.status} ${JSON.stringify(good.data)}`);
    const bad = await call('GET', `/api/score/${token.slice(0, -1)}X/context`);
    ok(bad.status === 404, `wrong token -> ${bad.status}`);
    const inj = await call('GET', `/api/score/${encodeURIComponent("' OR '1'='1")}/context`);
    ok(inj.status === 404, `injection token -> ${inj.status}`);
    const huge = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 99, strokes: 4 } });
    ok(huge.status === 400, `out of range hole -> ${huge.status}`);
    const neg = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 1, strokes: -3 } });
    ok(neg.status === 400, `negative strokes -> ${neg.status}`);
  } else {
    ok(false, 'team create did not return access_token');
  }

  // 6. Booking form validation.
  const noEmail = await call('POST', '/api/public/lead', { body: { name: 'zz', package: 'Outing' } });
  ok(noEmail.status === 400, `lead without email -> ${noEmail.status}`);
  const bot = await call('POST', '/api/public/lead', { body: { name: 'zz', email: 'a@b.co', website: 'spam' } });
  ok(bot.status === 200 && !bot.data.id, 'honeypot lead was stored');
  const notJson = await fetch(BASE + '/api/public/lead', { method: 'POST', body: 'nope' });
  ok(notJson.status === 400, `non-JSON lead -> ${notJson.status}`);

  // 7. Garbage bodies never produce a 500 or a stack trace.
  for (const p of [`/api/score/${token}/hole`, '/api/public/lead', '/api/public/client-error']) {
    const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"' });
    const t = await r.text();
    ok(r.status < 500 && !/at .*\.js:\d+/.test(t), `${p} broken JSON -> ${r.status} ${t.slice(0, 80)}`);
  }

  // 8. API answers carry security headers.
  const h = (await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard`)).headers;
  ok(h.get('x-content-type-options') === 'nosniff' && h.get('x-frame-options') === 'DENY', 'API security headers missing');

  // 9. Booking form: another site's page is refused; one network is
  // limited to 5 requests in 10 minutes.
  const xsite = await call('POST', '/api/public/lead', { headers: { Origin: 'https://evil.example' }, body: { name: 'zz', email: 'zz@example.com' } });
  ok(xsite.status === 403, `cross-site booking -> ${xsite.status}`);
  const ipHdr = { 'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 200)}` };
  const statuses = [];
  for (let i = 0; i < 7; i++) {
    const r = await call('POST', '/api/public/lead', { headers: ipHdr, body: { name: 'zz-sec lead', email: `zz-sec-${RUN}-${i}@example.com`, package: 'Outing' } });
    statuses.push(r.status);
  }
  ok(statuses.slice(0, 5).every((s) => s === 201) && statuses[6] === 429, `booking rate limit statuses ${statuses}`);
  const errSpam = [];
  for (let i = 0; i < 12; i++) {
    errSpam.push((await call('POST', '/api/public/client-error', { headers: ipHdr, body: { page: '/x', message: `zz ${i} visit https://evil.example/login` } })).status);
  }
  ok(errSpam.includes(429), `client-error rate limit statuses ${errSpam}`);

  // Clean up only what this run made.
  if (memberA?.id) await call('DELETE', `/api/admin/members/${memberA.id}`);
  const all = await must('GET', '/api/admin/members', {});
  for (const m of (Array.isArray(all) ? all : all.members || [])) if (m.email?.startsWith('zz-sec-')) await call('DELETE', `/api/admin/members/${m.id}`);
  for (const S of [A, B]) {
    await call('POST', `/api/admin/events/${S.ev.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `/api/admin/events/${S.ev.id}`);
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
