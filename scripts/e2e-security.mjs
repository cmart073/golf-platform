#!/usr/bin/env node
// End-to-end security check against a local `wrangler pages dev` server
// (ADMIN_AUTH_DISABLED=1 in .dev.vars, so x-dev-email acts as that person;
// E2E_BYPASS=1 there too, so ?nocache=1 skips the 5 s board cache, FL-37).
//
//   npm run build && npx wrangler pages dev dist --port 8788
//   node scripts/e2e-security.mjs [http://127.0.0.1:8788]
//
// Seeds two organizations (A and B) as the owner, gives each an organizer,
// then calls EVERY customer route file (/manage/api) with org A's ids while
// signed in as org B's organizer, and every owner route (/owner/api) as an
// organizer. Every call must be refused (401/403/404). It also checks
// owner-only routes, the public endpoints and the scoring links.
// Creates only rows with a "zz-sec-" prefix and deletes them at the end.

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';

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

// A path that starts with ~ is in the signed-in API of whoever calls: the
// owner's (/owner/api) for the owner, the customers' (/manage/api) for an
// organizer.
async function call(method, path, { as, body, headers = {} } = {}) {
  path = path.replace(/^~/, as && as !== OWNER ? '/manage/api' : '/owner/api');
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
  const org = await must('POST', '~/orgs', { body: { name: `zz-sec-${tag}-${RUN}`, slug: `zz-sec-${tag}-${RUN}` } });
  const course = await must('POST', `~/orgs/${org.id}/courses`, {
    body: { name: `zz-sec course ${tag} ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true },
  });
  const courseId = course.id || course.course?.id;
  const ev = await must('POST', `~/orgs/${org.id}/events`, {
    body: { name: `zz-sec event ${tag}`, slug: `zz-sec-ev-${tag}`, holes: 18, course_id: courseId, enabled_games: ['stroke_play'] },
  });
  const team = await must('POST', `~/events/${ev.id}/teams`, { body: { team_name: `zz-sec team ${tag}`, players: ['P1', 'P2'] } });
  const sponsor = await must('POST', `~/events/${ev.id}/sponsors`, { body: { logo_url: 'https://example.com/logo.png' } });
  return { org, courseId, ev, team, sponsor };
}

function listRouteFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listRouteFiles(p));
    else if (name.endsWith('.js') && !name.startsWith('_') && !name.startsWith('[[')) out.push(p);
  }
  return out;
}

function methodsOf(file) {
  const src = readFileSync(file, 'utf8');
  const m = [];
  for (const [fn, verb] of [['onRequestGet', 'GET'], ['onRequestPost', 'POST'], ['onRequestPatch', 'PATCH'], ['onRequestPut', 'PUT'], ['onRequestDelete', 'DELETE']]) {
    if (src.includes(`export async function ${fn}`) || src.includes(`export function ${fn}`) || new RegExp(`export \\{[^}]*\\b${fn}\\b[^}]*\\} from`).test(src)) m.push(verb);
  }
  if (src.includes('export async function onRequest(') || src.includes('export function onRequest(')) m.push('GET', 'POST');
  return [...new Set(m)];
}

// One request under another host name, as Cloudflare would pass it on. fetch()
// can't set Host.
function onHost(host, path, { method = 'GET', headers = {} } = {}) {
  const u = new URL(BASE);
  return new Promise((resolve, reject) => {
    const req = request({ hostname: u.hostname, port: u.port, path, method, headers: { ...headers, Host: host } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, text, location: res.headers.location || '', type: res.headers['content-type'] || '' }));
    });
    req.on('error', reject);
    req.end();
  });
}

// FL-91: each area answers on its own address only. x-dev-email and the
// local bypass are sent along to prove they mean nothing off localhost.
async function hostRules(A) {
  const SITE = 'fairwayslive.com', MINE = 'owner.fairwayslive.com', PAGES = 'golf-platform.pages.dev', OLD = 'live.cmart073.com';
  const headers = { 'x-dev-email': ORG_A_USER };
  const owns = /src\/owner|\/owner\/assets\//;
  for (const host of [SITE, `www.${SITE}`, PAGES, `abc.${PAGES}`, OLD]) {
    for (const p of ['/owner', '/owner/', '/owner/org/x', '/owner/index.html', '/owner/assets/index.js', '/%6fwner', '/%6Fwner/index.html', '//owner', '/owner/../owner/index.html']) {
      const r = await onHost(host, p, { headers });
      ok(!owns.test(r.text), `${host}${p} serves the owner app -> ${r.status}`);
      if (/^\/owner/.test(p)) ok(r.status === 404, `${host}${p} -> ${r.status}`);
    }
    for (const p of ['/owner/api/orgs', '/owner/api/me', '/owner/api/leads', '/owner/api/nothing-here']) {
      const r = await onHost(host, p, { headers });
      ok(r.status === 404 && JSON.parse(r.text).error === 'Not found', `${host}${p} -> ${r.status} ${r.text.slice(0, 80)}`);
    }
  }
  for (const host of [MINE, PAGES, `abc.${PAGES}`, OLD]) {
    for (const p of ['/manage', '/manage/org/x']) {
      const r = await onHost(host, p, { headers });
      ok(r.status === 404, `${host}${p} -> ${r.status}`);
    }
    for (const p of ['/manage/api/orgs', `/manage/api/events/${A.ev.id}`]) {
      const r = await onHost(host, p, { headers });
      ok(r.status === 404 && !r.text.includes('zz-sec'), `${host}${p} -> ${r.status} ${r.text.slice(0, 80)}`);
    }
  }
  // The owner's address: nothing of the public site, and its own area only
  // with a sign-in.
  for (const p of [`/o/${A.org.slug}/e/zz-sec-ev-a`, '/api/public/pricing', '/golf-groups', '/api/admin/orgs']) {
    const r = await onHost(MINE, p, { headers });
    ok(r.status === 404, `${MINE}${p} -> ${r.status}`);
  }
  const front = await onHost(MINE, '/');
  ok(front.status === 302 && front.location === '/owner', `${MINE}/ -> ${front.status} ${front.location}`);
  for (const p of ['/owner', '/owner/assets/index.js']) {
    const r = await onHost(MINE, p, { headers });
    ok(r.status === 404 && !owns.test(r.text), `${MINE}${p} without a sign-in -> ${r.status}`);
  }
  const mine = await onHost(MINE, '/owner/api/orgs', { headers });
  ok([401, 500].includes(mine.status) && !mine.text.includes('zz-sec'), `${MINE}/owner/api/orgs without a sign-in -> ${mine.status}`);
  const cust = await onHost(SITE, '/manage/api/orgs', { headers });
  ok(cust.status === 401, `${SITE}/manage/api/orgs without a sign-in -> ${cust.status}`);
}

async function main() {
  const A = await seedOrg('a');
  const B = await seedOrg('b');
  await must('POST', '~/members', { body: { org_id: A.org.id, email: ORG_A_USER } });
  await must('POST', '~/members', { body: { org_id: B.org.id, email: ORG_B_USER } });
  const season = await call('POST', `~/orgs/${A.org.id}/season`, { body: { name: `zz-sec season ${RUN}` } });
  const seasonId = season.data?.id || season.data?.season?.id || 'sea_missing';
  const members = await must('GET', '~/members', {});
  const memberA = (Array.isArray(members) ? members : members.members || []).find((m) => m.email === ORG_A_USER);

  const ids = {
    orgId: A.org.id, eventId: A.ev.id, teamId: A.team.id, sponsorId: A.sponsor.id,
    courseId: A.courseId, seasonId, holeNumber: '1', memberId: memberA?.id || 'mem_missing',
  };

  const bodyFor = (verb) => (verb === 'GET' || verb === 'DELETE' ? undefined : {
    team_id: ids.teamId, event_id: ids.eventId, org_id: ids.orgId, status: 'live', name: 'pwned', slug: 'pwned',
    hole_number: 1, strokes: 3, holes: [{ hole_number: 1, par: 5 }], email: 'x@example.com', api_key: 'abcdefghijklmnop',
  });
  // [path, verb] for every route file of one area, with org A's ids in it.
  const routes = (area) => {
    const root = new URL('../functions', import.meta.url).pathname;
    return listRouteFiles(join(root, area, 'api')).flatMap((f) => {
      const path = '/' + relative(root, f).replace(/\\/g, '/').replace(/\.js$/, '').replace(/\/index$/, '').replace(/\[(\w+)\]/g, (_, k) => ids[k] ?? 'x');
      return methodsOf(f).map((verb) => [path, verb]);
    });
  };

  // 1. Organizer B against every customer route with org A's ids.
  for (const [path, verb] of routes('manage')) {
    // Shared course catalog lookups and the format list are open to any
    // signed-in organizer by design; they hold no organization's data.
    const shared = /\/manage\/api\/(formats|me|courses\/(catalog|scorecard|search))$/.test(path)
      || (verb === 'GET' && path === '/manage/api/orgs')
      || (verb === 'GET' && path === `/manage/api/courses/${ids.courseId}`)
      || (verb === 'PATCH' && path === `/manage/api/courses/${ids.courseId}`)
      || (verb === 'GET' && path === `/manage/api/orgs/${ids.orgId}/courses`);
    const r = await call(verb, path, { as: ORG_B_USER, body: bodyFor(verb) });
    if (shared) {
      ok(r.status < 500, `${verb} ${path} shared route errored ${r.status}`);
      const txt = JSON.stringify(r.data);
      ok(!txt.includes(A.org.name) && !txt.includes(A.org.slug), `${verb} ${path} shows org A's name to organizer B`);
      if (verb === 'GET' && path === '/manage/api/orgs') {
        ok(Array.isArray(r.data) && r.data.every((o) => o.id === B.org.id), 'org list leaks other orgs to organizer');
      }
    } else {
      ok([401, 403, 404].includes(r.status), `organizer B reached ${verb} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    }
  }

  // 1b. FL-91: nobody but the owner gets an answer from the owner area, even
  // about their own organization, and no owner route has a customer twin.
  const ownerRoutes = routes('owner');
  ok(ownerRoutes.length > 60, `owner routes found: ${ownerRoutes.length}`);
  for (const [path, verb] of ownerRoutes) {
    for (const who of [ORG_A_USER, STRANGER]) {
      const r = await call(verb, path, { as: who, body: bodyFor(verb) });
      ok(r.status === 403, `${who} reached ${verb} ${path} -> ${r.status}`);
    }
  }
  for (const [v, p] of [['GET', 'leads'], ['PATCH', 'leads'], ['POST', 'leads/x/approve'], ['GET', 'members'], ['POST', 'members'], ['GET', 'free-retention'], ['GET', 'settings/course-data'], ['PUT', 'settings/course-data'], ['POST', 'orgs']]) {
    const r = await call(v, `/manage/api/${p}`, { as: ORG_A_USER, body: bodyFor(v) });
    ok(r.status === 404, `the customers' API answers ${v} ${p} -> ${r.status}`);
  }
  // 1c. One address, one spelling. The runtime finds a Function whatever the
  // capitals, so every other spelling must answer "not found" for everyone:
  // every customer and owner route, and the reads that would show org A.
  const SPELL = [(p) => p.replace('/api', '/API'), (p) => p.replace('/api', '/Api'), (p) => p.replace(/^\/(\w)/, (_, c) => `/${c.toUpperCase()}`), (p) => p.toUpperCase().replace(/^(\/\w+\/\w+)(.*)/, (_, a) => a + p.slice(a.length)),
    (p) => p.replace('/api', '//api'), (p) => `/${p}`, (p) => p.replace('/api', '/%61pi'), (p) => p.replace('/api', '/api.'), (p) => p.replace('/api', '/api;x'), (p) => p.replace('/api/', '/api//'), (p) => p.replace('/api/', '/api%2f')];
  const spelled = [];
  for (const [path, verb] of [...routes('manage'), ...ownerRoutes]) for (const how of SPELL) for (const as of [ORG_B_USER, ORG_A_USER, STRANGER]) spelled.push([verb, how(path), as]);
  while (spelled.length) {
    await Promise.all(spelled.splice(0, 24).map(async ([verb, path, as]) => {
      const r = await call(verb, path, { as, body: bodyFor(verb) });
      // An address that doesn't begin with /manage or /owner as written can miss
      // every Function: then it is the site's empty page, or a 405 for a write.
      const empty = typeof r.data === 'string' && !r.data.includes('zz-sec');
      ok(r.status === 404 || ((r.status === 200 || r.status === 405) && empty && !/^\/(manage|owner)(\/|$)/.test(path)), `${as} got ${r.status} for ${verb} ${path} ${JSON.stringify(r.data).slice(0, 80)}`);
    }));
  }
  const still = await must('GET', `~/events/${A.ev.id}`, {});
  ok(JSON.stringify(still).includes('zz-sec team a'), "org A's team is gone after the spelling checks");

  // The owner's email has no owner rights in the customer area.
  const own = await call('GET', `/manage/api/orgs/${A.org.id}`, { headers: { 'x-dev-email': OWNER } });
  ok(own.status === 403, `the owner's email opened a customer's group at /manage -> ${own.status}`);
  // The old addresses are gone, for everyone.
  for (const p of ['/api/admin', '/api/admin/me', '/api/admin/orgs', '/api/admin/leads', `/api/admin/events/${A.ev.id}`]) {
    for (const verb of ['GET', 'POST']) {
      const r = await call(verb, p, { body: verb === 'POST' ? {} : undefined });
      ok(r.status === 404 && r.data?.error === 'Not found', `${verb} ${p} still answers -> ${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
    }
  }
  await hostRules(A);

  // 2. Organizer A can use their own org.
  ok((await call('GET', `~/orgs/${A.org.id}/events`, { as: ORG_A_USER })).status === 200, 'organizer A cannot list own events');
  ok((await call('GET', `~/events/${A.ev.id}`, { as: ORG_A_USER })).status === 200, 'organizer A cannot open own event');
  // Someone Access lets in but who is set up for no org gets nothing.
  for (const p of ['~/orgs', `~/orgs/${A.org.id}`, `~/events/${A.ev.id}`, '~/me']) {
    const r = await call('GET', p, { as: STRANGER });
    ok(r.status === 403, `stranger reached ${p} -> ${r.status}`);
  }
  // Organizer A cannot change what their org paid for.
  const plan = await call('PATCH', `~/orgs/${A.org.id}/season`, { as: ORG_A_USER, body: { group_plan: 'league' } });
  ok(plan.status === 403, `organizer changed own plan -> ${plan.status}`);

  // Shared course: organizer B may fix pars but not rename it.
  const course = await must('GET', `~/courses/${A.courseId}`, {});
  ok(course.course.name.startsWith('zz-sec course a'), `organizer B renamed org A's course to ${course.course.name}`);
  const rate0 = course.course.slope_rating ?? null;
  const metaTry = await call('PATCH', `~/courses/${A.courseId}`, { as: ORG_B_USER, body: { slope_rating: 154, course_rating: 80.1, tee_name: 'pwned', source: 'manual' } });
  const after = await must('GET', `~/courses/${A.courseId}`, {});
  ok(metaTry.status < 500 && (after.course.slope_rating ?? null) === rate0 && after.course.tee_name !== 'pwned', `organizer B changed org A's course rating/tee -> ${after.course.slope_rating} ${after.course.tee_name}`);

  // Input checks on admin writes.
  const jsLink = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/a.png', link_url: 'javascript:alert(1)' } });
  ok(jsLink.status === 400, `javascript: sponsor link accepted -> ${jsLink.status}`);
  const jsLogo = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'javascript:alert(1)' } });
  ok(jsLogo.status === 400, `javascript: sponsor logo accepted -> ${jsLogo.status}`);

  // Hole sponsors (FL-1): checks on hole and name, one sponsor per hole,
  // org scoping on PATCH, and the scoring context shows only this event's.
  const h7 = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/h7.png', name: '  Acme\u0007 Hardware ', hole_number: 7 } });
  ok(h7.status === 201 && h7.data?.hole_number === 7 && h7.data?.name === 'Acme Hardware', `hole sponsor add -> ${h7.status} ${JSON.stringify(h7.data).slice(0, 120)}`);
  const h7dup = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/x.png', hole_number: 7 } });
  ok(h7dup.status === 409, `second hole-7 sponsor -> ${h7dup.status}`);
  const h19 = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/x.png', hole_number: 19 } });
  ok(h19.status === 400, `hole 19 sponsor on 18 holes -> ${h19.status}`);
  const hBad = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/x.png', hole_number: '3; DROP TABLE sponsors' } });
  ok(hBad.status === 400, `junk hole number -> ${hBad.status}`);
  const longName = await call('POST', `~/events/${A.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/x.png', name: 'x'.repeat(61) } });
  ok(longName.status === 400, `61-char sponsor name -> ${longName.status}`);
  const bH7 = await call('POST', `~/events/${B.ev.id}/sponsors`, { body: { logo_url: 'https://example.com/b7.png', name: 'zz-sec B only', hole_number: 7 } });
  ok(bH7.status === 201, `org B hole sponsor add -> ${bH7.status}`);
  if (h7.data?.id) {
    const crossPatch = await call('PATCH', `~/events/${A.ev.id}/sponsors/${h7.data.id}`, { as: ORG_B_USER, body: { name: 'hijack' } });
    ok([401, 403, 404].includes(crossPatch.status), `org B organizer patched org A sponsor -> ${crossPatch.status}`);
    const wrongEv = await call('PATCH', `~/events/${B.ev.id}/sponsors/${h7.data.id}`, { body: { name: 'moved' } });
    ok(wrongEv.status === 404, `sponsor patched through another event -> ${wrongEv.status}`);
    const mv = await call('PATCH', `~/events/${A.ev.id}/sponsors/${h7.data.id}`, { body: { hole_number: 8, name: 'Acme' } });
    ok(mv.status === 200 && mv.data?.hole_number === 8, `move hole sponsor -> ${mv.status}`);
    const back = await call('PATCH', `~/events/${A.ev.id}/sponsors/${h7.data.id}`, { body: { hole_number: 7 } });
    ok(back.status === 200, `move hole sponsor back -> ${back.status}`);
  }
  if (A.team.access_token) {
    const hctx = await call('GET', `/api/score/${A.team.access_token}/context`);
    const hs = hctx.data?.hole_sponsors || {};
    ok(hctx.status === 200 && hs['7']?.name === 'Acme', `context hole sponsor -> ${JSON.stringify(hs).slice(0, 160)}`);
    ok(!JSON.stringify(hs).includes('zz-sec B only') && !hs['8'] && Object.keys(hs).length === 1, 'context shows another hole or event sponsor');
  }
  const pubSp = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/sponsors?nocache=1`);
  ok(pubSp.status === 200 && (pubSp.data || []).some((x) => x.hole_number === 7 && x.name === 'Acme'), 'public sponsors missing hole/name');
  const badSlug = await call('PATCH', `~/events/${A.ev.id}`, { body: { slug: '../../Admin Page<script>' } });
  ok(badSlug.status === 200 && /^[a-z0-9-]+$/.test(badSlug.data?.event?.slug || badSlug.data?.slug || 'admin-page-script'), `event slug not cleaned ${JSON.stringify(badSlug.data).slice(0, 120)}`);
  await call('PATCH', `~/events/${A.ev.id}`, { body: { slug: 'zz-sec-ev-a' } });
  const dupOrg = await call('POST', '~/orgs', { body: { name: 'dup', slug: A.org.slug } });
  ok(dupOrg.status === 400, `duplicate org slug -> ${dupOrg.status}`);

  // 2b. Plan limits: an organizer is held to what their organization paid
  // for; the owner can go past it.
  const setPlan = (id) => must('PATCH', `~/orgs/${A.org.id}/season`, { body: { group_plan: id, confirm_free: true } });
  const asA = { as: ORG_A_USER };
  await setPlan('group_free');
  const sum = await call('GET', `~/orgs/${A.org.id}/summary`, asA);
  ok(sum.status === 200 && sum.data.plan.id === 'group_free' && !('owner' in sum.data) && !('plans' in sum.data),
    `organizer summary ${sum.status} ${JSON.stringify(sum.data).slice(0, 160)}`);
  ok(sum.data?.usage?.largest_event_players === 2, `summary player count ${sum.data?.usage?.largest_event_players}`);
  const evA = await call('GET', `~/events/${A.ev.id}`, asA);
  ok(evA.data?.plan?.id === 'group_free' && !('owner' in evA.data) && evA.data?.player_count === 2, 'event page plan info');
  const add3 = await call('POST', `~/events/${A.ev.id}/teams`, { ...asA, body: { team_name: 'zz-sec over', players: ['P3', 'P4', 'P5'] } });
  ok(add3.status === 403 && add3.data?.plan_limit, `organizer went past 4 players on Free -> ${add3.status}`);
  // FL-68: Free takes up to 4 players.
  const add34 = await call('POST', `~/events/${A.ev.id}/teams`, { ...asA, body: { team_name: 'zz-sec free 3-4', players: ['P3', 'P4'] } });
  ok(add34.status === 201, `organizer could not reach 4 players on Free -> ${add34.status}`);
  if (add34.data?.id) await call('DELETE', `~/events/${A.ev.id}/teams/${add34.data.id}/delete`);
  const imp = await call('POST', `~/events/${A.ev.id}/teams/import`, { ...asA, body: { teams: [{ team_name: 'zz-sec i1', players: ['Q1', 'Q2', 'Q3'] }] } });
  ok(imp.status === 403, `organizer import past limit -> ${imp.status}`);
  const bulk = await call('POST', `~/events/${A.ev.id}/teams/bulk`, { ...asA, body: { rows: 'zz-sec b1, R1, R2, R3' } });
  ok(bulk.status === 403, `organizer bulk past limit -> ${bulk.status}`);
  const grow = await call('PATCH', `~/events/${A.ev.id}/teams/${A.team.id}`, { ...asA, body: { players: ['P1', 'P2', 'P9', 'P10', 'P11'] } });
  ok(grow.status === 403, `organizer grew a team past limit -> ${grow.status}`);
  const rename = await call('PATCH', `~/events/${A.ev.id}/teams/${A.team.id}`, { ...asA, body: { players: ['P1', 'P2b'] } });
  ok(rename.status === 200, `organizer fixing a name was blocked -> ${rename.status}`);
  const ownerAdd = await call('POST', `~/events/${A.ev.id}/teams`, { body: { team_name: 'zz-sec owner extra', players: ['P3', 'P4', 'P5'] } });
  ok(ownerAdd.status === 201, `owner could not go past the plan -> ${ownerAdd.status}`);
  const overSum = await call('GET', `~/orgs/${A.org.id}/summary`, asA);
  ok(overSum.data?.over_limit === true, 'summary did not flag over limit');
  const renameOver = await call('PATCH', `~/events/${A.ev.id}/teams/${A.team.id}`, { ...asA, body: { team_name: 'zz-sec team a' } });
  ok(renameOver.status === 200, `organizer rename while over limit -> ${renameOver.status}`);
  if (ownerAdd.data?.id) await call('DELETE', `~/events/${A.ev.id}/teams/${ownerAdd.data.id}/delete`);

  const logo = await call('PATCH', `~/orgs/${A.org.id}`, { ...asA, body: { logo_url: 'https://example.com/l.png' } });
  ok(logo.status === 403, `organizer set a logo on Free -> ${logo.status}`);
  const color = await call('PATCH', `~/orgs/${A.org.id}`, { ...asA, body: { brand_color: '#123456' } });
  ok(color.status === 403, `organizer set a color on Free -> ${color.status}`);
  const nameOnly = await call('PATCH', `~/orgs/${A.org.id}`, { ...asA, body: { name: A.org.name, logo_url: null, brand_color: null } });
  ok(nameOnly.status === 200, `organizer name save on Free -> ${nameOnly.status}`);
  const evBrand = await call('PATCH', `~/events/${A.ev.id}`, { ...asA, body: { branding_overrides: { brand_color: '#123456' } } });
  ok(evBrand.status === 403, `organizer event branding on Free -> ${evBrand.status}`);
  const spon = await call('POST', `~/events/${A.ev.id}/sponsors`, { ...asA, body: { logo_url: 'https://example.com/s.png' } });
  ok(spon.status === 403, `organizer added a sponsor on Free -> ${spon.status}`);
  const dbl = await call('PATCH', `~/orgs/${A.org.id}/season-rounds`, { ...asA, body: { event_id: A.ev.id, weight: 2 } });
  ok(dbl.status === 403, `organizer double points on Free -> ${dbl.status}`);
  const place = await call('POST', `~/orgs/${A.org.id}/season`, { ...asA, body: { name: 'zz-sec p', points_mode: 'place_table', points_table: '5,3,1' } });
  ok(place.status === 403, `organizer custom points on Free -> ${place.status}`);
  const best = await call('POST', `~/orgs/${A.org.id}/season`, { ...asA, body: { name: 'zz-sec b', best_rounds: 3 } });
  ok(best.status === 403, `organizer best rounds on Free -> ${best.status}`);
  const plainSeason = await call('POST', `~/orgs/${A.org.id}/season`, { ...asA, body: { name: `zz-sec plain ${RUN}` } });
  ok(plainSeason.status === 201, `organizer plain season on Free -> ${plainSeason.status}`);
  const cl = await call('POST', `~/events/${A.ev.id}/clone`, { ...asA, body: { name: 'zz-sec clone', slug: `zz-sec-clone-${RUN}`, copy_sponsors: true } });
  ok([200, 201].includes(cl.status), `organizer clone -> ${cl.status} ${JSON.stringify(cl.data).slice(0, 120)}`);
  const cloneId = cl.data?.id || cl.data?.event?.id;
  if (cloneId) {
    const c = await call('GET', `~/events/${cloneId}`, asA);
    ok((c.data?.sponsors || []).length === 0, 'clone copied sponsors on Free');
    await call('DELETE', `~/events/${cloneId}`);
  }

  await setPlan('foursome');
  const dbl4 = await call('PATCH', `~/orgs/${A.org.id}/season-rounds`, { ...asA, body: { event_id: A.ev.id, weight: 2 } });
  ok(dbl4.status === 200, `organizer double points on Foursome -> ${dbl4.status}`);
  await call('PATCH', `~/orgs/${A.org.id}/season-rounds`, { ...asA, body: { event_id: A.ev.id, weight: 1 } });
  const add4 = await call('POST', `~/events/${A.ev.id}/teams`, { ...asA, body: { team_name: 'zz-sec four', players: ['P3', 'P4'] } });
  ok(add4.status === 201, `organizer up to 4 players on Foursome -> ${add4.status}`);
  if (add4.data?.id) await call('DELETE', `~/events/${A.ev.id}/teams/${add4.data.id}/delete`);
  const logo4 = await call('PATCH', `~/orgs/${A.org.id}`, { ...asA, body: { logo_url: 'https://example.com/l.png' } });
  ok(logo4.status === 403, `organizer logo on Foursome -> ${logo4.status}`);

  await setPlan('crew');
  const logoC = await call('PATCH', `~/orgs/${A.org.id}`, { ...asA, body: { logo_url: 'https://example.com/l.png', brand_color: '#14532d' } });
  ok(logoC.status === 200, `organizer logo on Crew -> ${logoC.status}`);
  const bestC = await call('PATCH', `~/orgs/${A.org.id}/seasons/${plainSeason.data?.id}`, { ...asA, body: { best_rounds: 3 } });
  ok(bestC.status === 200, `organizer best rounds on Crew -> ${bestC.status}`);
  const placeC = await call('PATCH', `~/orgs/${A.org.id}/seasons/${plainSeason.data?.id}`, { ...asA, body: { points_mode: 'place_table', points_table: '5,3,1' } });
  ok(placeC.status === 403, `organizer custom points on Crew -> ${placeC.status}`);
  const sponC = await call('POST', `~/events/${A.ev.id}/sponsors`, { ...asA, body: { logo_url: 'https://example.com/s.png' } });
  ok(sponC.status === 403, `organizer sponsor on Crew -> ${sponC.status}`);

  await setPlan('league');
  const placeL = await call('PATCH', `~/orgs/${A.org.id}/seasons/${plainSeason.data?.id}`, { ...asA, body: { points_mode: 'place_table', points_table: '5,3,1' } });
  ok(placeL.status === 200, `organizer custom points on League -> ${placeL.status}`);
  const bulkL = await call('POST', `~/events/${A.ev.id}/teams/bulk`, { ...asA, body: { rows: Array.from({ length: 20 }, (_, i) => `zz-sec L${i}, L${i}a, L${i}b`).join('\n') } });
  ok(bulkL.status === 201, `organizer 40 players on League -> ${bulkL.status}`);
  for (const t of bulkL.data?.created || []) await call('DELETE', `~/events/${A.ev.id}/teams/${t.id}/delete`);
  if (plainSeason.data?.id) await call('DELETE', `~/orgs/${A.org.id}/seasons/${plainSeason.data.id}`);
  await call('PATCH', `~/orgs/${A.org.id}`, { body: { logo_url: null, brand_color: null } });
  await setPlan('full');
  const sponF = await call('POST', `~/events/${A.ev.id}/sponsors`, { ...asA, body: { logo_url: 'https://example.com/s2.png' } });
  ok(sponF.status === 201, `organizer sponsor on Full -> ${sponF.status}`);

  // 3. Cross-site writes are refused (checked in production mode only; the
  // local bypass skips the Access check, so only note it here).

  // 4. Public endpoints never leak scoring links.
  await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });
  await must('POST', `~/events/${A.ev.id}/status`, { body: { status: 'live' } });
  const lb = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1`);
  ok(lb.status === 200, `public leaderboard -> ${lb.status}`);
  const lbText = JSON.stringify(lb.data);
  ok(!/access_token|scorer_token/.test(lbText) && !lbText.includes(A.team.access_token || '@@'), 'leaderboard leaks a scoring token');
  const sp = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/sponsors?nocache=1`);
  ok(sp.status === 200 && !/access_token/.test(JSON.stringify(sp.data)), 'public sponsors leak');
  // FL-5: the public results page is the app shell (data comes from the
  // public leaderboard above), and never carries a scoring token.
  const rr = await fetch(`${BASE}/o/${A.org.slug}/e/zz-sec-ev-a/results`);
  const rrText = await rr.text();
  ok(rr.status === 200 && /text\/html/.test(rr.headers.get('content-type') || '') && rrText.includes('id="root"'), `results page -> ${rr.status}`);
  ok(!rrText.includes(A.team.access_token || '@@'), 'results page leaks a scoring token');
  // FL-66: a non-group board previews with the event name only, and its
  // API reply says it is not a group board (no Start free line).
  {
    const evName = (await call('GET', `~/events/${A.ev.id}`)).data?.event?.name || (await call('GET', `~/events/${A.ev.id}`)).data?.name;
    const pg = await fetch(`${BASE}/o/${A.org.slug}/e/zz-sec-ev-a`);
    const pgText = await pg.text();
    const ogt = (/<meta property="og:title" content="([^"]*)"/.exec(pgText) || [])[1] || '';
    ok(pg.status === 200 && ogt.startsWith(String(evName).replace(/"/g, '&quot;')) && !ogt.includes('zz-sec team a'), `FL-66 outing og:title ${ogt} (event ${evName})`);
    ok(lb.data?.org?.group === false, `FL-66 outing board flagged group ${lb.data?.org?.group}`);
    const missing = await fetch(`${BASE}/o/zz-nobody-${RUN}/e/x`);
    const missText = await missing.text();
    ok(missing.status === 200 && /og:title" content="Fairways Live: live scoring for golf outings"/.test(missText), 'FL-66 unknown board keeps the default preview');
  }
  // FL-20: only /embed/* may be framed by other sites; every other page
  // and the API keep their no-framing headers.
  const emb = await fetch(`${BASE}/embed/o/${A.org.slug}/e/zz-sec-ev-a`);
  const embText = await emb.text();
  const embCsp = emb.headers.get('content-security-policy') || '';
  ok(emb.status === 200 && embText.includes('id="root"'), `embed page -> ${emb.status}`);
  ok(!emb.headers.get('x-frame-options'), `embed has X-Frame-Options ${emb.headers.get('x-frame-options')}`);
  ok(/frame-ancestors \*/.test(embCsp) && !/frame-ancestors 'self'/.test(embCsp) && !embCsp.includes(','), `embed CSP ${embCsp.slice(-120)}`);
  ok(!embText.includes(A.team.access_token || '@@'), 'embed page leaks a scoring token');
  for (const pg of ['/', `/o/${A.org.slug}/e/zz-sec-ev-a`, `/o/${A.org.slug}/e/zz-sec-ev-a/results`, '/manage', '/owner']) {
    const r = await fetch(BASE + pg, { redirect: 'manual' });
    if (r.status >= 300 && r.status < 400) continue;
    const csp = r.headers.get('content-security-policy') || '';
    ok(r.headers.get('x-frame-options') === (pg === '/owner' ? 'DENY' : 'SAMEORIGIN') && /frame-ancestors 'self'/.test(csp) && !/frame-ancestors \*/.test(csp), `${pg} framing headers ${r.headers.get('x-frame-options')} ${csp.slice(-60)}`);
  }
  const embApi = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&emb=${Date.now()}`);
  ok(embApi.headers.get('x-frame-options') === 'DENY', 'leaderboard API lost X-Frame-Options DENY');
  await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: false } });
  // The leaderboard is edge-cached for 5 s by path; nocache=1 reads fresh locally (FL-37).
  const lbHidden = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&fresh=${Date.now()}`);
  ok(lbHidden.data?.hidden === true && !(lbHidden.data?.teams || []).length, 'hidden board still sends teams (results page would show them)');
  await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });

  // FL-30: name display. Default full; short shortens names on the server
  // (JSON, not just the screen); whitelisted values; org scoped; noindex
  // headers on season, results and Free pages but not on outing boards.
  // FL-107: the handicap switch, org scoped like the rest.
  const uhPath = `~/events/${A.ev.id}/use-handicaps`;
  const uhBad = await call('PUT', uhPath, { body: { use_handicaps: 'yes' } });
  ok(uhBad.status === 400, `FL-107 bad use_handicaps -> ${uhBad.status}`);
  const uhCross = await call('PUT', uhPath, { as: ORG_B_USER, body: { use_handicaps: true } });
  ok([401, 403, 404].includes(uhCross.status), `FL-107 org B turns on org A strokes -> ${uhCross.status}`);
  for (const on of [true, false]) {
    const uh = await call('PUT', uhPath, { as: ORG_A_USER, body: { use_handicaps: on } });
    ok(uh.status === 200 && uh.data?.use_handicaps === on, `FL-107 set strokes ${on} -> ${uh.status}`);
  }

  // FL-79: who plays together, org scoped like the rest.
  const psPath = `~/events/${A.ev.id}/partners`;
  const psCross = await call('PUT', psPath, { as: ORG_B_USER, body: { sides: null } });
  ok([401, 403, 404].includes(psCross.status), `FL-79 org B changes org A sides -> ${psCross.status}`);
  const psBad = await call('PUT', psPath, { as: ORG_A_USER, body: { sides: [['x', 'y'], ['z', 'w']] } });
  ok(psBad.status === 400, `FL-79 sides of golfers who aren't in the event -> ${psBad.status}`);

  const ndPath = `~/events/${A.ev.id}/name-display`;
  const lbUrl = () => `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&nd=${Date.now()}${Math.random()}`;
  const ndFull = await call('GET', lbUrl());
  ok((ndFull.data?.teams || []).some((t) => t.team_name === 'zz-sec team a'), `FL-30 default full names ${JSON.stringify(ndFull.data?.teams?.map((t) => t.team_name))}`);
  const ndBad = await call('PUT', ndPath, { body: { name_display: 'tiny' } });
  ok(ndBad.status === 400, `FL-30 bad name_display -> ${ndBad.status}`);
  const ndCross = await call('PUT', ndPath, { as: ORG_B_USER, body: { name_display: 'full' } });
  ok([401, 403, 404].includes(ndCross.status), `FL-30 org B sets org A name display -> ${ndCross.status}`);
  const ndSet = await call('PUT', ndPath, { as: ORG_A_USER, body: { name_display: 'short' } });
  ok(ndSet.status === 200 && ndSet.data?.name_display === 'short', `FL-30 set short -> ${ndSet.status} ${JSON.stringify(ndSet.data)}`);
  const ndShort = await call('GET', lbUrl());
  const ndTxt = JSON.stringify(ndShort.data);
  ok((ndShort.data?.teams || []).some((t) => t.team_name === 'zz-sec A.') && !ndTxt.includes('zz-sec team a'), `FL-30 short names on leaderboard ${JSON.stringify(ndShort.data?.teams?.map((t) => t.team_name))}`);
  const ndEv = await call('GET', `~/events/${A.ev.id}`);
  ok(JSON.stringify(ndEv.data).includes('zz-sec team a'), 'FL-30 admin event lost the full name');
  await must('PUT', ndPath, { body: { name_display: 'full' } });
  const ndBack = await call('GET', lbUrl());
  ok((ndBack.data?.teams || []).some((t) => t.team_name === 'zz-sec team a'), 'FL-30 back to full names');
  for (const pg of [`/o/${A.org.slug}/season`, `/o/${A.org.slug}/e/zz-sec-ev-a/results`, '/o/g-zzsec/e/x', '/o/g-zzsec/season']) {
    const r = await fetch(BASE + pg);
    ok(/noindex/.test(r.headers.get('x-robots-tag') || ''), `FL-30 ${pg} X-Robots-Tag ${r.headers.get('x-robots-tag')}`);
  }
  for (const pg of [`/o/${A.org.slug}/e/zz-sec-ev-a`, `/o/${A.org.slug}/e/zz-sec-ev-a/leaderboard`, '/']) {
    const r = await fetch(BASE + pg);
    ok(!/noindex/.test(r.headers.get('x-robots-tag') || ''), `FL-30 ${pg} should stay indexable, got ${r.headers.get('x-robots-tag')}`);
  }

  // FL-7: organizer announcements. Org B can't post on org A's event; the
  // note reaches the public leaderboard (hidden or not) and the scorecard as
  // plain JSON text; clearing it removes it.
  const annPath = `~/events/${A.ev.id}/announcement`;
  const annCross = await call('PUT', annPath, { as: ORG_B_USER, body: { text: 'pwned' } });
  ok([401, 403, 404].includes(annCross.status), `org B announcement on org A -> ${annCross.status}`);
  const annBad = await call('PUT', annPath, { body: { text: 42 } });
  ok(annBad.status === 400, `non-string announcement -> ${annBad.status}`);
  const annSet = await call('PUT', annPath, { body: { text: '  <script>x</script>  ' } });
  ok(annSet.status === 200 && annSet.data?.announcement?.text === '<script>x</script>', `set announcement -> ${annSet.status} ${JSON.stringify(annSet.data)}`);
  const annLong = await call('PUT', annPath, { body: { text: 'b'.repeat(400) } });
  ok(annLong.status === 200 && annLong.data?.announcement?.text?.length === 200, 'announcement not capped at 200');
  await must('PUT', annPath, { body: { text: 'Lunch at the turn' } });
  const annLb = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&ann=${Date.now()}`);
  ok(annLb.data?.event?.announcement?.text === 'Lunch at the turn', `leaderboard announcement -> ${JSON.stringify(annLb.data?.event?.announcement)}`);
  ok(Object.keys(annLb.data?.event?.announcement || {}).sort().join() === 'text,updated_at', 'announcement carries more than text and time');
  if (A.team.access_token) {
    const annCtx = await call('GET', `/api/score/${A.team.access_token}/context`);
    ok(annCtx.data?.event?.announcement?.text === 'Lunch at the turn', 'scorecard context misses the announcement');
  }
  await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: false } });
  const annHidden = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&annh=${Date.now()}`);
  ok(annHidden.data?.hidden === true && annHidden.data?.event?.announcement?.text === 'Lunch at the turn', 'hidden board drops the announcement');
  await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });
  const annClear = await call('PUT', annPath, { body: { text: '' } });
  ok(annClear.status === 200 && annClear.data?.announcement === null, `clear announcement -> ${annClear.status}`);
  const annGone = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&annc=${Date.now()}`);
  ok(annGone.data?.event?.announcement === null, 'cleared announcement still shows');

  // FL-29: points tally switch. Org B can't flip org A's; body must be a
  // boolean; the switch never reaches the public leaderboard.
  const betsPath = `~/events/${A.ev.id}/bets`;
  const setCross = await call('POST', betsPath, { as: ORG_B_USER, body: { action: 'set_settle', enabled: true } });
  ok([401, 403, 404].includes(setCross.status), `org B settle switch on org A -> ${setCross.status}`);
  const setBad = await call('POST', betsPath, { body: { action: 'set_settle', enabled: 'yes' } });
  ok(setBad.status === 400, `non-boolean settle switch -> ${setBad.status}`);
  const setOn = await call('POST', betsPath, { body: { action: 'set_settle', enabled: true } });
  ok(setOn.status === 200 && setOn.data?.settle_allowed === true && setOn.data?.bet_config?.settle_enabled === true, `settle on -> ${setOn.status} ${JSON.stringify(setOn.data)}`);
  const betsGet = await call('GET', betsPath);
  ok(betsGet.data?.settle_allowed === true, `bets GET settle_allowed ${JSON.stringify(betsGet.data?.settle_allowed)}`);
  const setLb = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&settle=${Date.now()}`);
  ok(!JSON.stringify(setLb.data || {}).includes('settle_enabled') && !JSON.stringify(setLb.data || {}).includes('settle_allowed'), 'public leaderboard carries the tally switch');
  const setOff = await call('POST', betsPath, { body: { action: 'set_settle', enabled: false } });
  ok(setOff.status === 200 && setOff.data?.settle_allowed === false, `settle off -> ${setOff.status}`);

  // 5. Scoring link: right token works, wrong/garbage token refused, SQL
  // metacharacters handled.
  const token = A.team.access_token;
  if (token) {
    const good = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 1, strokes: 4 } });
    ok(good.status === 200, `team scorecard save -> ${good.status} ${JSON.stringify(good.data)}`);
    const bad = await call('GET', `/api/score/${token.slice(0, -1)}${token.endsWith('X') ? 'Y' : 'X'}/context`);
    ok(bad.status === 404, `wrong token -> ${bad.status}`);
    const inj = await call('GET', `/api/score/${encodeURIComponent("' OR '1'='1")}/context`);
    ok(inj.status === 404, `injection token -> ${inj.status}`);
    const huge = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 99, strokes: 4 } });
    ok(huge.status === 400, `out of range hole -> ${huge.status}`);
    const neg = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 1, strokes: -3 } });
    ok(neg.status === 400, `negative strokes -> ${neg.status}`);

    // FL-9: a birdie on hole 7 (par 4) shows in the leaderboard highlights
    // with that hole's sponsor on a plan with sponsors (Full).
    const bird = await call('POST', `/api/score/${token}/hole`, { body: { hole_number: 7, strokes: 3 } });
    ok(bird.status === 200, `birdie save -> ${bird.status}`);
    const lbH = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&hl=${Date.now()}`);
    const hl0 = (lbH.data?.highlights || [])[0];
    ok(hl0?.kind === 'birdie' && hl0?.hole === 7 && hl0?.team_name === (A.team.team_name || "zz-sec team a"), `highlight birdie -> ${JSON.stringify(lbH.data?.highlights).slice(0, 200)}`);
    ok(hl0?.sponsor?.name === 'Acme', `highlight hole sponsor on Full -> ${JSON.stringify(hl0?.sponsor)}`);
    ok(!(lbH.data?.highlights || []).some((x) => x.hole === 1), 'par shown as a highlight');
    ok(!/team_id|access_token|"id"/.test(JSON.stringify(lbH.data?.highlights || [])), 'highlights carry ids or tokens');
    await setPlan('foursome');
    const lbNoSp = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&hl2=${Date.now()}`);
    const hlNoSp = (lbNoSp.data?.highlights || [])[0];
    ok(hlNoSp?.hole === 7 && hlNoSp.sponsor === null, `highlight sponsor on a plan without sponsors -> ${JSON.stringify(hlNoSp)}`);
    await setPlan('full');
    await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: false } });
    const lbHid = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard?nocache=1&hl3=${Date.now()}`);
    ok(lbHid.data?.hidden === true && !lbHid.data?.highlights, 'hidden board sends highlights');
    ok(!('hole_stats' in (lbHid.data || {})), 'hidden board sends hole stats');
    await must('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });
  } else {
    ok(false, 'team create did not return access_token');
  }

  // 6. Booking form validation.
  const noEmail = await call('POST', '/api/public/lead', { body: { name: 'zz', package: 'Outing' } });
  ok(noEmail.status === 400, `lead without email -> ${noEmail.status}`);
  const bot = await call('POST', '/api/public/lead', { body: { name: 'zz', email: 'a@b.co', website: 'spam' } });
  ok(bot.status === 200 && !bot.data.id, 'honeypot lead was stored');
  const oldFree = await call('POST', '/api/public/lead', { body: { email: 'zz-free@example.com', package: 'Group: Free' } });
  ok(oldFree.status === 409 && /Refresh the page/.test(oldFree.data?.error || ''), `old Free email sign-up -> ${oldFree.status} (should ask to refresh, not save)`);
  const notJson = await fetch(BASE + '/api/public/lead', { method: 'POST', body: 'nope' });
  ok(notJson.status === 400, `non-JSON lead -> ${notJson.status}`);
  // FL-31: a real booking is still saved (shown in admin) with no alert for
  // requests, and the 24-month list is count + rows, never a delete.
  const leadIp = { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` };
  const leadMail = `zz-sec-lead-${RUN}@example.com`;
  const realLead = await call('POST', '/api/public/lead', { headers: leadIp, body: { name: 'zz lead', email: leadMail, package: 'Outing', notes: 'line1\nline2' } });
  ok(realLead.status === 201 && realLead.data?.id, `booking request -> ${realLead.status}`);
  const allLeads = await must('GET', '~/leads', {});
  ok((Array.isArray(allLeads) ? allLeads : []).some((l) => l.email === leadMail), 'booking request not listed in admin');
  const staleLeads = await must('GET', '~/leads?stale=1', {});
  ok(typeof staleLeads.count === 'number' && Array.isArray(staleLeads.leads) && !staleLeads.leads.some((l) => l.email === leadMail || 'email' in l),
    `stale leads list -> ${JSON.stringify(staleLeads).slice(0, 160)}`);
  // FL-34: a booking from an outing's "Live scoring by" link records that
  // outing; an unknown or junk ref is dropped and never blocks the booking.
  {
    const refIp = { 'CF-Connecting-IP': `198.51.101.${Math.floor(Math.random() * 200)}` };
    const refMail = `zz-sec-ref-${RUN}@example.com`;
    const junkMail = `zz-sec-refjunk-${RUN}@example.com`;
    const goneMail = `zz-sec-refgone-${RUN}@example.com`;
    const rg = await call('POST', '/api/public/lead', { headers: refIp, body: { name: 'zz ref grp', email: `zz-sec-refgrp-${RUN}@example.com`, package: 'Group: Crew', organization: 'zz-sec grp', ref: A.org.slug, via: 'grp' } });
    ok(rg.status === 201, `FL-66 booking with grp ref -> ${rg.status} ${JSON.stringify(rg.data).slice(0, 120)}`);
    const r1 = await call('POST', '/api/public/lead', { headers: refIp, body: { name: 'zz ref', email: refMail, package: 'Outing', ref: A.org.slug, via: 'lb' } });
    ok(r1.status === 201, `booking with ref -> ${r1.status}`);
    const r2 = await call('POST', '/api/public/lead', { headers: refIp, body: { name: 'zz ref junk', email: junkMail, package: 'Outing', ref: '<b>x</b>', via: 'evil' } });
    ok(r2.status === 201, `booking with junk ref -> ${r2.status}`);
    const r3 = await call('POST', '/api/public/lead', { headers: refIp, body: { name: 'zz ref gone', email: goneMail, package: 'Outing', ref: `zz-nobody-${RUN}`, via: 'embed' } });
    ok(r3.status === 201, `booking with unknown org ref -> ${r3.status}`);
    const listed = await must('GET', '~/leads', {});
    const arr = Array.isArray(listed) ? listed : [];
    const L1 = arr.find((l) => l.email === refMail);
    const LG = arr.find((l) => l.email === `zz-sec-refgrp-${RUN}@example.com`);
    ok(LG && LG.ref_via === 'grp', `FL-66 grp ref saved -> ${JSON.stringify(LG && LG.ref_via)}`);
    ok(L1 && L1.ref_org === A.org.slug && L1.ref_via === 'lb' && L1.ref_org_name === A.org.name, `lead ref saved -> ${JSON.stringify(L1 && { ref_org: L1.ref_org, ref_via: L1.ref_via, ref_org_name: L1.ref_org_name })}`);
    for (const m of [junkMail, goneMail]) {
      const L = arr.find((l) => l.email === m);
      ok(L && L.ref_org == null && L.ref_via == null, `junk/unknown ref stored -> ${JSON.stringify(L && { ref_org: L.ref_org, ref_via: L.ref_via })}`);
    }
  }
  // FL-102, FL-106: the same press three times at once (the phone's own key):
  // one booking, one group, the same answer each time. FL-115: that group set to
  // Free is asked about first and keeps its round through a clean-up.
  {
    const net = { 'CF-Connecting-IP': `198.19.9.${Math.floor(Math.random() * 200)}` };
    const key = (c) => (c + RUN.replace(/[^A-Za-z0-9]/g, '')).padEnd(40, c).slice(0, 40);
    const one = (rs, k) => new Set(rs.map((r) => r.data?.[k])).size === 1 && !!rs[0].data?.[k];
    const mail = `zz-sec-once-${RUN}@example.com`;
    const asked = await Promise.all([1, 2, 3].map(() => call('POST', '/api/public/lead', { headers: net, body: { name: 'zz once', email: mail, organization: `zz-sec once ${RUN}`, package: 'Group: Crew', once: key('B') } })));
    ok(asked.map((r) => r.status).sort().join() === '200,200,201' && one(asked, 'id') && one(asked, 'start_token'), `FL-106 one booking from three presses ${asked.map((r) => r.status)}`);
    ok((await must('GET', '~/leads', {})).filter((l) => l.email === mail).length === 1, 'FL-106 one row for three presses');
    const body = { players: ['zz-sec Ow', 'zz-sec Py'], holes: 9, held_token: asked[0].data?.start_token };
    const made = await Promise.all([1, 2, 3].map(() => call('POST', '/api/public/start-round', { headers: net, body: { ...body, once: key('S') } })));
    ok(made.map((r) => r.status).sort().join() === '200,200,201' && one(made, 'scorer_url') && one(made, 'group_code'), `FL-102 one group from three presses ${made.map((r) => r.status)}`);
    for (const once of [undefined, key('T'), 'short']) {
      const r = await call('POST', '/api/public/start-round', { headers: net, body: { ...body, once } });
      ok(r.status === 410 && !r.data?.scorer_url, `FL-102 a used link without that key gives nothing -> ${r.status}`);
    }
    const tok = made[0].data?.scorer_url?.split('/').pop();
    const ev = (await call('GET', `/api/score/match/${tok}/context`)).data?.event;
    const orgId = (await must('GET', '~/leads', {})).find((l) => l.email === mail)?.org_id;
    const toFree = (b = {}) => call('PATCH', `~/orgs/${orgId}/season`, { body: { group_plan: 'group_free', ...b } });
    const q = await toFree(); ok(q.status === 409 && q.data?.free_check?.rounds === 1, `FL-115 asks before a paid group goes Free -> ${q.status}`);
    ok((await toFree({ confirm_free: true })).status === 200, 'FL-115 saved on a yes');
    await call('POST', '~/free-retention', { body: {} });
    const sum = await must('GET', `~/orgs/${orgId}/summary`, {});
    ok(sum.plan?.id === 'group_free' && sum.free_kept?.rounds === 1, `FL-115 kept for 30 days ${JSON.stringify(sum.free_kept)}`);
    ok((await call('GET', `/api/score/match/${tok}/context`)).status === 200, 'FL-115 its card still opens');
    await must('POST', `~/events/${ev?.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${ev?.id}`);
  }
  // FL-70: Foursome/Crew bookings can start playing now, held 14 days for
  // approval; League can't; one per email; closing the request locks the
  // group (read-only, nothing deleted); approving ends the hold.
  {
    const ipA = { 'CF-Connecting-IP': `198.19.0.${Math.floor(Math.random() * 200)}` };
    const ipB = { 'CF-Connecting-IP': `198.19.1.${Math.floor(Math.random() * 200)}` };
    const ipC = { 'CF-Connecting-IP': `198.19.2.${Math.floor(Math.random() * 200)}` };
    const ipD = { 'CF-Connecting-IP': `198.19.3.${Math.floor(Math.random() * 200)}` };
    const m1 = `zz-sec-held1-${RUN}@example.com`;
    const m2 = `zz-sec-held2-${RUN}@example.com`;
    const heldEvents = [];
    const L1 = await call('POST', '/api/public/lead', { headers: ipA, body: { name: 'zz held one', email: m1, organization: `zz-sec held one ${RUN}`, package: 'Group: Foursome' } });
    ok(L1.status === 201 && /^[A-Za-z0-9]{32}$/.test(L1.data?.start_token || '') && L1.data?.hold_days === 14, `FL-70 Foursome booking offers a start ${L1.status} ${JSON.stringify(L1.data).slice(0, 120)}`);
    const again = await call('POST', '/api/public/lead', { headers: ipB, body: { name: 'zz held one', email: m1, organization: 'x', package: 'Group: Crew' } });
    ok(again.status === 201 && !again.data?.start_token, `FL-70 second start for the same email refused ${JSON.stringify(again.data)}`);
    const lg = await call('POST', '/api/public/lead', { headers: ipC, body: { name: 'zz held league', email: `zz-sec-heldlg-${RUN}@example.com`, organization: 'x', package: 'Group: League' } });
    ok(lg.status === 201 && !lg.data?.start_token, 'FL-70 League stays request-only');
    const listed0 = await must('GET', '~/leads', {});
    ok(!JSON.stringify(listed0).includes('start_token_hash'), 'FL-70 admin list carries the start link hash');
    if (L1.data?.start_token) {
      const s1 = await call('POST', '/api/public/start-round', { headers: ipA, body: { player1: 'zz-sec Hu', player2: 'zz-sec Iv', player3: 'zz-sec Jo', holes: 9, course: `zz-sec heldcourse ${RUN}`, held_token: L1.data.start_token } });
      ok(s1.status === 201 && s1.data?.plan === 'foursome' && s1.data?.held_until, `FL-70 held start -> ${s1.status} ${JSON.stringify(s1.data).slice(0, 160)}`);
      const reuse = await call('POST', '/api/public/start-round', { headers: ipA, body: { player1: 'zz-sec Hu', player2: 'zz-sec Iv', held_token: L1.data.start_token } });
      ok(reuse.status === 410, `FL-70 start link works once -> ${reuse.status}`);
      if (s1.status === 201) {
        const tok = s1.data.scorer_url.split('/').pop();
        const c1 = await call('GET', `/api/score/match/${tok}/context`);
        heldEvents.push(c1.data?.event?.id);
        ok(c1.data?.plan?.id === 'foursome' && c1.data?.plan_hold?.locked === false && !c1.data?.self_serve && !c1.data?.free_expires_at, `FL-70 held context ${JSON.stringify({ plan: c1.data?.plan, hold: c1.data?.plan_hold })}`);
        const sc = await call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 1, scores: c1.data.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } });
        ok(sc.status === 200, `FL-70 held group scores -> ${sc.status}`);
        const orgs = await must('GET', '~/orgs', {});
        const o1 = (Array.isArray(orgs) ? orgs : orgs.orgs || []).find((o) => o.slug === s1.data.season_url.split('/')[2]);
        ok(o1 && o1.group_plan === 'foursome', `FL-70 held org is on Foursome, never Free ${o1 && o1.group_plan}`);
        // Closing the request locks the group: no scores or rounds; pages open.
        const lead1 = (await must('GET', '~/leads', {})).find((l) => l.email === m1 && l.org_id);
        ok(lead1 && lead1.held_plan === 'foursome', `FL-70 admin sees the held group ${JSON.stringify(lead1 && { held_plan: lead1.held_plan })}`);
        await must('PATCH', '~/leads', { body: { id: lead1?.id, status: 'closed' } });
        const sc2 = await call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 2, scores: c1.data.teams.map((t) => ({ team_id: t.id, strokes: 4 })) } });
        ok(sc2.status === 423 && sc2.data?.locked === true, `FL-70 locked group can't score -> ${sc2.status}`);
        const fin = await call('POST', `/api/score/match/${tok}/round`, { body: { action: 'finish' } });
        ok(fin.status === 423, `FL-70 locked group can't finish/start rounds -> ${fin.status}`);
        const c2 = await call('GET', `/api/score/match/${tok}/context`);
        ok(c2.status === 200 && c2.data?.plan_hold?.locked === true, 'FL-70 locked context still opens');
        const lbL = await call('GET', `/api/public${s1.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard?nocache=1`);
        ok(lbL.status === 200 && (lbL.data?.teams || []).length === 3, `FL-70 locked board still public ${lbL.status}`);
        // The Free sweep never touches it.
        await call('POST', '~/free-retention', { body: {} });
        const c3 = await call('GET', `/api/score/match/${tok}/context`);
        ok(c3.status === 200, `FL-70 sweep left the held group alone -> ${c3.status}`);
      }
    }
    // Approve a second held group: hold ends, organizer added, scoring works.
    const L2 = await call('POST', '/api/public/lead', { headers: ipD, body: { name: 'zz held two', email: m2, organization: `zz-sec held two ${RUN}`, package: 'Group: Crew' } });
    ok(L2.status === 201 && L2.data?.start_token, `FL-70 Crew booking offers a start ${JSON.stringify(L2.data).slice(0, 100)}`);
    if (L2.data?.start_token) {
      // Review (Dec 21): the same link sent twice at once starts one group only.
      const both = await Promise.all([1, 2].map(() => call('POST', '/api/public/start-round', { headers: ipD, body: { player1: 'zz-sec Ka', player2: 'zz-sec Le', holes: 9, held_token: L2.data.start_token } })));
      const s2 = both.find((r) => r.status === 201) || both[0];
      ok(both.filter((r) => r.status === 201).length === 1 && both.some((r) => r.status === 410), `FL-70 start link sent twice at once makes one group ${both.map((r) => r.status)}`);
      ok(s2.status === 201 && s2.data?.plan === 'crew', `FL-70 crew held start ${s2.status}`);
      const lead2 = (await must('GET', '~/leads', {})).find((l) => l.email === m2);
      const ap = await call('POST', `~/leads/${lead2?.id}/approve`, { body: { plan: 'crew', email: m2, send_email: false } });
      ok(ap.status === 201 && ap.data?.held_approved === true && ap.data?.org?.plan === 'crew', `FL-70 approve held -> ${ap.status} ${JSON.stringify(ap.data).slice(0, 160)}`);
      if (s2.status === 201) {
        const tok2 = s2.data.scorer_url.split('/').pop();
        const c4 = await call('GET', `/api/score/match/${tok2}/context`);
        heldEvents.push(c4.data?.event?.id);
        ok(c4.data?.plan_hold === null && c4.data?.plan?.id === 'crew', `FL-70 approved group has no hold ${JSON.stringify(c4.data?.plan_hold)}`);
        const sc4 = await call('POST', `/api/score/match/${tok2}/hole`, { body: { hole_number: 1, scores: c4.data.teams.map((t) => ({ team_id: t.id, strokes: 5 })) } });
        ok(sc4.status === 200, `FL-70 approved group scores -> ${sc4.status}`);
      }
      const ap2 = await call('POST', `~/leads/${lead2?.id}/approve`, { body: { plan: 'crew', email: m2, send_email: false } });
      ok(ap2.status === 409, `FL-70 second approve refused -> ${ap2.status}`);
    }
    // FL-69: Trip pass as an organizer: team formats, 24-player cap, no
    // sponsors, days within one week.
    {
      const T = await seedOrg('t');
      const TU = `zz-sec-t-${RUN}@example.com`;
      await must('POST', '~/members', { body: { org_id: T.org.id, email: TU } });
      await must('PATCH', `~/orgs/${T.org.id}/season`, { body: { group_plan: 'trip' } });
      const asT = { as: TU };
      const scr = await call('POST', `~/orgs/${T.org.id}/events`, { ...asT, body: { name: 'zz-sec trip scramble', slug: `zz-sec-trip-scr-${RUN}`, holes: 18, course_id: T.courseId, enabled_games: ['stroke_play'], format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' } });
      ok(scr.status === 201 || scr.status === 200, `FL-69 trip allows a 4-man shotgun scramble -> ${scr.status} ${JSON.stringify(scr.data).slice(0, 160)}`);
      const four = await call('POST', `~/events/${T.ev.id}/teams`, { ...asT, body: { team_name: 'zz-sec trip four', players: ['T1', 'T2', 'T3', 'T4'] } });
      ok(four.status === 201, `FL-69 trip team of 4 -> ${four.status} ${JSON.stringify(four.data).slice(0, 120)}`);
      const many = Array.from({ length: 19 }, (_, i) => `TT${i}`);
      const over = await call('POST', `~/events/${T.ev.id}/teams/import`, { ...asT, body: { teams: Array.from({ length: 5 }, (_, i) => ({ team_name: `zz-sec trip x${i}`, players: many.slice(i * 4, i * 4 + 4) })) } });
      ok(over.status === 403 && over.data?.plan_limit, `FL-69 trip 25th player refused -> ${over.status} ${JSON.stringify(over.data).slice(0, 120)}`);
      const sp = await call('POST', `~/events/${T.ev.id}/sponsors`, { ...asT, body: { logo_url: 'https://example.com/t.png' } });
      ok(sp.status === 403 && sp.data?.book_plan === 'outing', `FL-69 trip sponsor refused -> ${sp.status}`);
      const d1 = await call('PATCH', `~/events/${T.ev.id}`, { ...asT, body: { date: '2027-06-10' } });
      ok(d1.status === 200, `FL-69 trip first day -> ${d1.status}`);
      const r2 = await call('POST', `~/events/${T.ev.id}/rounds`, { ...asT, body: { date: '2027-06-12' } });
      ok(r2.status === 201 || r2.status === 200, `FL-69 trip day 2 inside the week -> ${r2.status} ${JSON.stringify(r2.data).slice(0, 120)}`);
      const r3 = await call('POST', `~/events/${T.ev.id}/rounds`, { ...asT, body: { date: '2027-06-20' } });
      ok(r3.status === 403 && /within one week/.test(r3.data?.error || ''), `FL-69 trip day outside the week refused -> ${r3.status}`);
      const mv = await call('PATCH', `~/events/${T.ev.id}`, { ...asT, body: { date: '2027-05-01' } });
      ok(mv.status === 403, `FL-69 moving day 1 out of the week refused -> ${mv.status}`);
      // FL-86: a Day 1 that passed with no score hasn't been played, so the
      // organizer can add the trip's real days.
      await must('DELETE', `~/events/${r2.data.id}`, {});
      await must('PATCH', `~/events/${T.ev.id}`, { body: { date: '2026-01-05' } });
      const real = await call('POST', `~/events/${T.ev.id}/rounds`, { ...asT, body: { date: '2027-06-12' } });
      ok(real.status === 201, `FL-86 a day added to a trip set up early -> ${real.status} ${JSON.stringify(real.data)}`);
      const far = await call('POST', `~/events/${T.ev.id}/rounds`, { ...asT, body: { date: '2027-06-20' } });
      ok(far.status === 403, `FL-86 the added days still share one week -> ${far.status}`);
    }
    // FL-76: the held start takes the booked plan's player cap (Crew 16,
    // Trip pass 24 with scramble teams); a refused form doesn't use the link.
    {
      const ipOf = (n) => ({ 'CF-Connecting-IP': `198.19.${10 + n}.${Math.floor(Math.random() * 200) + 1}` });
      const names = (n, p) => Array.from({ length: n }, (_, i) => `zz-sec ${p}${i + 1}`);
      const CL = await call('POST', '/api/public/lead', { headers: ipOf(0), body: { name: 'zz crew76', email: `zz-sec-crew76-${RUN}@example.com`, organization: `zz-sec crew76 ${RUN}`, package: 'Group: Crew' } });
      ok(CL.status === 201 && CL.data?.start_token && CL.data?.plan === 'crew', `FL-76 Crew booking answers its plan ${JSON.stringify(CL.data).slice(0, 120)}`);
      if (CL.data?.start_token) {
        const c17 = await call('POST', '/api/public/start-round', { headers: ipOf(0), body: { players: names(17, 'C'), holes: 9, held_token: CL.data.start_token } });
        ok(c17.status === 400 && c17.data?.error === 'Your Crew covers up to 16 players', `FL-76 Crew 17 names refused -> ${c17.status} ${JSON.stringify(c17.data)}`);
        const c12 = await call('POST', '/api/public/start-round', { headers: ipOf(0), body: { players: names(12, 'C'), holes: 9, game: 'match_play', held_token: CL.data.start_token } });
        ok(c12.status === 201 && c12.data?.plan === 'crew' && c12.data?.players?.length === 12, `FL-76 Crew 12 names start (link kept after the refusal) -> ${c12.status} ${JSON.stringify(c12.data).slice(0, 160)}`);
        if (c12.status === 201) {
          const ctx = await call('GET', `/api/score/match/${c12.data.scorer_url.split('/').pop()}/context`);
          heldEvents.push(ctx.data?.event?.id);
          ok((ctx.data?.teams || []).length === 12 && ctx.data?.plan?.id === 'crew', `FL-76 Crew round has 12 entries ${(ctx.data?.teams || []).length}`);
          const g = ctx.data?.event?.enabled_games_json || ctx.data?.event?.enabled_games;
          ok(JSON.stringify(g || '').includes('stroke_play') && !JSON.stringify(g || '').includes('match_play'), `FL-76 more than 4 play stroke play ${JSON.stringify(g)}`);
        }
      }
      const TL = await call('POST', '/api/public/lead', { headers: ipOf(1), body: { name: 'zz trip76', email: `zz-sec-trip76-${RUN}@example.com`, organization: `zz-sec trip76 ${RUN}`, package: 'Trip pass' } });
      ok(TL.status === 201 && TL.data?.start_token && TL.data?.plan === 'trip', `FL-76 Trip booking answers its plan ${JSON.stringify(TL.data).slice(0, 120)}`);
      if (TL.data?.start_token) {
        const t5 = await call('POST', '/api/public/start-round', { headers: ipOf(1), body: { players: names(10, 'T'), team_size: 5, held_token: TL.data.start_token } });
        ok(t5.status === 400, `FL-76 Trip team of 5 refused -> ${t5.status}`);
        const t8 = await call('POST', '/api/public/start-round', { headers: ipOf(1), body: { players: names(8, 'T'), team_size: 2, holes: 9, held_token: TL.data.start_token } });
        ok(t8.status === 201 && t8.data?.plan === 'trip' && t8.data?.teams?.length === 4, `FL-76 Trip 8 players in teams of 2 -> ${t8.status} ${JSON.stringify(t8.data).slice(0, 160)}`);
        if (t8.status === 201) {
          const ctx = await call('GET', `/api/score/match/${t8.data.scorer_url.split('/').pop()}/context`);
          heldEvents.push(ctx.data?.event?.id);
          const teams = ctx.data?.teams || [];
          const sizes = teams.map((tm) => (Array.isArray(tm.players) ? tm.players : JSON.parse(tm.players_json || '[]')).length);
          ok(teams.length === 4 && sizes.every((n) => n === 2), `FL-76 Trip round has 4 teams of 2 ${JSON.stringify(sizes)}`);
        }
      }
      const free5 = await call('POST', '/api/public/start-round', { headers: ipOf(2), body: { players: names(5, 'F') } });
      ok(free5.status === 400 && free5.data?.error === 'Free covers up to 4 players', `FL-76 Free with 5 names still refused -> ${free5.status} ${JSON.stringify(free5.data)}`);
      const free24 = await call('POST', '/api/public/start-round', { headers: ipOf(2), body: { players: names(24, 'F'), team_size: 2 } });
      ok(free24.status === 400 && free24.data?.error === 'Free covers up to 4 players', `FL-76 Free can't claim a bigger cap -> ${free24.status}`);
      const FL = await call('POST', '/api/public/lead', { headers: ipOf(3), body: { name: 'zz four76', email: `zz-sec-four76-${RUN}@example.com`, organization: 'x', package: 'Group: Foursome' } });
      if (FL.data?.start_token) {
        const f5 = await call('POST', '/api/public/start-round', { headers: ipOf(3), body: { players: names(5, 'G'), held_token: FL.data.start_token } });
        ok(f5.status === 400 && f5.data?.error === 'Your Foursome covers up to 4 players', `FL-76 Foursome link with 5 names refused -> ${f5.status} ${JSON.stringify(f5.data)}`);
      } else ok(false, `FL-76 Foursome booking offers a start ${JSON.stringify(FL.data)}`);
    }
    // FL-86: a trip starts its own next days from the main scorer link: same
    // players and teams, 4 days, one week, never an upgrade offer.
    {
      const ip = { 'CF-Connecting-IP': `198.19.40.${Math.floor(Math.random() * 200) + 1}` };
      const mail = `zz-sec-trip86-${RUN}@example.com`;
      const TL = await call('POST', '/api/public/lead', { headers: ip, body: { name: 'zz trip86', email: mail, organization: `zz-sec trip86 ${RUN}`, package: 'Trip pass' } });
      const s = await call('POST', '/api/public/start-round', { headers: ip, body: { players: Array.from({ length: 8 }, (_, i) => `zz-sec D${i + 1}`), team_size: 4, holes: 9, skins: true, held_token: TL.data?.start_token } });
      ok(s.status === 201, `FL-86 trip starts -> ${s.status}`);
      if (s.status === 201) {
        const tokOf = (d) => String(d?.scorer_url || '').split('/').pop();
        const round = (tok, body) => call('POST', `/api/score/match/${tok}/round`, { headers: ip, body });
        const ctxOf = async (tok) => (await call('GET', `/api/score/match/${tok}/context`)).data;
        const score = async (tok, n) => { const c = await ctxOf(tok); return call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 1, scores: c.teams.map((t, i) => ({ team_id: t.id, strokes: n + i })) } }); };
        const noUpsell = (r) => !r.data?.upgrade && !/foursome|upgrade/i.test(r.data?.error || '');
        const shift = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
        const t1 = tokOf(s.data);
        const c1 = await ctxOf(t1);
        const D1 = c1.event.date;
        const made = [c1.event.id];
        ok(c1.trip?.day === 1 && c1.trip?.days === 4 && c1.trip?.next?.day === 2, `FL-86 context has the trip ${JSON.stringify(c1.trip)}`);
        const early = await round(t1, { action: 'next_day' });
        ok(early.status === 409 && /Finish Day 1 first/.test(early.data?.error || ''), `FL-86 Day 2 before Day 1 is finished -> ${early.status} ${JSON.stringify(early.data)}`);
        await score(t1, 4);
        await round(t1, { action: 'finish' });
        const re = await round(t1, { action: 'rematch' });
        ok(re.status === 403 && noUpsell(re), `FL-86 rematch on a trip: plain words, no upgrade -> ${re.status} ${JSON.stringify(re.data)}`);
        for (const [what, body, status] of [
          ['8th day', { date: shift(D1, 7) }, 403], ['before Day 1', { date: shift(D1, -1) }, 400], ['not a date', { date: '2027-02-31' }, 400], ['junk date', { date: "x' OR 1=1" }, 400],
          ['course without a name', { course: { name: ' ', pars: Array(9).fill(4) } }, 400], ['7 pars', { course: { name: 'x', pars: Array(7).fill(4) } }, 400], ['par 9', { course: { name: 'x', pars: Array(9).fill(9) } }, 400], ['course as text', { course: 'x' }, 400],
        ]) {
          const r = await round(t1, { action: 'next_day', ...body });
          ok(r.status === status && noUpsell(r), `FL-86 next day, ${what} -> ${r.status} ${JSON.stringify(r.data)}`);
        }
        // Five phones at once still make one Day 2.
        const all = await Promise.all(Array.from({ length: 5 }, () => round(t1, { action: 'next_day' })));
        ok(all.every((r) => [200, 201].includes(r.status)) && new Set(all.map((r) => tokOf(r.data))).size === 1 && all.filter((r) => r.status === 201).length === 1, `FL-86 five taps, one Day 2 ${JSON.stringify(all.map((r) => [r.status, r.data?.day]))}`);
        const t2 = tokOf(all[0].data);
        const c2 = await ctxOf(t2);
        made.push(c2.event.id);
        const names = (c) => JSON.stringify(c.teams.map((t) => [t.team_name, t.players, t.handicap_strokes]));
        ok(names(c2) === names(c1) && c2.event.status === 'live' && c2.event.date === shift(D1, 1) && JSON.stringify(c2.event.enabled_games) === JSON.stringify(c1.event.enabled_games) && c2.teams.every((t) => !Object.keys(t.scores).length), `FL-86 Day 2 copies the players and games, not the scores ${JSON.stringify(c2.event)}`);
        ok(!JSON.stringify(c2).includes('access_token') && !JSON.stringify(c2).includes(t1), 'FL-86 Day 2 leaks another link');
        const back = await ctxOf(t1);
        ok(back.trip?.next?.scorer_url === `/match/${t2}` && back.teams[0].scores[1] === 4, `FL-86 Day 1 points at Day 2 and keeps its scores ${JSON.stringify(back.trip)}`);
        await score(t2, 5);
        await round(t2, { action: 'finish' });
        // Tapped again on Day 1's old page: opens Day 2, never makes Day 3.
        const stale = await round(t1, { action: 'next_day' });
        ok(stale.status === 200 && tokOf(stale.data) === t2, `FL-86 a stale Day 1 page opens Day 2 -> ${stale.status} ${stale.data?.day}`);
        const d3 = await round(t2, { action: 'next_day', course: { name: `zz-sec dunes ${RUN}`, pars: Array(18).fill(5) } });
        const t3 = tokOf(d3.data);
        const c3 = await ctxOf(t3);
        made.push(c3.event.id);
        ok(d3.status === 201 && c3.holes.length === 18 && c3.holes.every((h) => h.par === 5) && c3.day_of !== undefined, `FL-86 Day 3 on another course -> ${d3.status} ${c3.holes.length}`);
        ok((await ctxOf(t2)).holes.length === 9, 'FL-86 Day 2 keeps its own card');
        // Its group code finds the day being played.
        const gl = await call('POST', '/api/public/group-login', { headers: ip, body: { code: s.data.group_code } });
        ok(gl.status === 200 && tokOf(gl.data) === t3, `FL-86 group code opens Day 3 -> ${gl.status}`);
        await score(t3, 4);
        await round(t3, { action: 'finish' });
        const d4 = await round(t3, { action: 'next_day', date: shift(D1, 6) });
        const t4 = tokOf(d4.data);
        made.push((await ctxOf(t4)).event.id);
        ok(d4.status === 201, `FL-86 Day 4 on the last day of the week -> ${d4.status}`);
        await score(t4, 4);
        await round(t4, { action: 'finish' });
        const d5 = await round(t4, { action: 'next_day' });
        ok(d5.status === 403 && /all 4 days/.test(d5.data?.error || '') && noUpsell(d5), `FL-86 fifth day refused in plain words -> ${d5.status} ${JSON.stringify(d5.data)}`);
        const board = await call('GET', `/api/public${d4.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard?nocache=1`);
        const rows = board.data?.combined?.rows || [];
        ok(board.data?.rounds?.length === 4 && rows.length === 2 && rows.every((r) => Object.keys(r.by_round).length === 4), `FL-86 one board for the whole trip ${JSON.stringify(rows)}`);
        const slugs = board.data?.rounds?.map((r) => r.slug) || [];
        ok(slugs.length === 4 && !JSON.stringify(board.data).includes(t4), 'FL-86 the public board carries no scorer link');
        // The pass is one event: the days don't use it up, and Approve works.
        const lead = (await must('GET', '~/leads', {})).find((l) => l.email === mail);
        await must('PATCH', '~/leads', { body: { id: lead?.id, status: 'closed' } });
        const locked = await round(t4, { action: 'next_day' });
        ok(locked.status === 423, `FL-86 a locked trip can't start a day -> ${locked.status}`);
        heldEvents.push(...made.reverse());
      }
      const F = await seedOrg('nd');
      // Adding a round by hand: roster links and play groups no longer get
      // in the way, and a group's own link can't start a day.
      await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: 'trip' } });
      const course = F.courseId;
      const ev = await must('POST', `~/orgs/${F.org.id}/events`, { body: { name: 'zz-sec trip86 admin', slug: `zz-sec-t86-${RUN}`, holes: 18, course_id: course, enabled_games: ['stroke_play'], scoring_mode: 'single', team_size: 2 } });
      for (const n of ['A', 'B', 'C', 'D']) await must('POST', `~/events/${ev.id}/teams`, { body: { team_name: `zz-sec ${n}`, players: [`zz-sec ${n}1`] } });
      const rl = await call('POST', `~/events/${ev.id}/roster-links`, { body: {} });
      const pg = await call('POST', `~/events/${ev.id}/play-groups`, { body: { mode: 'auto', size: 2 } });
      ok(rl.data?.made === 4 && pg.status === 201, `FL-86 roster links and play groups made ${rl.data?.made} ${pg.status}`);
      const add = await call('POST', `~/events/${ev.id}/rounds`, { body: {} });
      ok(add.status === 201 && add.data?.teams_copied === 4, `FL-86 a round is added with roster links on -> ${add.status} ${JSON.stringify(add.data)}`);
      const counts = async (tok) => (await call('GET', `/api/score/match/${tok}/context`)).data;
      const g1 = await counts(ev.scorer_token);
      ok(JSON.stringify(g1.groups?.map((g) => g.count)) === '[2,2]', `FL-86 Day 1 groups keep their own count ${JSON.stringify(g1.groups?.map((g) => g.count))}`);
      const g2 = await counts(tokOf86(g1.trip?.next?.scorer_url));
      ok(JSON.stringify(g2.groups?.map((g) => g.count)) === '[2,2]' && g2.groups[0].scorer_url !== g1.groups[0].scorer_url, `FL-86 Day 2 gets its own groups and links ${JSON.stringify(g2.groups)}`);
      function tokOf86(u) { return String(u || '').split('/').pop(); }
      const gLink = await call('POST', `/api/score/match/${tokOf86(g1.groups?.[0]?.scorer_url)}/round`, { headers: ip, body: { action: 'next_day' } });
      ok(gLink.status === 403, `FL-86 a group's own link can't start a day -> ${gLink.status}`);
      const gCtx = await counts(tokOf86(g1.groups?.[0]?.scorer_url));
      ok(gCtx && gCtx.trip === undefined, 'FL-86 a group link never sees the next day\'s main link');
      // Link expiry: the days show on a working main link only.
      const day2 = tokOf86(g1.trip?.next?.scorer_url);
      ok(/^[A-Za-z0-9]{32}$/.test(day2), 'FL-86 a working main link has the next day');
      await must('PATCH', `~/events/${ev.id}`, { body: { token_expires_at: '2020-01-01T00:00:00.000Z' } });
      for (const tok of [ev.scorer_token, tokOf86(g1.groups?.[0]?.scorer_url)]) {
        const gone = await call('GET', `/api/score/match/${tok}/context`);
        ok(gone.status === 200 && gone.data?.event?.token_expired === true && gone.data.trip === undefined && !JSON.stringify(gone.data).includes(day2), `FL-86 days on a working link only -> ${gone.status}`);
        const say = await Promise.all(['next_day', 'rematch', 'start', 'finish'].map((action) => call('POST', `/api/score/match/${tok}/round`, { headers: ip, body: { action } })));
        ok(say.every((r) => [403, 410].includes(r.status) && !JSON.stringify(r.data).includes(day2)), `FL-86 round controls on a working link only ${JSON.stringify(say.map((r) => r.status))}`);
        const code = await call('POST', `/api/score/match/${tok}/group-code`, { headers: ip, body: {} });
        ok([403, 410].includes(code.status), `FL-86 group code on a working link only -> ${code.status}`);
      }
      await must('PATCH', `~/events/${ev.id}`, { body: { token_expires_at: null } });
      ok((await counts(ev.scorer_token)).trip?.next?.day === 2, 'FL-86 the days are back once the link works again');
      // Other plans can't use it.
      for (const plan of ['group_free', 'foursome', 'crew', 'league']) {
        await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: plan, confirm_free: true } });
        const no = await call('POST', `/api/score/match/${ev.scorer_token}/round`, { headers: ip, body: { action: 'next_day' } });
        const c = await counts(ev.scorer_token);
        ok(no.status === 403 && c.trip === undefined, `FL-86 ${plan} has no next day -> ${no.status} ${JSON.stringify(no.data)}`);
      }
      heldEvents.push(add.data?.id, ev.id);
    }
    // FL-86: a trip set up before it's played. The week, and the 30 days
    // after it, count from the day a score goes in, not the day it was booked.
    {
      const F = await seedOrg('early');
      await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: 'trip' } });
      await must('PATCH', `~/events/${F.ev.id}`, { body: { date: '2026-01-05' } }); // the 30 days go by the newest day
      const ip = { 'CF-Connecting-IP': `198.19.41.${Math.floor(Math.random() * 200) + 1}` };
      const DAY = 86400000;
      const ymd = (ms) => new Date(ms - 6 * 3600000).toISOString().slice(0, 10); // Central, as the app counts
      const ago = (n) => ymd(Date.now() - n * DAY);
      const pretty = (d) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;
      let n = 0;
      // A live round on the trip, dated `days` ago, with no score yet.
      const setUp = async (days, name) => {
        n += 1;
        const e = await must('POST', `~/orgs/${F.org.id}/events`, { body: { name: name || `Round on ${pretty(ago(days))}`, slug: `zz-sec-early-${n}-${RUN}`, date: ago(days), holes: 18, course_id: F.courseId, enabled_games: ['stroke_play'], scoring_mode: 'single' } });
        await must('POST', `~/events/${e.id}/teams`, { body: { team_name: 'zz-sec E1', players: ['zz-sec E1'] } });
        await must('POST', `~/events/${e.id}/status`, { body: { status: 'live' } });
        heldEvents.push(e.id);
        return { id: e.id, tok: e.scorer_token };
      };
      const ctxOf = async (tok) => (await call('GET', `/api/score/match/${tok}/context`)).data;
      const save = async (tok, hole, typedAt) => { const c = await ctxOf(tok); return call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: hole, scores: c.teams.map((t) => ({ team_id: t.id, strokes: 4 + (hole % 2), ...(typedAt ? { typed_at: typedAt } : {}) })) } }); };
      const round = (tok, body) => call('POST', `/api/score/match/${tok}/round`, { headers: ip, body });
      const dateOf = async (tok) => (await ctxOf(tok)).event.date;

      for (const days of [31, 8, 1]) {
        const t = await setUp(days);
        const s1 = await save(t.tok, 1);
        ok(s1.status === 200, `FL-86 set up ${days} days early, Day 1 scores -> ${s1.status} ${JSON.stringify(s1.data)}`);
        const c = await ctxOf(t.tok);
        ok(c.event.date === ago(0) && c.event.name === `Round on ${pretty(ago(0))}`, `FL-86 set up ${days} days early, Day 1 is the day it's played ${c.event.date} ${c.event.name}`);
        await round(t.tok, { action: 'finish' });
        const f = await ctxOf(t.tok);
        ok(f.trip?.next?.day === 2 && f.trip.next.max === ymd(Date.now() + 6 * DAY), `FL-86 set up ${days} days early, the whole week is left ${JSON.stringify(f.trip)}`);
        const d2 = await round(t.tok, { action: 'next_day' });
        ok(d2.status === 201, `FL-86 set up ${days} days early, Day 2 starts -> ${d2.status} ${JSON.stringify(d2.data)}`);
        if (d2.status === 201) {
          // A later day keeps the date the group gave it.
          const tok2 = d2.data.scorer_url.split('/').pop();
          const c2 = await ctxOf(tok2);
          heldEvents.unshift(c2.event.id);
          await save(tok2, 1);
          ok(await dateOf(tok2) === c2.event.date, `FL-86 Day 2 keeps its own date`);
        }
      }
      // Typed on the course with no signal, sent the day after.
      const off = await setUp(9, 'zz-sec Buddies');
      await save(off.tok, 1, Date.now() - DAY);
      const oc = await ctxOf(off.tok);
      ok(oc.event.date === ago(1) && oc.event.name === 'zz-sec Buddies', `FL-86 the day a score was typed counts, and a name of their own stays ${oc.event.date} ${oc.event.name}`);
      await save(off.tok, 2);
      ok(await dateOf(off.tok) === ago(1), 'FL-86 the last hole entered the next morning stays on its day');
      // One hole tried at home the day it was booked doesn't use up the week.
      const tap = await setUp(9);
      await save(tap.tok, 1, Date.now() - 9 * DAY);
      ok(await dateOf(tap.tok) === ago(9), 'FL-86 a hole tried at home counts that day for now');
      await save(tap.tok, 1);
      ok(await dateOf(tap.tok) === ago(9), 'FL-86 fixing a score never moves the day');
      await save(tap.tok, 2);
      ok(await dateOf(tap.tok) === ago(0), 'FL-86 the day moves once the round is really played');
      await round(tap.tok, { action: 'finish' });
      const td = await round(tap.tok, { action: 'next_day', date: ago(-1) });
      ok(td.status === 201, `FL-86 Day 2 after a hole tried at home -> ${td.status}`);
      if (td.status === 201) {
        const tt = td.data.scorer_url.split('/').pop();
        heldEvents.unshift((await ctxOf(tt)).event.id);
        // Day 2 has a score: a late save on Day 1, opened again, moves nothing.
        await save(tt, 1);
        await must('POST', `~/events/${tap.id}/status`, { body: { status: 'live' } });
        await must('PATCH', `~/events/${tap.id}`, { body: { date: ago(3) } });
        const late = await save(tap.tok, 3);
        ok(late.status === 200 && await dateOf(tap.tok) === ago(3), 'FL-86 Day 1 stays put once Day 2 has a score');
      }
      // The 30 days end a trip that was played, and only that. They go by the
      // group's newest day, so every day moves back.
      const allBack = async () => {
        const mine = await must('GET', `~/orgs/${F.org.id}/events`, {});
        for (const e of (mine.events || mine)) await must('PATCH', `~/events/${e.id}`, { body: { date: ago(35) } });
      };
      const P = await seedOrg('early2');
      F.org = P.org; F.courseId = P.courseId;
      await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: 'trip' } });
      const tried = await setUp(0);
      await save(tried.tok, 1);
      await allBack();
      const tee = await save(tried.tok, 2);
      ok(tee.status === 200 && await dateOf(tried.tok) === ago(0), `FL-86 a hole tried when booking, the trip five weeks later: the first tee works -> ${tee.status} ${JSON.stringify(tee.data).slice(0, 160)}`);
      for (let h = 3; h <= 8; h++) await save(tried.tok, h);
      await allBack();
      const nine = await save(tried.tok, 9);
      ok(nine.status === 200, `FL-86 eight holes aren't a round yet -> ${nine.status}`);
      await allBack();
      const over = await save(tried.tok, 10);
      ok(over.status === 423 && over.data?.trip_over === true, `FL-86 a round nobody finished is read-only 30 days later too -> ${over.status}`);
      await must('PATCH', `~/events/${tried.id}`, { body: { date: ago(0) } });
      ok((await save(tried.tok, 10)).status === 200, 'FL-86 the organizer can open it again with a new date');
      const Q = await seedOrg('early3');
      F.org = Q.org; F.courseId = Q.courseId;
      await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: 'trip' } });
      const done = await setUp(0);
      await save(done.tok, 1);
      await round(done.tok, { action: 'finish' });
      await allBack();
      const shut = await round(done.tok, { action: 'next_day' });
      ok(shut.status === 423 && shut.data?.trip_over === true, `FL-86 30 days after a finished day it's read-only -> ${shut.status}`);
      // Every other plan's round keeps the date it was made with.
      await must('PATCH', `~/orgs/${F.org.id}/season`, { body: { group_plan: 'crew' } });
      const crew = await setUp(9);
      await save(crew.tok, 1);
      ok(await dateOf(crew.tok) === ago(9), 'FL-86 a Crew round keeps its date');
    }
    // FL-77: a repeat booking from the same email gets no new link and a
    // "repeat" note; the admin marks it; approving it into a second group
    // needs the owner's tick.
    {
      const ipOf = (n) => ({ 'CF-Connecting-IP': `198.19.${20 + n}.${Math.floor(Math.random() * 200) + 1}` });
      const dm = `zz-sec-dup77-${RUN}@example.com`;
      const A1 = await call('POST', '/api/public/lead', { headers: ipOf(0), body: { name: 'zz dup one', email: dm, organization: `zz-sec dup77 ${RUN}`, package: 'Group: Foursome' } });
      ok(A1.status === 201 && A1.data?.start_token && !A1.data?.start_note, `FL-77 first booking gets the link ${JSON.stringify(A1.data).slice(0, 100)}`);
      const B1 = await call('POST', '/api/public/lead', { headers: ipOf(1), body: { name: 'zz dup two', email: dm.toUpperCase(), organization: 'x', package: 'Group: Foursome' } });
      ok(B1.status === 201 && !B1.data?.start_token && B1.data?.start_note === 'repeat', `FL-77 repeat booking: no link, repeat note ${JSON.stringify(B1.data)}`);
      const O1 = await call('POST', '/api/public/lead', { headers: ipOf(2), body: { name: 'zz other', email: `zz-sec-other77-${RUN}@example.com`, organization: 'x', package: 'Group: Foursome' } });
      ok(O1.status === 201 && O1.data?.start_token && !O1.data?.start_note, 'FL-77 another email still gets a link');
      const list = await must('GET', '~/leads', {});
      const la = list.find((l) => l.id === A1.data?.id);
      const lb = list.find((l) => l.id === B1.data?.id);
      ok(lb && lb.dup_of === la?.id && !la?.dup_of, `FL-77 admin marks the repeat ${JSON.stringify(lb && { dup_of: lb.dup_of, has: lb.dup_has_org })}`);
      if (A1.data?.start_token) {
        const s = await call('POST', '/api/public/start-round', { headers: ipOf(0), body: { players: ['zz-sec Du', 'zz-sec Ok'], holes: 9, held_token: A1.data.start_token } });
        ok(s.status === 201, `FL-77 first group starts -> ${s.status}`);
        if (s.status === 201) {
          const ctx = await call('GET', `/api/score/match/${s.data.scorer_url.split('/').pop()}/context`);
          heldEvents.push(ctx.data?.event?.id);
        }
        const lb2 = (await must('GET', '~/leads', {})).find((l) => l.id === B1.data?.id);
        ok(lb2?.dup_has_org === true, 'FL-77 admin shows the group already made');
        const body = { name: `zz-sec dup77b ${RUN}`, slug: `zz-sec-dup77b-${RUN}`, plan: 'foursome', email: dm, send_email: false };
        const ap = await call('POST', `~/leads/${B1.data?.id}/approve`, { body });
        ok(ap.status === 409 && ap.data?.second_group === true, `FL-77 second group refused -> ${ap.status} ${JSON.stringify(ap.data).slice(0, 120)}`);
        const ap2 = await call('POST', `~/leads/${B1.data?.id}/approve`, { body: { ...body, allow_second_group: true } });
        ok(ap2.status === 201, `FL-77 second group with the tick -> ${ap2.status} ${JSON.stringify(ap2.data).slice(0, 120)}`);
      }
    }
    for (const id of heldEvents.filter(Boolean)) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }
  const leadDel = await call('DELETE', '~/leads', { body: { id: realLead.data?.id } });
  ok(leadDel.status === 405 || leadDel.status === 404, `leads DELETE should not exist -> ${leadDel.status}`);

  // FL-55: Chris approves a paid booking: account + organizer login, lead
  // booked, welcome skipped off the live site (mailto offered). Owner only;
  // a second press is refused; the new organizer sees only their account.
  {
    const id = realLead.data?.id;
    const body = { name: `zz-sec fl55 ${RUN}`, slug: `zz-sec-fl55-${RUN}`, plan: 'full', email: leadMail };
    const asOrg = await call('POST', `~/leads/${id}/approve`, { as: ORG_A_USER, body });
    ok(asOrg.status === 404, `organizer approving a booking -> ${asOrg.status}`);
    const ap = await call('POST', `~/leads/${id}/approve`, { body });
    ok(ap.status === 201 && ap.data?.org?.slug === body.slug, `FL-55 approve -> ${ap.status} ${JSON.stringify(ap.data).slice(0, 160)}`);
    ok(ap.data?.welcome?.skipped === 'not the live site' && /^mailto:/.test(ap.data?.mailto || ''), `FL-55 welcome off live site -> ${JSON.stringify(ap.data?.welcome)}`);
    ok(ap.data?.access?.automatic === true, `FL-55b access step automatic without token -> ${JSON.stringify(ap.data?.access)}`);
    const again = await call('POST', `~/leads/${id}/approve`, { body: { ...body, slug: `zz-sec-fl55b-${RUN}` } });
    ok(again.status === 409, `FL-55 second approve -> ${again.status}`);
    const lead = (await must('GET', '~/leads', {})).find((l) => l.id === id);
    ok(lead?.status === 'booked' && lead?.org_id === ap.data?.org?.id, `FL-55 lead booked -> ${JSON.stringify(lead && { status: lead.status, org_id: lead.org_id })}`);
    const mine = await call('GET', '~/orgs', { as: leadMail });
    ok(mine.status === 200 && Array.isArray(mine.data) && mine.data.length === 1 && mine.data[0].id === ap.data?.org?.id, `FL-55 new organizer sees only their account -> ${JSON.stringify(mine.data).slice(0, 160)}`);
    const rs = await call('POST', `~/leads/${id}/welcome`, { body: {} });
    ok(rs.status === 200 && rs.data?.welcome?.skipped === 'not the live site', `FL-55 send again -> ${rs.status}`);
  }

  // FL-82: a Course Season booking approved with no plan sent lands on
  // course_season with its Oct 31 end, not Full access.
  {
    const csMail = `zz-sec-cs-${RUN}@example.com`;
    const cs = await call('POST', '/api/public/lead', { headers: { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: { name: 'zz cs', email: csMail, package: 'Course Season' } });
    ok(cs.status === 201 && cs.data?.id, `FL-82 season booking -> ${cs.status}`);
    const ap = await call('POST', `~/leads/${cs.data?.id}/approve`, { body: { name: `zz-sec fl82 ${RUN}`, slug: `zz-sec-fl82-${RUN}`, email: csMail, send_email: false } });
    ok(ap.status === 201 && ap.data?.org?.plan === 'course_season' && /^\d{4}-10-31$/.test(ap.data?.org?.plan_ends_on || ''), `FL-82 approve picks booked plan -> ${ap.status} ${JSON.stringify(ap.data?.org)}`);
  }

  // 7. Garbage bodies never produce a 500 or a stack trace.
  for (const p of [`/api/score/${token}/hole`, '/api/public/lead', '/api/public/client-error']) {
    const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"' });
    const t = await r.text();
    ok(r.status < 500 && !/at .*\.js:\d+/.test(t), `${p} broken JSON -> ${r.status} ${t.slice(0, 80)}`);
  }

  // 8. API answers carry security headers.
  const h = (await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard`)).headers;
  ok(h.get('x-content-type-options') === 'nosniff' && h.get('x-frame-options') === 'DENY', 'API security headers missing');
  // FL-10: replies built by the shared helper keep each route's cache rule.
  ok(h.get('cache-control') === 'public, max-age=5', `leaderboard Cache-Control ${h.get('cache-control')}`);
  const sph = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/sponsors?nocache=1`);
  ok(sph.status === 200 && sph.headers.get('cache-control') === 'public, max-age=30', `sponsors Cache-Control ${sph.status} ${sph.headers.get('cache-control')}`);
  // FL-37: every board reply says whether it came from the edge cache, and
  // a junk query string doesn't make a fresh database read.
  const lbPath = `/api/public/org/${A.org.slug}/event/zz-sec-ev-a/leaderboard`;
  const c1 = await call('GET', `${lbPath}?junk=${RUN}a`);
  const c2 = await call('GET', `${lbPath}?other=${RUN}b`);
  const m1 = c1.headers.get('x-board-cache');
  const m2 = c2.headers.get('x-board-cache');
  ok(['hit', 'miss', 'off'].includes(m1) && ['hit', 'miss', 'off'].includes(m2), `X-Board-Cache missing: ${m1} / ${m2}`);
  if (m1 !== 'off') ok(m2 === 'hit', `junk query made a fresh read (second X-Board-Cache ${m2})`);
  const byp = await call('GET', `${lbPath}?nocache=1`);
  ok(['bypass', 'off'].includes(byp.headers.get('x-board-cache')), `nocache=1 not bypassing locally (set E2E_BYPASS=1 in .dev.vars): ${byp.headers.get('x-board-cache')}`);
  const dead = await call('GET', `/api/public/org/${A.org.slug}/event/zz-sec-no-such-${RUN}/leaderboard`);
  ok(dead.status === 404 && dead.headers.get('cache-control') === 'public, max-age=5', `dead board link -> ${dead.status} ${dead.headers.get('cache-control')}`);
  const badTok = await call('GET', '/api/score/zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/context');
  ok(badTok.status === 404 && typeof badTok.data?.error === 'string' && (badTok.headers.get('content-type') || '').includes('application/json'), `bad scoring link -> ${badTok.status} ${JSON.stringify(badTok.data).slice(0, 80)}`);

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

  // 10. Free group self-serve start (FL-13): no login, rate limited, and
  // the scorer link only runs Free rounds.
  const freeIp = { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` };
  const xsiteStart = await call('POST', '/api/public/start-round', { headers: { ...freeIp, Origin: 'https://evil.example' }, body: { player1: 'zz-sec A', player2: 'zz-sec B' } });
  ok(xsiteStart.status === 403, `cross-site free start -> ${xsiteStart.status}`);
  const botStart = await call('POST', '/api/public/start-round', { headers: freeIp, body: { player1: 'zz-sec A', player2: 'zz-sec B', website: 'x' } });
  ok(botStart.status === 200 && !botStart.data.scorer_url, 'honeypot free start made a round');
  const sameName = await call('POST', '/api/public/start-round', { headers: freeIp, body: { player1: 'zz-sec A', player2: 'zz-sec a' } });
  ok(sameName.status === 400, `free start with one name twice -> ${sameName.status}`);
  const fs = await call('POST', '/api/public/start-round', { headers: freeIp, body: { player1: 'zz-sec Mike', player2: 'zz-sec Dave', holes: 9, group: `zz-sec free ${RUN}`, skins: true } });
  ok(fs.status === 201 && /^\/match\/[A-Za-z0-9]{32}$/.test(fs.data?.scorer_url || ''), `free start -> ${fs.status} ${JSON.stringify(fs.data).slice(0, 160)}`);
  const freeEventIds = [];
  // FL-71: search pages serve their own title and description, indexable.
  for (const [path, title] of [['/skins', 'Golf skins scoring app'], ['/golf-trips', 'Golf trip leaderboard'], ['/match-play', 'Match play scorecard']]) {
    const r = await fetch(BASE + path);
    const h = await r.text();
    ok(r.status === 200 && h.includes(`<title>${title} · Fairways Live</title>`) && h.includes(`<link rel="canonical" href="https://fairwayslive.com${path}"`) && !/noindex/.test(r.headers.get('x-robots-tag') || ''), `FL-71 ${path} ${r.status}`);
  }
  const sm = await (await fetch(BASE + '/sitemap.xml')).text();
  ok(sm.includes('https://fairwayslive.com/golf-trips'), 'FL-71 sitemap');
  // FL-64: the home page meta leads with a free round for groups.
  {
    const home = await fetch(BASE + '/');
    const homeHtml = await home.text();
    ok(home.status === 200 && /Start a free round for your group/.test(homeHtml) && !/Season points tables/.test(homeHtml), 'FL-64 home meta description');
  }
  // FL-68: Free takes up to 4 players; a fifth is refused.
  {
    const ip68 = { 'CF-Connecting-IP': `198.18.0.${Math.floor(Math.random() * 200)}` };
    const five = await call('POST', '/api/public/start-round', { headers: ip68, body: { player1: 'zz-sec A1', player2: 'zz-sec B1', player3: 'zz-sec C1', player4: 'zz-sec D1', player5: 'zz-sec E1' } });
    ok(five.status === 400, `FL-68 free start with 5 players -> ${five.status}`);
    const four = await call('POST', '/api/public/start-round', { headers: ip68, body: { player1: 'zz-sec Ann', player2: 'zz-sec Bo', player3: 'zz-sec Cy', player4: 'zz-sec Di', holes: 9, group: `zz-sec four ${RUN}`, skins: true } });
    ok(four.status === 201 && four.data?.players?.length === 4, `FL-68 free start with 4 players -> ${four.status} ${JSON.stringify(four.data).slice(0, 160)}`);
    if (four.status === 201) {
      const tok4 = four.data.scorer_url.split('/').pop();
      const c4 = await call('GET', `/api/score/match/${tok4}/context`);
      ok(c4.status === 200 && c4.data.teams.length === 4, `FL-68 four teams ${c4.data?.teams?.length}`);
      const sc4 = await call('POST', `/api/score/match/${tok4}/hole`, { body: { hole_number: 1, scores: c4.data.teams.map((t, i) => ({ team_id: t.id, strokes: 4 + i })) } });
      ok(sc4.status === 200, `FL-68 four-player hole saved -> ${sc4.status}`);
      const [, orgSlug4, , evSlug4] = four.data.leaderboard_url.split('/').filter(Boolean);
      const lb4 = await call('GET', `/api/public/org/${orgSlug4}/event/${evSlug4}/leaderboard?nocache=1`);
      const rows4 = lb4.data?.leaderboard || lb4.data?.teams || lb4.data?.rows || [];
      ok(lb4.status === 200 && rows4.length === 4, `FL-68 four players on the board -> ${lb4.status} ${rows4.length}`);
      // FL-66: link preview and the group flag on a Free board.
      ok(lb4.data?.org?.group === true, 'FL-66 Free board flagged as a group board');
      const page4 = await fetch(BASE + four.data.leaderboard_url);
      const html4 = await page4.text();
      const ogt = (/<meta property="og:title" content="([^"]*)"/.exec(html4) || [])[1] || '';
      ok(page4.status === 200 && ogt === 'zz-sec A. vs zz-sec B. vs zz-sec C. vs zz-sec D., live', `FL-66 Free og:title ${page4.status} ${ogt}`);
      ok(/<meta property="og:description" content="Live scores on Fairways Live"/.test(html4) && !/Ann|Bo\b|Cy\b|Di\b/.test(ogt), 'FL-66 Free og description / no full names');
      ok(/noindex/.test(page4.headers.get('x-robots-tag') || ''), `FL-66 Free page keeps noindex ${page4.headers.get('x-robots-tag')}`);
      const res4 = await fetch(BASE + four.data.leaderboard_url + '/results');
      const rhtml4 = await res4.text();
      ok(res4.status === 200 && /og:title" content="[^"]*: results"/.test(rhtml4), 'FL-66 results og:title');
      if (c4.data?.event?.id) freeEventIds.push(c4.data.event.id);
    }
    // FL-72: strokes for net, saved-course pars, course search, manifest.
    const st = await call('POST', '/api/public/start-round', { headers: ip68, body: { player1: 'zz-sec Gi', player2: 'zz-sec Ro', strokes_to: 2, strokes_count: 6, holes: 9, group: `zz-sec strokes ${RUN}`, course: `zz-sec freecourse ${RUN}` } });
    ok(st.status === 201, `FL-72 start with strokes -> ${st.status} ${JSON.stringify(st.data).slice(0, 120)}`);
    if (st.status === 201) {
      const cs = await call('GET', `/api/score/match/${st.data.scorer_url.split('/').pop()}/context`);
      const hs = (cs.data?.teams || []).map((t) => Number(t.handicap_strokes));
      ok(hs[0] === 0 && hs[1] === 6, `FL-72 strokes saved ${JSON.stringify(hs)}`);
      const evRow = await call('GET', `~/events/${cs.data?.event?.id}`);
      const evObj = evRow.data?.event || evRow.data || {};
      ok(Number(evObj.use_handicaps) === 1, `FL-72 net turned on ${evObj.use_handicaps}`);
      if (cs.data?.event?.id) freeEventIds.push(cs.data.event.id);
    }
    const badStrokes = await call('POST', '/api/public/start-round', { headers: ip68, body: { player1: 'zz-sec Gi', player2: 'zz-sec Ro', strokes_to: 3, strokes_count: 6 } });
    ok(badStrokes.status === 400, `FL-72 strokes to a missing player -> ${badStrokes.status}`);
    const csIp = { 'CF-Connecting-IP': `198.18.1.${Math.floor(Math.random() * 200)}` };
    const aCourse = await must('GET', `~/courses/${A.courseId}`, {});
    const aCourseName = aCourse?.name || aCourse?.course?.name;
    const aPars = (aCourse?.holes || aCourse?.course?.holes || []).map((h) => h.par);
    const srch = await call('GET', `/api/public/courses?q=${encodeURIComponent(String(aCourseName))}`, { headers: csIp });
    const hit = (srch.data?.courses || []).find((c) => c.id === A.courseId);
    ok(srch.status === 200 && hit && hit.holes === 18 && hit.par === aPars.reduce((x, y) => x + y, 0) && !('org_id' in hit) && !('org_name' in hit), `FL-72 course search ${srch.status} ${JSON.stringify(srch.data).slice(0, 200)}`);
    const freeSrch = await call('GET', `/api/public/courses?q=${encodeURIComponent(`zz-sec freecourse ${RUN}`)}`, { headers: csIp });
    ok(freeSrch.status === 200 && (freeSrch.data?.courses || []).length === 0, `FL-72 Free group's typed course is not listed ${JSON.stringify(freeSrch.data)}`);
    const heldSrch = await call('GET', `/api/public/courses?q=${encodeURIComponent(`zz-sec heldcourse ${RUN}`)}`, { headers: csIp });
    ok(heldSrch.status === 200 && !(heldSrch.data?.courses || []).some((c) => /zz-sec heldcourse/.test(c.name)), `Review: group-plan typed courses are not listed ${JSON.stringify(heldSrch.data).slice(0, 160)}`);
    const shortQ = await call('GET', '/api/public/courses?q=ab', { headers: csIp });
    ok(shortQ.status === 200 && (shortQ.data?.courses || []).length === 0, 'FL-72 short course query returns nothing');
    const cr = await call('POST', '/api/public/start-round', { headers: ip68, body: { player1: 'zz-sec Ka', player2: 'zz-sec Lu', course_id: A.courseId, holes: 9, pars: [3, 3, 3, 3, 3, 3, 3, 3, 3], group: `zz-sec course ${RUN}` } });
    ok(cr.status === 201, `FL-72 start on a saved course -> ${cr.status} ${JSON.stringify(cr.data).slice(0, 120)}`);
    if (cr.status === 201) {
      const cc = await call('GET', `/api/score/match/${cr.data.scorer_url.split('/').pop()}/context`);
      const pars = (cc.data?.holes || []).map((h) => h.par);
      ok(pars.length === 9 && JSON.stringify(pars) === JSON.stringify(aPars.slice(0, 9)), `FL-72 saved course pars used ${JSON.stringify(pars)} vs ${JSON.stringify(aPars)}`);
      if (cc.data?.event?.id) freeEventIds.push(cc.data.event.id);
    }
    const man = await fetch(BASE + '/manifest.webmanifest');
    const manJson = await man.json().catch(() => null);
    ok(man.status === 200 && manJson?.short_name === 'Fairways Live' && manJson?.display === 'standalone', `FL-72 manifest ${man.status}`);
  }
  if (fs.status === 201) {
    const fTok = fs.data.scorer_url.split('/').pop();
    const fctx = await call('GET', `/api/score/match/${fTok}/context`);
    ok(fctx.status === 200 && fctx.data.self_serve === true && fctx.data.event.status === 'live' && fctx.data.teams.length === 2 && fctx.data.holes.length === 9,
      `free round context ${JSON.stringify(fctx.data).slice(0, 200)}`);
    ok(fctx.data.links?.season_url === fs.data.season_url && fctx.data.links?.leaderboard_url === fs.data.leaderboard_url, 'free round links');
    ok(!JSON.stringify(fctx.data).includes('access_token'), 'free scorer context leaks team tokens');

    // FL-14: group code shown once at start; Log in with it finds the round.
    const gc = fs.data.group_code;
    ok(/^[a-z]+-[a-z]+-[a-z]+-[0-9]{2}$/.test(gc || ''), `free start group code ${gc}`);
    const glIp = { 'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 200)}` };
    const typed = gc ? gc.toUpperCase().replace(/-/g, ' ') : '';
    const gl = await call('POST', '/api/public/group-login', { headers: glIp, body: { code: typed } });
    ok(gl.status === 200 && gl.data.scorer_url === fs.data.scorer_url, `group login -> ${gl.status} ${JSON.stringify(gl.data).slice(0, 120)}`);
    const glWrong = await call('POST', '/api/public/group-login', { headers: glIp, body: { code: 'maple-birdie-river-00' } });
    const glJunk = await call('POST', '/api/public/group-login', { headers: glIp, body: { code: "' OR '1'='1" } });
    ok(glWrong.status === 404 && glJunk.status === 404 && glWrong.data.error === glJunk.data.error, `group login misses ${glWrong.status} ${glJunk.status}`);
    const glX = await call('POST', '/api/public/group-login', { headers: { ...glIp, Origin: 'https://evil.example' }, body: { code: gc } });
    ok(glX.status === 403, `cross-site group login -> ${glX.status}`);
    ok(gc && !JSON.stringify(fctx.data).includes(gc), 'group code shows in the scorer context');
    const lbCode = await call('GET', `/api/public${fs.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard`);
    ok(gc && !JSON.stringify(lbCode.data).includes(gc) && !JSON.stringify(lbCode.data).includes('access_code'), 'group code shows on the leaderboard');
    // FL-30: Free rounds always show first name + last initial, in the JSON.
    const fNames = (lbCode.data?.teams || []).map((t) => t.team_name);
    ok(fNames.includes('zz-sec M.') && fNames.includes('zz-sec D.') && !/Mike|Dave/.test(JSON.stringify(lbCode.data)), `FL-30 Free names ${JSON.stringify(fNames)}`);
    const newCode = await call('POST', `/api/score/match/${fTok}/group-code`, { headers: glIp });
    ok(newCode.status === 201 && newCode.data.group_code && newCode.data.group_code !== gc, `new group code -> ${newCode.status}`);
    const glOld = await call('POST', '/api/public/group-login', { headers: glIp, body: { code: gc } });
    const glNew = await call('POST', '/api/public/group-login', { headers: glIp, body: { code: newCode.data.group_code } });
    ok(glOld.status === 404 && glNew.status === 200, `old code ${glOld.status}, new code ${glNew.status}`);
    // 10 tries per network every 10 minutes (5 counted above; cross-site is refused first).
    const glLim = [];
    for (let i = 0; i < 6; i++) glLim.push((await call('POST', '/api/public/group-login', { headers: glIp, body: { code: 'maple-birdie-river-01' } })).status);
    ok(glLim.slice(0, 5).every((x) => x === 404) && glLim[5] === 429, `group login rate limit ${glLim}`);
    const evRow = (await must('GET', `~/orgs`, {})).find((o) => o.name === `zz-sec free ${RUN}`);
    ok(evRow && evRow.group_plan === 'group_free' && Number(evRow.season_tracking) === 1, `free org row ${JSON.stringify(evRow).slice(0, 160)}`);
    // FL-21: the points tally is locked for Free, with the upgrade note.
    const fStakes = await call('PUT', `/api/score/match/${fTok}/stakes`, { body: { values: { skins: 1 } } });
    ok(fStakes.status === 403 && fStakes.data?.upgrade === true, `Free stakes -> ${fStakes.status} ${JSON.stringify(fStakes.data)}`);
    const fStakesGet = await call('GET', `/api/score/match/${fTok}/stakes`);
    ok(fStakesGet.status === 200 && fStakesGet.data?.settle_allowed === false && fStakesGet.data?.upgrade === true, `Free stakes GET ${JSON.stringify(fStakesGet.data)}`);
    const early = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'finish' } });
    ok(early.status === 409, `finish with no scores -> ${early.status}`);
    // FL-18: Rematch is paid; Free is pointed at the upgrade, even early.
    const reEarly = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'rematch' } });
    ok(reEarly.status === 403 && reEarly.data?.upgrade === true && /Foursome/.test(reEarly.data?.error || ''), `free rematch before finish -> ${reEarly.status}`);
    ok(fctx.data.group_round === true && fctx.data.plan?.id === 'group_free' && fctx.data.plan?.rematch === false, `free context plan ${JSON.stringify(fctx.data.plan)}`);
    const [t1, t2] = fctx.data.teams;
    // FL-16: a bad stroke count fails the whole hole; nothing is half-saved.
    const holeOf = async () => (await call('GET', `/api/score/match/${fTok}/context`)).data.teams.map((t) => t.scores?.[1] ?? null);
    const bad0 = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: 0 }] } });
    ok(bad0.status === 400 && /1 to 20/.test(bad0.data?.error || ''), `match strokes 0 -> ${bad0.status} ${JSON.stringify(bad0.data)}`);
    const badMix = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: 4 }, { team_id: t2.id, strokes: 21 }] } });
    ok(badMix.status === 400, `match [4, 21] -> ${badMix.status}`);
    const badJunk = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: '4abc' }] } });
    ok(badJunk.status === 400, `match strokes 4abc -> ${badJunk.status}`);
    const badTeam = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: 'tm_not_here', strokes: 4 }] } });
    ok(badTeam.status === 400, `match unknown player -> ${badTeam.status}`);
    const badDup = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: 4 }, { team_id: t1.id, strokes: 5 }] } });
    ok(badDup.status === 400, `match duplicate player -> ${badDup.status}`);
    const afterBad = await holeOf();
    ok(afterBad.every((x) => x == null), `bad holes saved nothing ${JSON.stringify(afterBad)}`);
    const badTok = await call('POST', `/api/score/match/${'x'.repeat(32)}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: 0 }] } });
    ok(badTok.status === 404 && !JSON.stringify(badTok.data).includes(t1.team_name), `bad scorer link with bad score -> ${badTok.status}`);
    for (let h = 1; h <= 9; h++) {
      const r = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: h, scores: [{ team_id: t1.id, strokes: 4 }, { team_id: t2.id, strokes: h === 1 ? 3 : 5 }] } });
      ok(r.status === 200, `free hole ${h} -> ${r.status}`);
    }
    const fin = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'finish' } });
    ok(fin.status === 200 && fin.data.status === 'completed', `free finish -> ${fin.status}`);
    const locked = await call('POST', `/api/score/match/${fTok}/hole`, { body: { hole_number: 1, scores: [{ team_id: t1.id, strokes: 9 }] } });
    ok(locked.status === 403, `score after finish -> ${locked.status}`);
    const orgSlug = fs.data.season_url.split('/')[2];
    const season = await call('GET', `/api/public/org/${orgSlug}/season`);
    ok(season.status === 200 && season.data.player_count === 2 && season.data.rounds.length === 1, `free season table ${JSON.stringify(season.data).slice(0, 200)}`);
    // FL-33: course stats are a paid extra; Free gets the locked flag only.
    ok(season.data.course_stats_locked === true && !('course_stats' in season.data), `free season course stats locked -> ${JSON.stringify({ l: season.data.course_stats_locked, c: season.data.course_stats })}`);
    // FL-62: no open upgrade request yet, so a finished Free round still
    // can't rematch and the scorer offers no "next round here".
    const reUnheld = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'rematch' } });
    ok(reUnheld.status === 403 && reUnheld.data?.upgrade === true && !reUnheld.data.scorer_url, `free rematch after finish, no request -> ${reUnheld.status}`);
    const ctxUnheld = await call('GET', `/api/score/match/${fTok}/context`);
    ok(ctxUnheld.status === 200 && ctxUnheld.data.can_play_next === false, `free unheld can_play_next ${ctxUnheld.data?.can_play_next}`);
    // FL-15: upgrade request from the Free group's season page.
    const upIp = { 'CF-Connecting-IP': `192.0.2.${Math.floor(Math.random() * 200)}` };
    const upBody = { plan: 'crew', name: 'zz-sec upgrader', email: `zz-sec-up-${RUN}@example.com`, note: 'zz-sec', scorer_token: fTok };
    const upX = await call('POST', `/api/public/org/${orgSlug}/upgrade-request`, { headers: { ...upIp, Origin: 'https://evil.example' }, body: upBody });
    ok(upX.status === 403, `cross-site upgrade request -> ${upX.status}`);
    const upNone = await call('POST', `/api/public/org/zz-sec-no-such-${RUN}/upgrade-request`, { headers: upIp, body: upBody });
    ok(upNone.status === 404, `upgrade request unknown group -> ${upNone.status}`);
    const upBad = await call('POST', `/api/public/org/${orgSlug}/upgrade-request`, { headers: upIp, body: { ...upBody, plan: 'group_free' } });
    ok(upBad.status === 400, `upgrade request bad plan -> ${upBad.status}`);
    const upPaid = await call('POST', `/api/public/org/${A.org.slug}/upgrade-request`, { headers: upIp, body: { ...upBody, scorer_token: undefined } });
    ok(upPaid.status === 400, `upgrade request from a paid group -> ${upPaid.status}`);
    const upOk = await call('POST', `/api/public/org/${orgSlug}/upgrade-request`, { headers: upIp, body: upBody });
    ok(upOk.status === 201 && !JSON.stringify(upOk.data).includes(fTok), `upgrade request -> ${upOk.status} ${JSON.stringify(upOk.data).slice(0, 120)}`);
    const upLeads = await must('GET', '~/leads', {});
    const upLead = (Array.isArray(upLeads) ? upLeads : upLeads.leads || []).find((l) => l.email === upBody.email);
    ok(upLead && upLead.source === 'season_upgrade' && upLead.package === 'Group: Crew' && upLead.organization === `zz-sec free ${RUN}`
      && /own scorecard device/.test(upLead.notes || '') && !(upLead.notes || '').includes(fTok), `upgrade lead row ${JSON.stringify(upLead).slice(0, 240)}`);
    const upLim = [];
    for (let i = 0; i < 3; i++) upLim.push((await call('POST', `/api/public/org/${orgSlug}/upgrade-request`, { headers: upIp, body: { ...upBody, scorer_token: undefined } })).status);
    ok(upLim.slice(0, 2).every((x) => x === 201) && upLim[2] === 429, `upgrade request rate limit ${upLim}`);
    const lbf = await call('GET', `/api/public${fs.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard`);
    ok(lbf.status === 200, `free leaderboard -> ${lbf.status}`);
    // FL-62: the open request holds the group, so its next round is made
    // inside the same group (2 players, same org), from this round only.
    const ctxHeld = await call('GET', `/api/score/match/${fTok}/context`);
    ok(ctxHeld.status === 200 && ctxHeld.data.can_play_next === true && !!ctxHeld.data.free_held_until, `free held can_play_next ${ctxHeld.data?.can_play_next}`);
    const reOther = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'rematch', source_slug: `zz-sec-other-${RUN}` } });
    ok(reOther.status === 403 && reOther.data?.upgrade === true, `held free rematch of another round -> ${reOther.status}`);
    const re = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'rematch' } });
    ok(re.status === 201 && !!re.data?.scorer_url, `held free rematch -> ${re.status} ${JSON.stringify(re.data).slice(0, 160)}`);
    freeEventIds.push(fctx.data.event.id);
    if (re.status === 201) {
      const nTok = re.data.scorer_url.split('/').pop();
      const nctx = await call('GET', `/api/score/match/${nTok}/context`);
      ok(nctx.status === 200 && nctx.data.event.status === 'live' && nctx.data.teams.length === 2 && re.data.season_url === fs.data.season_url, `held free next round ${nctx.data?.event?.status} ${nctx.data?.teams?.length} ${re.data.season_url}`);
      ok(!!nctx.data.free_held_until && nctx.data.can_play_next === false, `held free next round is held, not finished ${nctx.data?.free_held_until}`);
      if (nctx.data?.event?.id) freeEventIds.push(nctx.data.event.id);
    }
    // Request closed: the hold ends and the Free rematch is paid again.
    for (const l of (Array.isArray(upLeads) ? upLeads : upLeads.leads || []).filter((x) => x.source === 'season_upgrade' && x.organization === `zz-sec free ${RUN}`)) {
      await call('PATCH', '~/leads', { body: { id: l.id, status: 'closed' } });
    }
    const upLeads2 = await must('GET', '~/leads', {});
    for (const l of (Array.isArray(upLeads2) ? upLeads2 : upLeads2.leads || []).filter((x) => x.source === 'season_upgrade' && x.organization === `zz-sec free ${RUN}` && x.status !== 'closed')) {
      await call('PATCH', '~/leads', { body: { id: l.id, status: 'closed' } });
    }
    const reClosed = await call('POST', `/api/score/match/${fTok}/round`, { body: { action: 'rematch' } });
    ok(reClosed.status === 403 && reClosed.data?.upgrade === true, `free rematch after request closed -> ${reClosed.status}`);
    const ctxClosed = await call('GET', `/api/score/match/${fTok}/context`);
    ok(ctxClosed.status === 200 && ctxClosed.data.can_play_next === false, `free closed can_play_next ${ctxClosed.data?.can_play_next}`);
  }
  // An organizer's event: the scorer link cannot start or finish it.
  const orgEv = await must('POST', `~/orgs/${B.org.id}/events`, {
    body: { name: 'zz-sec match', slug: `zz-sec-match-${RUN}`, holes: 18, course_id: B.courseId, enabled_games: ['match_play'] },
  });
  ok(!!orgEv.scorer_token, 'organizer match event has no scorer link');
  const notFree = await call('POST', `/api/score/match/${orgEv.scorer_token}/round`, { body: { action: 'start' } });
  ok(notFree.status === 403, `round control on an organizer event -> ${notFree.status}`);
  const orgCtx = await call('GET', `/api/score/match/${orgEv.scorer_token}/context`);
  ok(orgCtx.data?.self_serve === false && orgCtx.data?.event?.status === 'draft', 'organizer event shows Free controls or went live');
  const paidCode = await call('POST', `/api/score/match/${orgEv.scorer_token}/group-code`);
  ok(paidCode.status === 403, `group code on an organizer event -> ${paidCode.status}`);
  await call('DELETE', `~/events/${orgEv.id}`);
  const junk = await call('POST', `/api/score/match/${encodeURIComponent("' OR '1'='1")}/round`, { body: { action: 'start' } });
  ok(junk.status === 404, `round control with junk token -> ${junk.status}`);

  // FL-52: group codes for every group plan. A Foursome scorer link makes a
  // code and Log in finds it; a Free group's code survives a move to Crew;
  // clearing a code makes it miss; another org's organizer can't clear it.
  {
    const cIp = { 'CF-Connecting-IP': `192.0.2.${Math.floor(Math.random() * 200) + 1}` };
    const mkGroup = async (tag, plan) => {
      const O = await must('POST', '~/orgs', { body: { name: `zz-sec code ${tag} ${RUN}`, slug: `zz-sec-code-${tag}-${RUN}` } });
      await must('PATCH', `~/orgs/${O.id}/season`, { body: { group_plan: plan, confirm_free: true } });
      const c = await must('POST', `~/orgs/${O.id}/courses`, { body: { name: `zz-sec code course ${tag} ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
      const E = await must('POST', `~/orgs/${O.id}/events`, { body: { name: `zz-sec code ${tag}`, slug: `zz-sec-code-ev-${tag}-${RUN}`, holes: 9, course_id: c.id || c.course?.id, enabled_games: ['match_play'] } });
      for (const n of ['zz-sec Ka', 'zz-sec Lu']) await must('POST', `~/events/${E.id}/teams`, { body: { team_name: n, players: [n] } });
      return { O, E };
    };
    const P = await mkGroup('four', 'foursome');
    const pCode = await call('POST', `/api/score/match/${P.E.scorer_token}/group-code`, { headers: cIp });
    ok(pCode.status === 201 && /^[a-z]+-[a-z]+-[a-z]+-[0-9]{2}$/.test(pCode.data?.group_code || ''), `FL-52 Foursome makes a group code -> ${pCode.status}`);
    const pLogin = await call('POST', '/api/public/group-login', { headers: cIp, body: { code: pCode.data?.group_code } });
    ok(pLogin.status === 200 && pLogin.data.scorer_url === `/match/${P.E.scorer_token}`, `FL-52 Foursome code logs in -> ${pLogin.status} ${JSON.stringify(pLogin.data).slice(0, 120)}`);

    const F = await mkGroup('free', 'group_free');
    const fCode = await call('POST', `/api/score/match/${F.E.scorer_token}/group-code`, { headers: cIp });
    ok(fCode.status === 201, `FL-52 Free makes a group code -> ${fCode.status}`);
    await must('PATCH', `~/orgs/${F.O.id}/season`, { body: { group_plan: 'crew' } });
    const fLogin = await call('POST', '/api/public/group-login', { headers: cIp, body: { code: fCode.data?.group_code } });
    ok(fLogin.status === 200 && fLogin.data.scorer_url === `/match/${F.E.scorer_token}`, `FL-52 Free code still works on Crew -> ${fLogin.status}`);

    const bClear = await call('POST', `~/orgs/${P.O.id}/group-code`, { as: ORG_B_USER, body: { action: 'clear' } });
    ok([401, 403, 404].includes(bClear.status), `FL-52 other org's organizer clears the code -> ${bClear.status}`);
    const stillIn = await call('POST', '/api/public/group-login', { headers: cIp, body: { code: pCode.data?.group_code } });
    ok(stillIn.status === 200, `FL-52 code survives the refused clear -> ${stillIn.status}`);
    const badAction = await call('POST', `~/orgs/${P.O.id}/group-code`, { body: { action: 'show' } });
    ok(badAction.status === 400 && !JSON.stringify(badAction.data).includes(pCode.data?.group_code), `FL-52 unknown clear action -> ${badAction.status}`);
    const clr = await call('POST', `~/orgs/${P.O.id}/group-code`, { body: { action: 'clear' } });
    ok(clr.status === 200 && clr.data?.ok === true && !JSON.stringify(clr.data).includes(pCode.data?.group_code), `FL-52 owner clears the code -> ${clr.status}`);
    const gone = await call('POST', '/api/public/group-login', { headers: cIp, body: { code: pCode.data?.group_code } });
    const madeUp = await call('POST', '/api/public/group-login', { headers: cIp, body: { code: 'maple-birdie-river-02' } });
    ok(gone.status === 404 && madeUp.status === 404 && gone.data?.error === madeUp.data?.error, `FL-52 cleared code misses like a made-up one -> ${gone.status}`);
    const fullClear = await call('POST', `~/orgs/${B.org.id}/group-code`, { body: { action: 'clear' } });
    ok(fullClear.status === 400, `FL-52 clear on a Full-access org -> ${fullClear.status}`);
    await call('DELETE', `~/events/${P.E.id}`);
    await call('DELETE', `~/events/${F.E.id}`);
  }

  // FL-18: Rematch for a paid group (Foursome) from its scorer link, from
  // an earlier round by slug, and from the admin with copy_teams.
  {
    const rmIp = { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` };
    const G = await must('POST', '~/orgs', { body: { name: `zz-sec rematch ${RUN}`, slug: `zz-sec-rm-${RUN}` } });
    await must('PATCH', `~/orgs/${G.id}/season`, { body: { group_plan: 'foursome' } });
    const gc = await must('POST', `~/orgs/${G.id}/courses`, { body: { name: `zz-sec rm course ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
    const gCourse = gc.id || gc.course?.id;
    const gEv = await must('POST', `~/orgs/${G.id}/events`, { body: { name: 'zz-sec rm round', slug: `zz-sec-rm-ev-${RUN}`, holes: 9, course_id: gCourse, enabled_games: ['match_play', 'skins'] } });
    const names = ['zz-sec Al', 'zz-sec Bo', 'zz-sec Cy'];
    for (const [i, n] of names.entries()) await must('POST', `~/events/${gEv.id}/teams`, { body: { team_name: n, players: [n], handicap_strokes: i } });
    const gTok = gEv.scorer_token;
    const gctx = await call('GET', `/api/score/match/${gTok}/context`);
    ok(gctx.data?.group_round === true && gctx.data?.self_serve === false && gctx.data?.plan?.id === 'foursome' && gctx.data?.plan?.rematch === true, `paid group context ${JSON.stringify(gctx.data?.plan)}`);
    const gStart = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'start' } });
    ok(gStart.status === 200 && gStart.data.status === 'live', `paid group start from scorer -> ${gStart.status}`);
    const gEarly = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'rematch' } });
    ok(gEarly.status === 409, `paid rematch before finish -> ${gEarly.status}`);
    const gTeams = (await call('GET', `/api/score/match/${gTok}/context`)).data.teams;
    const gHole = await call('POST', `/api/score/match/${gTok}/hole`, { body: { hole_number: 1, scores: gTeams.map((t) => ({ team_id: t.id, strokes: 4 })) } });
    ok(gHole.status === 200, `paid group hole -> ${gHole.status}`);
    // FL-33: hole 2 plays harder (5, 5, 6 on a par 4) than hole 1 (all 4s).
    const gHole2 = await call('POST', `/api/score/match/${gTok}/hole`, { body: { hole_number: 2, scores: gTeams.map((t, i) => ({ team_id: t.id, strokes: i === 2 ? 6 : 5 })) } });
    ok(gHole2.status === 200, `paid group hole 2 -> ${gHole2.status}`);
    const gLb = await call('GET', `/api/public/org/${G.slug}/event/${gEv.slug}/leaderboard?nocache=1&hs=${Date.now()}`);
    const hs = gLb.data?.hole_stats;
    ok(hs && hs.holes?.length === 2 && hs.holes[1].avg === 5.3 && hs.holes[1].vs_par === 1.3 && hs.holes[1].doubles === 1
      && hs.hardest?.hole === 2 && hs.easiest?.hole === 1, `leaderboard hole stats -> ${JSON.stringify(hs).slice(0, 240)}`);
    ok(!/team_id|team_name|access_token/.test(JSON.stringify(hs || {})), 'hole stats carry team ids or names');
    // FL-21: points tally on a paid group (Foursome, switch on by default).
    {
      const sp = `/api/score/match/${gTok}/stakes`;
      const sg = await call('GET', sp);
      ok(sg.status === 200 && sg.data?.settle_allowed === true && sg.data.games.join() === 'skins', `stakes GET ${JSON.stringify(sg.data)}`);
      const sKey = await call('PUT', sp, { body: { values: { nassau: 1 } } });
      ok(sKey.status === 400, `stakes for a game not played -> ${sKey.status}`);
      const sBig = await call('PUT', sp, { body: { values: { skins: 5000 } } });
      ok(sBig.status === 400, `stakes 5000 -> ${sBig.status}`);
      const sUnit = await call('PUT', sp, { body: { values: { skins: 1 }, unit: '<b>' } });
      ok(sUnit.status === 400, `stakes junk unit -> ${sUnit.status}`);
      const sXs = await call('PUT', sp, { headers: { Origin: 'https://evil.example' }, body: { values: { skins: 1 } } });
      ok(sXs.status === 403, `cross-site stakes -> ${sXs.status}`);
      const sOk = await call('PUT', sp, { body: { values: { skins: 1 }, unit: '$' } });
      ok(sOk.status === 200 && sOk.data?.values?.skins === 1 && sOk.data.unit === '$', `stakes save -> ${sOk.status} ${JSON.stringify(sOk.data)}`);
      const tctx = (await call('GET', `/api/score/match/${gTok}/context`)).data;
      const tl = tctx?.tally;
      ok(tl && tl.unit === '$' && tl.balances.length === 3 && tl.balances.reduce((a, b) => a + b.amount, 0) === 0 && tl.payments.length <= 2
        && /doesn't hold, collect or pay out money/.test(tl.disclaimer || ''), `scorer tally ${JSON.stringify(tl).slice(0, 240)}`);
      const atl = (await call('GET', `~/events/${gEv.id}/game-results`)).data?.tally;
      ok(atl && JSON.stringify(atl.balances) === JSON.stringify(tl.balances), `admin tally matches scorer ${JSON.stringify(atl).slice(0, 160)}`);
      const pub = JSON.stringify((await call('GET', `/api/public/org/${G.slug}/event/${gEv.slug}/leaderboard?nocache=1&st=${Date.now()}`)).data || {});
      ok(!/"tally"|"values"|"payments"|"unit"/.test(pub), 'public leaderboard carries the points tally');
      const adm = await call('POST', `~/events/${gEv.id}/bets`, { body: { action: 'set_values', values: { skins: 'lots' } } });
      ok(adm.status === 400, `admin set_values junk -> ${adm.status}`);
      // Organizer switches the tally off: scorer can't set values, context has none.
      await must('POST', `~/events/${gEv.id}/bets`, { body: { action: 'set_settle', enabled: false } });
      const sOff = await call('PUT', sp, { body: { values: { skins: 2 } } });
      ok(sOff.status === 403 && !sOff.data?.upgrade, `stakes with tally off -> ${sOff.status}`);
      ok(!(await call('GET', `/api/score/match/${gTok}/context`)).data?.tally, 'context has a tally while switched off');
      await must('POST', `~/events/${gEv.id}/bets`, { body: { action: 'set_settle', enabled: true } });
    }
    const gFin = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'finish' } });
    ok(gFin.status === 200 && gFin.data.status === 'completed', `paid group finish -> ${gFin.status}`);
    const gRe = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'rematch' } });
    ok(gRe.status === 201 && /^\/match\/[A-Za-z0-9]{32}$/.test(gRe.data?.scorer_url || '') && gRe.data.scorer_url !== `/match/${gTok}`, `paid rematch -> ${gRe.status} ${JSON.stringify(gRe.data).slice(0, 160)}`);
    const rmEvents = [gEv.id];
    if (gRe.status === 201) {
      const nTok = gRe.data.scorer_url.split('/').pop();
      const nctx = await call('GET', `/api/score/match/${nTok}/context`);
      rmEvents.push(nctx.data?.event?.id);
      ok(nctx.data?.event?.status === 'live' && nctx.data.teams.map((t) => t.team_name).sort().join() === names.join()
        && nctx.data.holes.length === 9 && nctx.data.event.enabled_games.includes('skins')
        && nctx.data.teams.find((t) => t.team_name === 'zz-sec Cy')?.handicap_strokes === 2
        && nctx.data.teams.every((t) => Object.keys(t.scores || {}).length === 0), `paid rematch context ${JSON.stringify(nctx.data).slice(0, 240)}`);
      ok(!JSON.stringify(nctx.data).includes('access_token') && !JSON.stringify(gRe.data).includes(gTok), 'paid rematch leaks tokens');
      ok(nctx.data?.bet_config?.values?.skins === 1 && nctx.data.bet_config.unit === '$', `rematch keeps tally values ${JSON.stringify(nctx.data?.bet_config)}`);
      // From the new round's link, rematch the earlier finished round by slug.
      const bySlug = await call('POST', `/api/score/match/${nTok}/round`, { headers: rmIp, body: { action: 'rematch', source_slug: gEv.slug } });
      ok(bySlug.status === 201 && bySlug.data.scorer_url, `rematch an earlier round by slug -> ${bySlug.status}`);
      if (bySlug.data?.scorer_url) rmEvents.push((await call('GET', `/api/score/match/${bySlug.data.scorer_url.split('/').pop()}/context`)).data?.event?.id);
      const cross = await call('POST', `/api/score/match/${nTok}/round`, { headers: rmIp, body: { action: 'rematch', source_slug: A.ev.slug } });
      ok(cross.status === 404, `rematch another group's round -> ${cross.status}`);
      const junkSlug = await call('POST', `/api/score/match/${nTok}/round`, { headers: rmIp, body: { action: 'rematch', source_slug: "x' OR '1'='1" } });
      ok(junkSlug.status === 404, `rematch junk slug -> ${junkSlug.status}`);
      const liveSrc = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'rematch', source_slug: nctx.data?.event && gRe.data.leaderboard_url.split('/').pop() } });
      ok(liveSrc.status === 409, `rematch a round still being played -> ${liveSrc.status}`);
    }
    // Season page: rounds carry slugs, never scorer links.
    await must('PATCH', `~/orgs/${G.id}/season`, { body: { season_tracking: true } });
    const gSeason = await call('GET', `/api/public/org/${G.slug}/season`);
    ok(gSeason.status === 200 && (gSeason.data?.rounds || []).some((r) => r.slug === gEv.slug) && !JSON.stringify(gSeason.data).includes(gTok) && !/scorer_token|access_token/.test(JSON.stringify(gSeason.data)), 'season page leaks scorer links');
    // FL-33: paid group season page has course stats for the course played.
    const cs = (gSeason.data?.course_stats || []).find((c) => c.course === `zz-sec rm course ${RUN}`);
    ok(Array.isArray(gSeason.data?.course_stats) && !gSeason.data.course_stats_locked && cs && cs.rounds >= 1 && cs.hardest?.hole === 2, `paid season course stats -> ${JSON.stringify(gSeason.data?.course_stats).slice(0, 240)}`);
    // Admin rematch: copy_teams brings teams with new links, never scores.
    const cl = await call('POST', `~/events/${gEv.id}/clone`, { body: { slug: `zz-sec-rm-cl-${RUN}`, copy_teams: true } });
    ok(cl.status === 201 && cl.data.teams_copied === 3, `admin rematch clone -> ${cl.status} ${JSON.stringify(cl.data).slice(0, 160)}`);
    if (cl.data?.id) {
      rmEvents.push(cl.data.id);
      const ce = await call('GET', `~/events/${cl.data.id}`);
      const oldTokens = new Set(gTeams.map((t) => t.access_token).filter(Boolean));
      const ct = ce.data?.teams || [];
      ok(ct.length === 3 && ct.map((t) => t.team_name).sort().join() === names.join() && ct.every((t) => t.access_token && !oldTokens.has(t.access_token)), `cloned teams ${JSON.stringify(ct).slice(0, 200)}`);
      const cScores = await call('GET', `/api/score/match/${cl.data.scorer_token}/context`);
      ok((cScores.data?.teams || []).every((t) => Object.keys(t.scores || {}).length === 0), 'clone copied scores');
    }
    const plain = await call('POST', `~/events/${gEv.id}/clone`, { body: { slug: `zz-sec-rm-pl-${RUN}` } });
    ok(plain.status === 201 && plain.data.teams_copied === 0, `plain clone copies no teams -> ${plain.data?.teams_copied}`);
    if (plain.data?.id) rmEvents.push(plain.data.id);
    // Over the player cap (owner went past it): rematch refused, not grown.
    await must('POST', `~/events/${gEv.id}/teams`, { body: { team_name: 'zz-sec Di', players: ['zz-sec Di', 'zz-sec Ed'] } });
    const over = await call('POST', `/api/score/match/${gTok}/round`, { headers: rmIp, body: { action: 'rematch' } });
    ok(over.status === 403 && over.data?.plan_limit === true && /up to 4 players/.test(over.data?.error || ''), `rematch over the player cap -> ${over.status} ${JSON.stringify(over.data).slice(0, 120)}`);
    // An organizer on Free can't copy teams from the admin.
    await setPlan('group_free');
    const freeClone = await call('POST', `~/events/${A.ev.id}/clone`, { as: ORG_A_USER, body: { slug: `zz-sec-free-cl-${RUN}`, copy_teams: true } });
    ok(freeClone.status === 403 && freeClone.data?.plan_limit, `organizer copy_teams on Free -> ${freeClone.status}`);
    if (freeClone.data?.id) await call('DELETE', `~/events/${freeClone.data.id}`);
    await setPlan('full');
    for (const id of rmEvents.filter(Boolean)) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }
  // FL-22: "Before you tee off" card data on the team and scorer links.
  {
    const dIp = { 'CF-Connecting-IP': `192.0.2.${Math.floor(Math.random() * 200)}` };
    // Outing team link: own team's people only, no other team's name or token.
    const other = await must('POST', `~/events/${A.ev.id}/teams`, { body: { team_name: `zz-sec other ${RUN}`, players: ['zz-sec Hidden'] } });
    const tctx = await call('GET', `/api/score/${A.team.access_token}/context`);
    const dof = tctx.data?.day_of;
    const tTxt = JSON.stringify(dof || {});
    ok(tctx.status === 200 && dof && dof.people[0] === 'P1' && dof.people.length === 2 && dof.course === `zz-sec course a ${RUN}` && dof.start_label === 'First tee',
      `team day_of ${tTxt.slice(0, 200)}`);
    ok(!tTxt.includes('zz-sec other') && !tTxt.includes('zz-sec Hidden') && !JSON.stringify(tctx.data).includes(other.access_token || 'no-token-xx'), 'team day_of shows another team');
    ok(!JSON.stringify(tctx.data).includes('roster_token') && !JSON.stringify(tctx.data.team).includes('access_token'), 'team context leaks token fields');
    // Admin start time: good, bad, clear.
    const st = await call('PATCH', `~/events/${A.ev.id}`, { body: { start_time: '8:10' } });
    ok(st.status === 200 && st.data?.event?.start_time === '08:10', `admin start_time -> ${st.status} ${JSON.stringify(st.data).slice(0, 120)}`);
    const stBad = await call('PATCH', `~/events/${A.ev.id}`, { body: { start_time: '25:99' } });
    ok(stBad.status === 400, `admin bad start_time -> ${stBad.status}`);
    const stInj = await call('PATCH', `~/events/${A.ev.id}`, { body: { start_time: "08:10'; DROP TABLE events;--" } });
    ok(stInj.status === 400, `admin junk start_time -> ${stInj.status}`);
    const tctx2 = await call('GET', `/api/score/${A.team.access_token}/context`);
    ok(tctx2.data?.day_of?.start_label === 'Tee time 8:10 AM' && tctx2.data.day_of.time === '08:10', `team day_of with time ${JSON.stringify(tctx2.data?.day_of).slice(0, 160)}`);
    const crossSt = await call('PATCH', `~/events/${A.ev.id}`, { as: ORG_B_USER, body: { start_time: '09:00' } });
    ok([401, 403, 404].includes(crossSt.status), `org B set org A start_time -> ${crossSt.status}`);
    await must('PATCH', `~/events/${A.ev.id}`, { body: { start_time: null } });
    if (other.id || other.team?.id) await call('DELETE', `~/events/${A.ev.id}/teams/${other.id || other.team.id}`);

    // Group scorer link: set_time while draft, refused once started.
    const G = await must('POST', '~/orgs', { body: { name: `zz-sec dayof ${RUN}`, slug: `zz-sec-do-${RUN}` } });
    await must('PATCH', `~/orgs/${G.id}/season`, { body: { group_plan: 'foursome' } });
    const gc = await must('POST', `~/orgs/${G.id}/courses`, { body: { name: `zz-sec do course ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
    const gEv = await must('POST', `~/orgs/${G.id}/events`, { body: { name: 'zz-sec do round', slug: `zz-sec-do-ev-${RUN}`, holes: 9, course_id: gc.id || gc.course?.id, enabled_games: ['match_play'], date: '2026-12-20' } });
    for (const n of ['zz-sec Di', 'zz-sec Ed']) await must('POST', `~/events/${gEv.id}/teams`, { body: { team_name: n, players: [n] } });
    const gTok = gEv.scorer_token;
    const set = await call('POST', `/api/score/match/${gTok}/round`, { headers: dIp, body: { action: 'set_time', start_time: '09:00' } });
    ok(set.status === 200 && set.data?.start_time === '09:00', `scorer set_time -> ${set.status} ${JSON.stringify(set.data).slice(0, 120)}`);
    const setBad = await call('POST', `/api/score/match/${gTok}/round`, { headers: dIp, body: { action: 'set_time', start_time: '9am' } });
    ok(setBad.status === 400, `scorer bad set_time -> ${setBad.status}`);
    const gctx = await call('GET', `/api/score/match/${gTok}/context`);
    const gd = gctx.data?.day_of;
    ok(gd && gd.time === '09:00' && gd.holes === 9 && gd.start_label === 'Tee time 9:00 AM' && JSON.stringify(gd.people) === JSON.stringify(['zz-sec Di', 'zz-sec Ed']),
      `scorer day_of ${JSON.stringify(gd).slice(0, 200)}`);
    await must('POST', `/api/score/match/${gTok}/round`, { headers: dIp, body: { action: 'start' } });
    const late = await call('POST', `/api/score/match/${gTok}/round`, { headers: dIp, body: { action: 'set_time', start_time: '10:00' } });
    ok(late.status === 409, `set_time after start -> ${late.status}`);
    const junkTok = await call('POST', `/api/score/match/zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/round`, { headers: dIp, body: { action: 'set_time', start_time: '10:00' } });
    ok(junkTok.status === 404, `set_time junk token -> ${junkTok.status}`);
    // An outing (non-group plan) scorer link can't set the time.
    if (A.ev.scorer_token) {
      const outing = await call('POST', `/api/score/match/${A.ev.scorer_token}/round`, { headers: dIp, body: { action: 'set_time', start_time: '10:00' } });
      ok(outing.status === 403, `outing scorer set_time -> ${outing.status}`);
    }
    await call('POST', `~/events/${gEv.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${gEv.id}`);
  }

  // One network: 3 new groups an hour.
  const limIp = { 'CF-Connecting-IP': `198.18.0.${Math.floor(Math.random() * 200)}` };
  const limStatuses = [];
  const limitEvents = [];
  for (let i = 0; i < 4; i++) {
    const r = await call('POST', '/api/public/start-round', { headers: limIp, body: { player1: `zz-sec L${i}`, player2: 'zz-sec M', group: `zz-sec limit ${RUN}` } });
    limStatuses.push(r.status);
    if (r.data?.scorer_url) {
      const c = await call('GET', `/api/score/match/${r.data.scorer_url.split('/').pop()}/context`);
      if (c.data?.event?.id) limitEvents.push(c.data.event.id);
    }
  }
  ok(limStatuses.slice(0, 3).every((s) => s === 201) && limStatuses[3] === 429, `free start rate limit statuses ${limStatuses}`);
  for (const id of [...freeEventIds, ...limitEvents].filter(Boolean)) {
    await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${id}`);
  }

  // FL-6: roster fill-in links. Organizer makes a link for a team missing
  // names; the captain fills names only; the link closes once scoring starts.
  {
    const rIp = { 'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 200)}` };
    // Its own event in org A: one seed team with one player plus two empty
    // teams (an empty team counts as one entry for plan limits).
    const RE = await must('POST', `~/orgs/${A.org.id}/events`, {
      body: { name: 'zz-sec roster', slug: `zz-sec-roster-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play'] },
    });
    const seedT = await must('POST', `~/events/${RE.id}/teams`, { body: { team_name: `zz-sec roster seed ${RUN}`, players: ['zz-sec Solo'] } });
    const r1 = await must('POST', `~/events/${RE.id}/teams`, { body: { team_name: `zz-sec roster one ${RUN}` } });
    const r2 = await must('POST', `~/events/${RE.id}/teams`, { body: { team_name: `zz-sec roster two ${RUN}` } });
    const r1id = r1.id || r1.team?.id;
    const r2id = r2.id || r2.team?.id;
    const bulk = await call('POST', `~/events/${RE.id}/roster-links`, { as: ORG_A_USER });
    const l1 = (bulk.data?.links || []).find((l) => l.team_id === r1id);
    const l2 = (bulk.data?.links || []).find((l) => l.team_id === r2id);
    ok(bulk.status === 200 && l1 && l2 && !(bulk.data.links || []).some((l) => l.team_id === seedT.id), `roster links bulk -> ${bulk.status} ${JSON.stringify(bulk.data).slice(0, 200)}`);
    const crossMake = await call('POST', `~/events/${RE.id}/teams/${r1id}/roster-link`, { as: ORG_B_USER });
    ok([401, 403, 404].includes(crossMake.status), `org B made a roster link for org A -> ${crossMake.status}`);
    const wrongEv = await call('POST', `~/events/${B.ev.id}/teams/${r1id}/roster-link`);
    ok(wrongEv.status === 404, `roster link through another event -> ${wrongEv.status}`);
    if (l1 && l2) {
      const g = await call('GET', `/api/public/roster/${l1.roster_token}`, { headers: rIp });
      const gTxt = JSON.stringify(g.data);
      ok(g.status === 200 && g.data.team_name === r1.team_name && g.data.slots === 2 && g.data.names.length === 0
        && !gTxt.includes(r1id) && !gTxt.includes(RE.id) && !gTxt.includes(l1.roster_token) && !/access_token|team_id|event_id/.test(gTxt),
        `roster GET -> ${g.status} ${gTxt.slice(0, 200)}`);
      ok(/no-store/.test(g.headers.get('cache-control') || ''), 'roster GET is cacheable');
      const bad = await call('GET', `/api/public/roster/zzzzzzzzzzzzzzzzzzzzzzzz`, { headers: rIp });
      const junk = await call('GET', `/api/public/roster/${encodeURIComponent("' OR '1'='1")}`, { headers: rIp });
      ok(bad.status === 404 && junk.status === 404 && bad.data?.error === junk.data?.error, `roster unknown token -> ${bad.status} ${junk.status}`);
      const xs = await call('PUT', `/api/public/roster/${l1.roster_token}`, { headers: { ...rIp, Origin: 'https://evil.example' }, body: { names: ['X'] } });
      ok(xs.status === 403, `cross-site roster PUT -> ${xs.status}`);
      const tooMany = await call('PUT', `/api/public/roster/${l1.roster_token}`, { headers: rIp, body: { names: ['A', 'B', 'C'] } });
      ok(tooMany.status === 400, `3 names into 2 slots -> ${tooMany.status}`);
      const tooLong = await call('PUT', `/api/public/roster/${l1.roster_token}`, { headers: rIp, body: { names: ['x'.repeat(61)] } });
      ok(tooLong.status === 400, `61-char roster name -> ${tooLong.status}`);
      await setPlan('foursome');
      const put = await call('PUT', `/api/public/roster/${l1.roster_token}`, { headers: rIp, body: { names: [' zz-sec Ann\u0007 ', 'zz-sec Bob'] } });
      ok(put.status === 200 && JSON.stringify(put.data.names) === JSON.stringify(['zz-sec Ann', 'zz-sec Bob']), `roster PUT -> ${put.status} ${JSON.stringify(put.data).slice(0, 160)}`);
      const over = await call('PUT', `/api/public/roster/${l2.roster_token}`, { headers: rIp, body: { names: ['zz-sec Cal', 'zz-sec Dee'] } });
      ok(over.status === 403, `roster PUT past the plan player limit -> ${over.status} ${JSON.stringify(over.data).slice(0, 120)}`);
      await setPlan('full');
      const ev = await must('GET', `~/events/${RE.id}`, {});
      const saved = (ev.teams || []).find((t) => t.id === r1id);
      ok(saved && saved.players.join() === 'zz-sec Ann,zz-sec Bob' && saved.access_token !== l1.roster_token, `roster names in admin ${JSON.stringify(saved?.players)}`);
      const scoreCtx = await call('GET', `/api/score/${l1.roster_token}/context`);
      ok(scoreCtx.status === 404, `roster token opened scoring -> ${scoreCtx.status}`);
      // New link: old one dies.
      const nl = await must('POST', `~/events/${RE.id}/teams/${r2id}/roster-link`, {});
      ok(nl.roster_token && nl.roster_token !== l2.roster_token, 'new roster link same as old');
      ok((await call('GET', `/api/public/roster/${l2.roster_token}`, { headers: rIp })).status === 404, 'old roster link still works');
      ok((await call('GET', `/api/public/roster/${nl.roster_token}`, { headers: rIp })).status === 200, 'new roster link does not work');
      const off = await call('DELETE', `~/events/${RE.id}/teams/${r2id}/roster-link`);
      ok(off.status === 200 && (await call('GET', `/api/public/roster/${nl.roster_token}`, { headers: rIp })).status === 404, 'turned-off roster link still works');
      // Closes once the team has a score.
      const live = await call('POST', `~/events/${RE.id}/status`, { body: { status: 'live' } });
      if (live.status === 200 && saved?.access_token) {
        const sc = await call('POST', `/api/score/${saved.access_token}/hole`, { body: { hole_number: 1, strokes: 4 } });
        ok(sc.status === 200, `score on roster team -> ${sc.status}`);
        const after = await call('PUT', `/api/public/roster/${l1.roster_token}`, { headers: rIp, body: { names: ['zz-sec Mid', 'Round'] } });
        ok(after.status === 404, `roster PUT after a score -> ${after.status}`);
        await call('POST', `~/events/${RE.id}/status`, { body: { status: 'draft' } });
      } else {
        ok(false, `could not set event live for roster close check -> ${live.status} ${JSON.stringify(live.data).slice(0, 120)}`);
      }
      // Per-network limit: 20 saves an hour.
      const limIp2 = { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` };
      const ln = await must('POST', `~/events/${RE.id}/teams/${r2id}/roster-link`, {});
      const sts = [];
      for (let i = 0; i < 21; i++) sts.push((await call('PUT', `/api/public/roster/${ln.roster_token}`, { headers: limIp2, body: { names: ['zz-sec Lim'] } })).status);
      ok(sts.slice(0, 20).every((x) => x === 200) && sts[20] === 429, `roster PUT rate limit ${sts.join(',')}`);
    }
    // Free groups get no roster links.
    await setPlan('group_free');
    const freeMk = await call('POST', `~/events/${RE.id}/teams/${r1id}/roster-link`, { as: ORG_A_USER });
    ok(freeMk.status === 403, `roster link on a Free plan -> ${freeMk.status}`);
    await setPlan('full');
    await call('POST', `~/events/${RE.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${RE.id}`);
  }

  // FL-26: skins ties carry over or not. Organizer A makes a skins event with
  // carry over off; a tie then a win pays 1 skin, and turning carry over back
  // on pays 2. A non-boolean is refused; org B can't change it.
  {
    const bad = await call('POST', `~/orgs/${A.org.id}/events`, { as: ORG_A_USER, body: { name: 'zz-sec skins bad', slug: `zz-sec-skins-bad-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play', 'skins'], skins_carryover: 'no' } });
    ok(bad.status === 400, `event create with skins_carryover "no" -> ${bad.status}`);
    const SK = await must('POST', `~/orgs/${A.org.id}/events`, { as: ORG_A_USER, body: { name: 'zz-sec skins', slug: `zz-sec-skins-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play', 'skins'], skins_carryover: false } });
    ok(SK.skins_carryover === false, `event create reply skins_carryover ${SK.skins_carryover}`);
    const sa = await must('POST', `~/events/${SK.id}/teams`, { as: ORG_A_USER, body: { team_name: 'zz-sec skins A', players: ['P1'] } });
    const sb = await must('POST', `~/events/${SK.id}/teams`, { as: ORG_A_USER, body: { team_name: 'zz-sec skins B', players: ['P2'] } });
    await must('POST', `~/events/${SK.id}/status`, { as: ORG_A_USER, body: { status: 'live' } });
    for (const [tok, strokes] of [[sa.access_token, [4, 3]], [sb.access_token, [4, 4]]]) {
      for (let h = 0; h < strokes.length; h++) await must('POST', `/api/score/${tok}/hole`, { body: { hole_number: h + 1, strokes: strokes[h] } });
    }
    const skinsOf = async () => {
      const g = await call('GET', `~/events/${SK.id}/game-results`, { as: ORG_A_USER });
      return { won: (g.data?.results?.skins || []).find((r) => r.team_name === 'zz-sec skins A')?.skins_won, cfg: g.data?.bet_config };
    };
    const off = await skinsOf();
    ok(off.won === 1 && off.cfg?.skins_carryover === false, `carry over off: A has ${off.won} skins ${JSON.stringify(off.cfg)}`);
    const tctx = await call('GET', `/api/score/${sa.access_token}/context`);
    ok(tctx.data?.event?.skins_carryover === false, `team context skins_carryover ${tctx.data?.event?.skins_carryover}`);
    const lb = await call('GET', `/api/public/org/${A.org.slug}/event/${SK.slug}/leaderboard?nocache=1&fresh=${RUN}`);
    ok(lb.data?.event?.skins_carryover === false && !JSON.stringify(lb.data).includes('skins_detail'), `leaderboard skins_carryover ${lb.data?.event?.skins_carryover}`);
    const junk = await call('POST', `~/events/${SK.id}/game-settings`, { as: ORG_A_USER, body: { enabled_games: ['stroke_play', 'skins'], scoring_mode: 'distributed', skins_carryover: 'yes' } });
    ok(junk.status === 400, `game settings skins_carryover "yes" -> ${junk.status}`);
    const cross = await call('POST', `~/events/${SK.id}/game-settings`, { as: ORG_B_USER, body: { enabled_games: ['stroke_play', 'skins'], scoring_mode: 'distributed', skins_carryover: true } });
    ok([401, 403, 404].includes(cross.status), `org B changed org A's skins rule -> ${cross.status}`);
    ok((await skinsOf()).won === 1, 'org B call changed the skins result');
    const on = await call('POST', `~/events/${SK.id}/game-settings`, { as: ORG_A_USER, body: { enabled_games: ['stroke_play', 'skins'], scoring_mode: 'distributed', skins_carryover: true } });
    ok(on.status === 200 && on.data?.skins_carryover === true, `game settings carry over on -> ${on.status}`);
    const back = await skinsOf();
    ok(back.won === 2 && back.cfg?.skins_carryover === undefined, `carry over on: A has ${back.won} skins ${JSON.stringify(back.cfg)}`);
    await call('POST', `~/events/${SK.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${SK.id}`);
  }

  // FL-32: sponsor exposure counts. Empty 204 every time; counted only for
  // live/finished events on a sponsor plan; nothing about the device stored.
  {
    await setPlan('full');
    const vIp = { 'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 200)}` };
    const beacon = (body, headers = {}) => call('POST', '/api/public/view', { headers: { ...vIp, ...headers }, body });
    const views = async () => (await must('GET', `~/events/${A.ev.id}/views`, { as: ORG_A_USER }));
    const lbCount = async () => (await views()).totals?.leaderboard;
    const vb = { org: A.org.slug, event: A.ev.slug, page: 'leaderboard' };
    await call('POST', `~/events/${A.ev.id}/status`, { body: { status: 'draft' } });
    const draft = await beacon(vb);
    ok(draft.status === 204 && draft.data === '', `view beacon on draft -> ${draft.status}`);
    ok((await lbCount()) === 0, 'draft event counted a page open');
    const live = await call('POST', `~/events/${A.ev.id}/status`, { body: { status: 'live' } });
    ok(live.status === 200, `set event live for view counts -> ${live.status}`);
    for (let i = 0; i < 3; i++) {
      const r = await beacon(vb);
      ok(r.status === 204 && r.data === '' && /no-store/.test(r.headers.get('cache-control') || ''), `view beacon -> ${r.status} ${r.headers.get('cache-control')}`);
    }
    ok((await lbCount()) === 3, `3 leaderboard opens counted -> ${await lbCount()}`);
    await beacon({ ...vb, page: 'tv' });
    await beacon({ ...vb, page: 'scoring' });
    const v = await views();
    ok(v.switched_on === true && v.counted === true && v.totals.tv === 1 && v.totals.scoring === 1 && v.totals.all === 5, `view totals ${JSON.stringify(v.totals)}`);
    ok(Array.isArray(v.perSponsor) && v.perSponsor.length >= 1 && v.perSponsor[0].opens === 4, `per-sponsor opens ${JSON.stringify(v.perSponsor?.[0])}`);
    ok(Array.isArray(v.byDay) && v.byDay.length === 1, `views by day ${JSON.stringify(v.byDay)}`);
    // Junk, unknown and other-site posts: same empty 204, nothing written.
    for (const [label, body, headers] of [
      ['bad page', { ...vb, page: 'results' }], ['unknown event', { ...vb, event: 'zz-nope' }],
      ['unknown org', { ...vb, org: 'zz-nope-org' }], ['not a slug', { ...vb, org: 'A B' }],
      ['other site', vb, { Origin: 'https://evil.example' }], ['no body', undefined],
    ]) {
      const r = await beacon(body, headers);
      ok(r.status === 204 && r.data === '', `view beacon ${label} -> ${r.status}`);
    }
    ok((await views()).totals.all === 5, 'junk view beacons were counted');
    // Plans without sponsors are not counted.
    await setPlan('foursome');
    await beacon(vb);
    await setPlan('full');
    ok((await lbCount()) === 3, 'plan without sponsors counted a page open');
    // Hidden board: leaderboard/TV not counted, team scoring still is.
    await call('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: false } });
    await beacon(vb);
    ok((await lbCount()) === 3, 'hidden board counted a leaderboard open');
    await beacon({ ...vb, page: 'scoring' });
    ok((await views()).totals.scoring === 2, 'hidden board stopped team scoring counts');
    await call('POST', `~/events/${A.ev.id}/leaderboard-visibility`, { body: { visible: true } });
    // Per-network limit: 120 per 10 minutes, then quietly not counted.
    const limIp = { 'CF-Connecting-IP': `198.18.0.${Math.floor(Math.random() * 200)}` };
    const before = await lbCount();
    for (let i = 0; i < 125; i++) await call('POST', '/api/public/view', { headers: limIp, body: vb });
    const after = await lbCount();
    ok(after - before === 120, `view network limit counted ${after - before} of 125`);
    // Organizer B can't read A's counts (also covered by the route sweep).
    const bRead = await call('GET', `~/events/${A.ev.id}/views`, { as: ORG_B_USER });
    ok([401, 403, 404].includes(bRead.status), `organizer B read A's view counts -> ${bRead.status}`);
    await call('POST', `~/events/${A.ev.id}/status`, { body: { status: 'draft' } });
  }

  // FL-19. Free rounds keep their data 72 hours. A live Free round carries
  // its end time; a paid board carries none. The admin list is owner only.
  // Then the round is backdated in the local database (wrangler d1 execute
  // --local, same state as `wrangler pages dev`; skip with E2E_LOCAL_D1=0):
  // every public read and score write answers 410 { expired }, the season
  // table drops it, and a paid event of the same age still loads.
  {
    const ip19 = { 'CF-Connecting-IP': `192.0.2.${Math.floor(Math.random() * 200)}` };
    const fr = await call('POST', '/api/public/start-round', { headers: ip19, body: { player1: 'zz-sec Ann', player2: 'zz-sec Bo', holes: 9, group: `zz-sec fl19 ${RUN}` } });
    ok(fr.status === 201, `FL-19 free start -> ${fr.status}`);
    if (fr.status === 201) {
      const tok = fr.data.scorer_url.split('/').pop();
      const lbPath = `/api/public${fr.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard`;
      const seasonPath = `/api/public${fr.data.season_url.replace('/o/', '/org/')}`;
      const hrs = (iso) => (Date.parse(iso) - Date.now()) / 3600000;
      const c1 = await call('GET', `/api/score/match/${tok}/context`);
      ok(c1.status === 200 && hrs(c1.data.free_expires_at) > 71.5 && hrs(c1.data.free_expires_at) <= 72.01, `FL-19 scorer end time ${c1.data?.free_expires_at}`);
      const l1 = await call('GET', lbPath);
      ok(l1.status === 200 && hrs(l1.data.event?.free_expires_at) > 71.5, `FL-19 board end time ${l1.data?.event?.free_expires_at}`);
      const teamId = c1.data.teams?.[0]?.id;
      const save = await call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 1, scores: [{ team_id: teamId, strokes: 4 }] } });
      ok(save.status === 200, `FL-19 free score save -> ${save.status}`);
      const paidLb = await call('GET', `/api/public/org/${A.org.slug}/event/${A.ev.slug}/leaderboard`);
      ok(paidLb.status === 200 && paidLb.data.event?.free_expires_at == null, `FL-19 paid board has no end time ${paidLb.status}`);
      const adm = await call('GET', '~/free-retention');
      ok(adm.status === 200 && adm.data.ttl_hours === 72 && Array.isArray(adm.data.rounds), `FL-19 admin list -> ${adm.status}`);
      ok(!JSON.stringify(adm.data).includes('zz-sec Ann'), 'FL-19 admin list carries player names');
      for (const who of [ORG_A_USER, ORG_B_USER, STRANGER]) {
        const r = await call('GET', '~/free-retention', { as: who });
        const w = await call('POST', '~/free-retention', { as: who, body: {} });
        ok([401, 403, 404].includes(r.status) && [401, 403, 404].includes(w.status), `FL-19 admin list as ${who} -> ${r.status}/${w.status}`);
      }

      const local = process.env.E2E_LOCAL_D1 !== '0';
      const old = '2026-01-01T00:00:00.000Z';
      const sql = `UPDATE events SET created_at = '${old}' WHERE scorer_token = '${tok}' OR id = '${A.ev.id}';`
        + ` UPDATE hole_scores SET updated_at = '${old}' WHERE team_id IN (SELECT id FROM teams WHERE event_id IN (SELECT id FROM events WHERE scorer_token = '${tok}' OR id = '${A.ev.id}'));`;
      const ran = local ? spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--command', sql], { encoding: 'utf8' }) : null;
      if (!ran || ran.status !== 0) {
        console.log(`FL-19: backdating skipped (${ran ? (ran.stderr || '').slice(0, 200) : 'E2E_LOCAL_D1=0'})`);
      } else {
        const gone = (r) => r.status === 410 && r.data?.expired === true;
        // The board is edge-cached for 5 s by path; nocache=1 reads fresh locally.
        const l2 = await call('GET', `${lbPath}?nocache=1&fresh=${Date.now()}`);
        ok(gone(l2), `FL-19 expired board -> ${l2.status}`);
        const c2 = await call('GET', `/api/score/match/${tok}/context`);
        ok(gone(c2), `FL-19 expired scorer -> ${c2.status}`);
        const w2 = await call('POST', `/api/score/match/${tok}/hole`, { body: { hole_number: 2, scores: [{ team_id: teamId, strokes: 5 }] } });
        ok(gone(w2), `FL-19 expired score write -> ${w2.status}`);
        const r2 = await call('POST', `/api/score/match/${tok}/round`, { body: { action: 'finish' } });
        ok(gone(r2), `FL-19 expired finish -> ${r2.status}`);
        const s2 = await call('GET', `${lbPath.replace('/leaderboard', '/sponsors')}`);
        ok(gone(s2) || s2.status === 404, `FL-19 expired sponsors -> ${s2.status}`);
        const ss = await call('GET', seasonPath);
        ok(gone(ss) || (ss.status === 200 && !(ss.data.rounds || []).some((x) => x.slug === fr.data.leaderboard_url.split('/').pop())), `FL-19 season hides it -> ${ss.status}`);
        const p2 = await call('GET', `/api/public/org/${A.org.slug}/event/${A.ev.slug}/leaderboard`);
        ok(p2.status === 200, `FL-19 paid event of the same age -> ${p2.status}`);
      }
    }
  }

  // FL-36. An open upgrade request holds the 72-hour delete. A new Free
  // round asks to upgrade: its scorer and board carry free_held_until and no
  // end time, the admin list shows the group as held (no names), and once
  // backdated past 72 hours the round still loads (not 410).
  {
    const ip36 = { 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` };
    const fr = await call('POST', '/api/public/start-round', { headers: ip36, body: { player1: 'zz-sec Cy', player2: 'zz-sec Di', holes: 9, group: `zz-sec fl36 ${RUN}` } });
    ok(fr.status === 201, `FL-36 free start -> ${fr.status}`);
    if (fr.status === 201) {
      const tok = fr.data.scorer_url.split('/').pop();
      const slug36 = fr.data.season_url.split('/')[2];
      const lbPath = `/api/public${fr.data.leaderboard_url.replace('/o/', '/org/').replace('/e/', '/event/')}/leaderboard`;
      const up = await call('POST', `/api/public/org/${slug36}/upgrade-request`, { headers: ip36, body: { plan: 'foursome', name: 'zz-sec Cy', email: 'zz-sec-cy@example.com', scorer_token: tok } });
      ok(up.status === 201, `FL-36 upgrade request -> ${up.status}`);
      const days = (iso) => (Date.parse(iso) - Date.now()) / 86400000;
      const c1 = await call('GET', `/api/score/match/${tok}/context`);
      ok(c1.status === 200 && c1.data.free_expires_at == null && days(c1.data.free_held_until) > 13.9 && days(c1.data.free_held_until) <= 14.01, `FL-36 scorer held ${c1.data?.free_held_until} / ${c1.data?.free_expires_at}`);
      const l1 = await call('GET', `${lbPath}?nocache=1&fresh=${Date.now()}`);
      ok(l1.status === 200 && l1.data.event?.free_held_until && l1.data.event?.free_expires_at == null, `FL-36 board held ${l1.data?.event?.free_held_until}`);
      const ss = await call('GET', `/api/public/org/${slug36}/season`);
      ok(ss.status === 200 && !!ss.data.free_held_until, `FL-36 season held -> ${ss.status}`);
      const adm = await call('GET', '~/free-retention');
      ok(adm.status === 200 && (adm.data.held || []).some((h) => h.group === slug36), 'FL-36 admin lists the group as held');
      ok(!JSON.stringify(adm.data.held || []).includes('zz-sec Cy'), 'FL-36 admin held list carries player names');
      const old = '2026-01-01T00:00:00.000Z';
      const sql = `UPDATE events SET created_at = '${old}' WHERE scorer_token = '${tok}';`;
      const ran = process.env.E2E_LOCAL_D1 !== '0' ? spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--command', sql], { encoding: 'utf8' }) : null;
      if (!ran || ran.status !== 0) {
        console.log(`FL-36: backdating skipped (${ran ? (ran.stderr || '').slice(0, 200) : 'E2E_LOCAL_D1=0'})`);
      } else {
        const c2 = await call('GET', `/api/score/match/${tok}/context`);
        ok(c2.status === 200 && !!c2.data.free_held_until, `FL-36 held round past 72 hours still loads -> ${c2.status}`);
        const l2 = await call('GET', `${lbPath}?nocache=1&fresh=${Date.now()}`);
        ok(l2.status === 200, `FL-36 held board past 72 hours -> ${l2.status}`);
        const adm2 = await call('GET', '~/free-retention');
        ok(!(adm2.data.rounds || []).some((r) => r.group === slug36), 'FL-36 held round is not on the clear list');
      }
    }
  }

  // FL-51: more than one league table per course. Two leagues and an
  // outing in one org; each league's public table shows only its rounds.
  {
    const L = await must('POST', '~/orgs', { body: { name: `zz-sec leagues ${RUN}`, slug: `zz-sec-lg-${RUN}` } });
    const lc = await must('POST', `~/orgs/${L.id}/courses`, { body: { name: `zz-sec lg course ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
    const lCourse = lc.id || lc.course?.id;
    const tue = await must('POST', `~/orgs/${L.id}/season`, { body: { name: 'zz-sec Tuesday', picked_only: true } });
    const wed = await must('POST', `~/orgs/${L.id}/season`, { body: { name: 'zz-sec Wednesday', picked_only: true } });
    ok(tue.picked_only === 1 && wed.picked_only === 1, `FL-51 leagues saved ${JSON.stringify(tue).slice(0, 120)}`);
    const plainS = await must('POST', `~/orgs/${L.id}/season`, { body: { name: 'zz-sec Year' } });
    const today = new Date().toISOString().slice(0, 10);
    const lgEvents = [];
    const makeRound = async (tag, players, season_id) => {
      const ev = await must('POST', `~/orgs/${L.id}/events`, {
        body: { name: `zz-sec ${tag}`, slug: `zz-sec-lg-${tag}`, date: today, holes: 9, course_id: lCourse, enabled_games: ['stroke_play'], scoring_mode: 'single', ...(season_id ? { season_id } : {}) },
      });
      lgEvents.push(ev.id);
      const teams = [];
      for (const p of players) teams.push(await must('POST', `~/events/${ev.id}/teams`, { body: { team_name: p, players: [p] } }));
      await must('POST', `~/events/${ev.id}/status`, { body: { status: 'live' } });
      await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: 1, scores: teams.map((t, i) => ({ team_id: t.id, strokes: 4 + i })) } });
      await must('POST', `~/events/${ev.id}/status`, { body: { status: 'completed' } });
      return ev;
    };
    const evT = await makeRound('tue', ['TueAl', 'TueBo'], tue.id);
    const evW = await makeRound('wed', ['WedDi', 'WedEve'], null);
    const setW = await call('PATCH', `~/orgs/${L.id}/season-rounds`, { body: { event_id: evW.id, season_id: wed.id } });
    ok(setW.status === 200 && setW.data?.season_id === wed.id, `FL-51 put round in a league -> ${setW.status}`);
    await makeRound('outing', ['OutFay', 'OutGus'], null);

    const names = (r) => (r.data?.standings || []).map((p) => p.name).sort().join(',');
    const pub = (sid) => call('GET', `/api/public/org/${L.slug}/season?season=${encodeURIComponent(sid)}`);
    const pT = await pub(tue.id);
    ok(pT.status === 200 && names(pT) === 'TueAl,TueBo' && pT.data?.season?.league === true, `FL-51 Tuesday table -> ${pT.status} ${names(pT)}`);
    const pW = await pub(wed.id);
    ok(names(pW) === 'WedDi,WedEve', `FL-51 Wednesday table -> ${names(pW)}`);
    const pY = await pub(plainS.id);
    ok(names(pY) === 'OutFay,OutGus', `FL-51 date season leaves league rounds out -> ${names(pY)}`);
    const pA = await pub('all');
    ok((pA.data?.standings || []).length === 6, `FL-51 all time counts every round -> ${(pA.data?.standings || []).length}`);
    ok((pT.data?.seasons || []).filter((x) => x.league).length === 2, 'FL-51 public chips mark the leagues');
    ok(!(pT.data?.seasons || []).find((x) => x.id === plainS.id)?.league, 'FL-51 date season marked as a league');

    // Another org's league is not found; another org's round is not found.
    const xLeague = await call('PATCH', `~/orgs/${B.org.id}/season-rounds`, { body: { event_id: B.ev.id, season_id: tue.id } });
    ok(xLeague.status === 404, `FL-51 other org's league -> ${xLeague.status}`);
    const xEvent = await call('POST', `~/orgs/${B.org.id}/events`, { body: { name: 'zz-sec x', slug: `zz-sec-lg-x-${RUN}`, holes: 18, course_id: B.courseId, enabled_games: ['stroke_play'], season_id: tue.id } });
    ok(xEvent.status === 404, `FL-51 new event in another org's league -> ${xEvent.status}`);
    const xB = await call('PATCH', `~/orgs/${L.id}/season-rounds`, { as: ORG_B_USER, body: { event_id: evT.id, season_id: null } });
    ok([401, 403, 404].includes(xB.status), `FL-51 organizer B clears org L's league -> ${xB.status}`);
    // Plain season ids are not leagues.
    const notLeague = await call('PATCH', `~/orgs/${L.id}/season-rounds`, { body: { event_id: evT.id, season_id: plainS.id } });
    ok(notLeague.status === 404, `FL-51 date season as a league -> ${notLeague.status}`);

    // Plan gate: Foursome can't make a league; League can.
    await setPlan('foursome');
    const lock4 = await call('POST', `~/orgs/${A.org.id}/season`, { as: ORG_A_USER, body: { name: 'zz-sec lg4', picked_only: true } });
    ok(lock4.status === 403 && lock4.data?.plan_limit === true, `FL-51 Foursome league -> ${lock4.status}`);
    await setPlan('league');
    const okL = await call('POST', `~/orgs/${A.org.id}/season`, { as: ORG_A_USER, body: { name: 'zz-sec lgL', picked_only: true } });
    ok(okL.status === 201, `FL-51 League plan league -> ${okL.status}`);
    if (okL.data?.id) await call('DELETE', `~/orgs/${A.org.id}/seasons/${okL.data.id}`);
    await setPlan('full');

    // A copy of a league round stays in the league.
    const cl = await call('POST', `~/events/${evT.id}/clone`, { body: { slug: `zz-sec-lg-cl-${RUN}` } });
    const clId = cl.data?.id;
    if (clId) lgEvents.push(clId);
    const clEv = clId ? await call('GET', `~/events/${clId}`) : null;
    const clSeason = clEv?.data?.season_id ?? clEv?.data?.event?.season_id;
    ok(cl.status === 201 && clSeason === tue.id, `FL-51 clone keeps the league -> ${cl.status} ${clSeason}`);

    // Deleting a league frees its rounds; scores stay.
    await must('DELETE', `~/orgs/${L.id}/seasons/${wed.id}`);
    const view = await must('GET', `~/orgs/${L.id}/season?season=${plainS.id}`);
    const wRow = (view.rounds || []).find((r) => r.event_id === evW.id);
    ok(wRow && wRow.season_id === null, `FL-51 deleted league frees its rounds ${JSON.stringify(wRow || {}).slice(0, 120)}`);
    const pY2 = await pub(plainS.id);
    ok(names(pY2) === 'OutFay,OutGus,WedDi,WedEve', `FL-51 freed rounds join the date season -> ${names(pY2)}`);

    for (const id of lgEvents) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }

  // FL-50: a 40-player league round split into groups, each with its own
  // scorer link that sees and scores only its own players.
  {
    const G = await must('POST', '~/orgs', { body: { name: `zz-sec groups ${RUN}`, slug: `zz-sec-pg-${RUN}` } });
    await must('PATCH', `~/orgs/${G.id}/season`, { body: { group_plan: 'league', season_tracking: true } });
    const gc = await must('POST', `~/orgs/${G.id}/courses`, { body: { name: `zz-sec pg course ${RUN}`, holes: HOLES.slice(0, 9), pars: HOLES.slice(0, 9).map((h) => h.par), force_new: true } });
    const gCourse = gc.id || gc.course?.id;
    const pgEvents = [];
    const newRound = async (tag, games, orgId = G.id, courseId = gCourse) => {
      const ev = await must('POST', `~/orgs/${orgId}/events`, {
        body: { name: `zz-sec ${tag}`, slug: `zz-sec-pg-${tag}-${RUN}`, holes: 9, course_id: courseId, enabled_games: games, scoring_mode: 'single' },
      });
      pgEvents.push(ev.id);
      return ev;
    };
    const ev = await newRound('league', ['stroke_play', 'skins']);
    const bulk = await must('POST', `~/events/${ev.id}/teams/bulk`, { body: { rows: Array.from({ length: 40 }, (_, i) => `zz-sec G${String(i).padStart(2, '0')}`).join('\n') } });
    ok((bulk.created || []).length === 40, `FL-50 40 players -> ${(bulk.created || []).length}`);
    await must('POST', `~/events/${ev.id}/status`, { body: { status: 'live' } });

    const split = await call('POST', `~/events/${ev.id}/play-groups`, { body: { mode: 'auto', size: 4 } });
    ok(split.status === 201 && split.data.groups?.length === 10 && split.data.groups.every((g) => g.team_ids.length === 4), `FL-50 split 40 -> ${split.status} ${split.data.groups?.length}`);
    const groups = split.data.groups || [];
    const tok = (g) => (g?.scorer_url || '').split('/').pop();
    const g1 = groups[0], g2 = groups[1];
    const gCtx = await call('GET', `/api/score/match/${tok(g1)}/context`);
    ok(gCtx.status === 200 && gCtx.data.teams?.length === 4 && gCtx.data.group?.label === g1?.label && !gCtx.data.groups, `FL-50 group link shows 4 -> ${gCtx.status} ${gCtx.data.teams?.length}`);
    ok(!JSON.stringify(gCtx.data).includes(tok(g2)) && !JSON.stringify(gCtx.data).includes(ev.scorer_token), 'FL-50 group link leaks another link');
    const mCtx = await call('GET', `/api/score/match/${ev.scorer_token}/context`);
    ok(mCtx.data.teams?.length === 40 && mCtx.data.groups?.length === 10, `FL-50 main link sees 40 and the group links -> ${mCtx.data.teams?.length} ${mCtx.data.groups?.length}`);
    const own = await call('POST', `/api/score/match/${tok(g1)}/hole`, { body: { hole_number: 1, scores: g1.team_ids.map((id) => ({ team_id: id, strokes: 4 })) } });
    ok(own.status === 200, `FL-50 group saves its own hole -> ${own.status} ${JSON.stringify(own.data).slice(0, 120)}`);
    const other = await call('POST', `/api/score/match/${tok(g1)}/hole`, { body: { hole_number: 1, scores: [{ team_id: g2.team_ids[0], strokes: 3 }] } });
    ok(other.status === 400 && /your group/.test(other.data?.error || ''), `FL-50 other group's player -> ${other.status}`);
    for (const [route, method] of [['round', 'POST'], ['stakes', 'GET'], ['press', 'POST'], ['wolf', 'POST'], ['bbb', 'POST'], ['your-hole', 'POST'], ['group-code', 'POST']]) {
      const r = await call(method, `/api/score/match/${tok(g1)}/${route}`, method === 'GET' ? {} : { body: { action: 'finish', team_id: g1.team_ids[0], wolf_team_id: g1.team_ids[0], game_type: 'skins', hole_number: 1, player_index: 0 } });
      ok(r.status === 403, `FL-50 group link ${route} -> ${r.status}`);
    }
    // Everyone else scores hole 1 on the main link; the board is one round of 40.
    await must('POST', `/api/score/match/${ev.scorer_token}/hole`, { body: { hole_number: 1, scores: groups.slice(1).flatMap((g) => g.team_ids).map((id, i) => ({ team_id: id, strokes: 3 + (i % 3) })) } });
    const board = await call('GET', `/api/public/org/${G.slug}/event/${ev.slug}/leaderboard`);
    ok(board.status === 200 && (board.data.teams || []).length === 40, `FL-50 leaderboard shows 40 -> ${board.status} ${(board.data.teams || []).length}`);

    // A new link for one group: the old one stops, the others keep working.
    const regen = await call('POST', `~/events/${ev.id}/play-groups/${g1.id}/regen`);
    ok(regen.status === 200 && tok(regen.data) && tok(regen.data) !== tok(g1), `FL-50 new group link -> ${regen.status}`);
    ok((await call('GET', `/api/score/match/${tok(g1)}/context`)).status === 404, 'FL-50 old group link still works');
    ok((await call('GET', `/api/score/match/${tok(regen.data)}/context`)).status === 200, 'FL-50 new group link fails');
    ok((await call('GET', `/api/score/match/${tok(g2)}/context`)).status === 200, 'FL-50 other group lost its link');
    // Moving a player keeps each named group's link.
    const assignments = groups.flatMap((g) => g.team_ids.map((id) => ({ team_id: id, label: g.label })));
    assignments[0].label = g2.label;
    const moved = await call('POST', `~/events/${ev.id}/play-groups`, { body: { assignments } });
    ok(moved.status === 201 && moved.data.groups.find((g) => g.label === g2.label)?.team_ids.length === 5, `FL-50 move a player -> ${moved.status}`);
    ok((await call('GET', `/api/score/match/${tok(g2)}/context`)).data?.teams?.length === 5, 'FL-50 moved player missing from new group or link changed');
    const xOrg = await call('POST', `~/events/${ev.id}/play-groups`, { as: ORG_B_USER, body: { mode: 'auto' } });
    ok([401, 403, 404].includes(xOrg.status), `FL-50 organizer B splits org G's round -> ${xOrg.status}`);

    // The main link finishes; the season counts one round of 40.
    const fin = await call('POST', `/api/score/match/${ev.scorer_token}/round`, { body: { action: 'finish' } });
    ok(fin.status === 200, `FL-50 main link finish -> ${fin.status} ${JSON.stringify(fin.data).slice(0, 120)}`);
    const season = await call('GET', `/api/public/org/${G.slug}/season?season=all`);
    const round = (season.data?.rounds || []).find((r) => r.event_id === ev.id);
    ok(round && round.field === 40, `FL-50 season counts one round of 40 -> ${round?.field}`);
    const late = await call('POST', `~/events/${ev.id}/play-groups`, { body: { mode: 'auto' } });
    ok(late.status === 409, `FL-50 finished round refused -> ${late.status}`);

    // Games that need one card are refused; outings (a link per team) too.
    const wolf = await newRound('wolf', ['stroke_play', 'wolf']);
    await must('POST', `~/events/${wolf.id}/teams/bulk`, { body: { rows: 'zz-sec W1\nzz-sec W2\nzz-sec W3' } });
    const wolfSplit = await call('POST', `~/events/${wolf.id}/play-groups`, { body: { mode: 'auto', size: 2 } });
    ok(wolfSplit.status === 409 && /Wolf/.test(wolfSplit.data?.error || ''), `FL-50 wolf round -> ${wolfSplit.status}`);
    const outing = await call('POST', `~/events/${A.ev.id}/play-groups`, { body: { mode: 'auto' } });
    ok(outing.status === 409, `FL-50 outing (distributed) -> ${outing.status}`);
    // Plan: Foursome can't split; Crew can.
    await setPlan('foursome');
    const fRound = await newRound('four', ['stroke_play'], A.org.id, A.courseId);
    await must('POST', `~/events/${fRound.id}/teams/bulk`, { body: { rows: 'zz-sec F1\nzz-sec F2' } });
    const four = await call('POST', `~/events/${fRound.id}/play-groups`, { as: ORG_A_USER, body: { mode: 'auto', size: 2 } });
    ok(four.status === 403 && four.data?.plan_limit === true, `FL-50 Foursome split -> ${four.status}`);
    await setPlan('crew');
    const crew = await call('POST', `~/events/${fRound.id}/play-groups`, { as: ORG_A_USER, body: { mode: 'auto', size: 2 } });
    ok(crew.status === 201, `FL-50 Crew split -> ${crew.status} ${JSON.stringify(crew.data).slice(0, 120)}`);
    await setPlan('full');

    const lastTok = tok(moved.data.groups[1]);
    for (const id of pgEvents) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
    ok((await call('GET', `/api/score/match/${lastTok}/context`)).status === 404, 'FL-50 group link outlived its deleted round');
  }

  // FL-57: outing formats only on outing plans. Organizer A on League.
  {
    const setPlanA = (id) => must('PATCH', `~/orgs/${A.org.id}/season`, { body: { group_plan: id, confirm_free: true } });
    const asA = { as: ORG_A_USER };
    const made = [];
    const create = (tag, extra, who = asA) => call('POST', `~/orgs/${A.org.id}/events`, {
      ...who, body: { name: `zz-sec fmt ${tag}`, slug: `zz-sec-fmt-${tag}-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play'], ...extra },
    });
    const keep = (r) => { const id = r.data?.id || r.data?.event?.id; if (id) made.push(id); return id; };
    await setPlanA('league');
    const scr = await create('scr', { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' });
    ok(scr.status === 403 && scr.data?.plan_limit === true && scr.data?.book_plan === 'outing' && scr.data?.group_plan === true
      && /Outing plan, \$299/.test(scr.data?.error || '') && /League/.test(scr.data?.error || ''), `FL-57 League charity scramble -> ${scr.status} ${JSON.stringify(scr.data).slice(0, 160)}`);
    keep(scr);
    const tex = await create('tex', { format_preset: 'texas_scramble', team_size: 2, start_type: 'standard' });
    ok(tex.status === 403, `FL-57 League Texas scramble -> ${tex.status}`);
    keep(tex);
    const gun = await create('gun', { format_preset: 'custom', team_size: 2, start_type: 'shotgun' });
    ok(gun.status === 403 && gun.data?.book_plan === 'outing', `FL-57 League shotgun -> ${gun.status}`);
    keep(gun);
    const big = await create('big', { format_preset: 'custom', team_size: 4 });
    ok(big.status === 403, `FL-57 League teams of 4 -> ${big.status}`);
    keep(big);
    const bb = await create('bb', { format_preset: 'best_ball', team_size: 2, balls_counted: 1 });
    ok(bb.status === 201, `FL-57 League 2-person best ball -> ${bb.status} ${JSON.stringify(bb.data).slice(0, 120)}`);
    const bbId = keep(bb);
    // Private game (Chris, Dec 21): Jeff Martin is his family game. A
    // customer can't pick it by preset or game, can't add it later, never
    // sees it listed, and the refusal never names it.
    const jm = await create('jm', { format_preset: 'jeff_martin', team_size: 4, enabled_games: ['jeff_martin'] });
    ok(jm.status === 403 && !/jeff|martin/i.test(JSON.stringify(jm.data)), `private game: League Jeff Martin preset -> ${jm.status} ${JSON.stringify(jm.data).slice(0, 120)}`);
    keep(jm);
    const jmg = await create('jmg', { format_preset: 'custom', team_size: 2, enabled_games: ['jeff_martin'] });
    ok(jmg.status === 403, `private game: League Jeff Martin game, no preset -> ${jmg.status}`);
    keep(jmg);
    const jmp = await create('jmp', { format_preset: 'jeff_martin', team_size: 2, enabled_games: ['stroke_play'] });
    ok(jmp.status === 403, `private game: Jeff Martin preset under stroke play -> ${jmp.status}`);
    keep(jmp);
    const fmts = await call('GET', '~/formats?games=stroke_play', asA);
    ok(fmts.status === 200 && !/jeff|martin/i.test(JSON.stringify(fmts.data)), `private game: organizer's game list hides it -> ${fmts.status}`);
    const ownFmts = await call('GET', '~/formats');
    ok(ownFmts.status === 200 && (ownFmts.data?.presets || []).some((p) => p.id === 'jeff_martin'), `private game: owner still has it -> ${ownFmts.status}`);
    if (bb.data?.id) {
      const add = await call('POST', `~/events/${bb.data.id}/game-settings`, { ...asA, body: { enabled_games: ['jeff_martin'] } });
      ok(add.status === 403, `private game: organizer adds it in game settings -> ${add.status}`);
    }
    if (bbId) {
      const pair = await call('POST', `~/events/${bbId}/teams`, { ...asA, body: { team_name: 'zz-sec pair', players: ['Pa', 'Pb'] } });
      ok(pair.status === 201, `FL-57 League pair added -> ${pair.status}`);
      const trio = await call('POST', `~/events/${bbId}/teams`, { ...asA, body: { team_name: 'zz-sec trio', players: ['Ta', 'Tb', 'Tc'] } });
      ok(trio.status === 403 && trio.data?.book_plan === 'outing', `FL-57 League team of 3 -> ${trio.status}`);
      if (pair.data?.id) {
        const grow = await call('PATCH', `~/events/${bbId}/teams/${pair.data.id}`, { ...asA, body: { players: ['Pa', 'Pb', 'Pc'] } });
        ok(grow.status === 403, `FL-57 League pair grown to 3 -> ${grow.status}`);
      }
    }
    // A scramble the owner set up keeps working for the organizer (only a
    // change counts); a clone of it follows the rule.
    const old = await create('old', { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' }, {});
    ok(old.status === 201, `FL-57 owner sets up a scramble on League -> ${old.status}`);
    const oldId = keep(old);
    if (oldId) {
      const t4 = await must('POST', `~/events/${oldId}/teams`, { body: { team_name: 'zz-sec four', players: ['F1', 'F2', 'F3', 'F4'] } });
      const ren = await call('PATCH', `~/events/${oldId}/teams/${t4.id}`, { ...asA, body: { players: ['F1', 'F2', 'F3', 'F5'] } });
      ok(ren.status === 200, `FL-57 grandfathered team name fix -> ${ren.status}`);
      const evEdit = await call('PATCH', `~/events/${oldId}`, { ...asA, body: { name: 'zz-sec fmt old renamed' } });
      ok(evEdit.status === 200, `FL-57 grandfathered event edit -> ${evEdit.status}`);
      const live = await call('POST', `~/events/${oldId}/status`, { ...asA, body: { status: 'live' } });
      ok(live.status === 200, `FL-57 grandfathered scramble goes live -> ${live.status} ${JSON.stringify(live.data).slice(0, 120)}`);
      const sc = await call('POST', `/api/score/${t4.access_token}/hole`, { body: { hole_number: 1, strokes: 4 } });
      ok(sc.status === 200, `FL-57 grandfathered scramble scores -> ${sc.status} ${JSON.stringify(sc.data).slice(0, 120)}`);
      const cl = await call('POST', `~/events/${oldId}/clone`, { ...asA, body: { name: 'zz-sec fmt clone', slug: `zz-sec-fmt-clone-${RUN}` } });
      ok(cl.status === 403 && cl.data?.book_plan === 'outing', `FL-57 League clone of a scramble -> ${cl.status}`);
      keep(cl);
      const ownerClone = await call('POST', `~/events/${oldId}/clone`, { body: { name: 'zz-sec fmt oclone', slug: `zz-sec-fmt-oclone-${RUN}` } });
      ok([200, 201].includes(ownerClone.status), `FL-57 owner clone of a scramble -> ${ownerClone.status}`);
      keep(ownerClone);
    }
    // Free: no round 2.
    if (bbId) {
      await setPlanA('group_free');
      const r2 = await call('POST', `~/events/${bbId}/rounds`, { ...asA, body: {} });
      ok(r2.status === 403 && r2.data?.upgrade === 'foursome', `FL-57 Free round 2 -> ${r2.status} ${JSON.stringify(r2.data).slice(0, 120)}`);
      await setPlanA('league');
      const r2l = await call('POST', `~/events/${bbId}/rounds`, { ...asA, body: {} });
      ok([200, 201].includes(r2l.status), `FL-57 League round 2 -> ${r2l.status} ${JSON.stringify(r2l.data).slice(0, 120)}`);
      keep(r2l);
    }
    // An outing plan runs a charity scramble.
    await setPlanA('course_season');
    const cs = await create('cs', { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' });
    ok(cs.status === 201, `FL-57 Course Season charity scramble -> ${cs.status} ${JSON.stringify(cs.data).slice(0, 120)}`);
    keep(cs);
    await setPlanA('full');
    for (const id of made.reverse()) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }

  // FL-60: a team's own starting hole is a shotgun start (Outing plans).
  // Organizer A on League with a normal-start round.
  {
    const setPlanA = (id) => must('PATCH', `~/orgs/${A.org.id}/season`, { body: { group_plan: id, confirm_free: true } });
    const asA = { as: ORG_A_USER };
    const made = [];
    const mk = async (tag, extra = {}) => {
      const r = await must('POST', `~/orgs/${A.org.id}/events`, { body: { name: `zz-sec sh ${tag}`, slug: `zz-sec-sh-${tag}-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play'], ...extra } });
      const id = r.id || r.event?.id; if (id) made.push(id); return id;
    };
    await setPlanA('league');
    const evId = await mk('lg', { format_preset: 'best_ball', team_size: 2, balls_counted: 1 });
    const t = await must('POST', `~/events/${evId}/teams`, { body: { team_name: 'zz-sec sh1', players: ['S1', 'S2'] } });
    const p7 = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: 7 } });
    ok(p7.status === 403 && p7.data?.plan_limit === true && p7.data?.book_plan === 'outing' && /shotgun start/.test(p7.data?.error || '') && /Split the round into groups/.test(p7.data?.error || ''), `FL-60 League starting hole 7 -> ${p7.status} ${JSON.stringify(p7.data).slice(0, 160)}`);
    const p1 = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: 1 } });
    ok(p1.status === 200, `FL-60 League starting hole 1 -> ${p1.status}`);
    const pc = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: null } });
    ok(pc.status === 200, `FL-60 League clear starting hole -> ${pc.status}`);
    const own = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { body: { starting_hole: 7 } });
    ok(own.status === 200, `FL-60 owner sets hole 7 on League -> ${own.status}`);
    const same = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: 7 } });
    ok(same.status === 200, `FL-60 League keeps the saved hole -> ${same.status}`);
    const add = await call('POST', `~/events/${evId}/teams`, { ...asA, body: { team_name: 'zz-sec sh2', players: ['S3', 'S4'], starting_hole: 10 } });
    ok(add.status === 403 && add.data?.book_plan === 'outing', `FL-60 League add team on hole 10 -> ${add.status}`);
    const before = (await must('GET', `~/events/${evId}/teams`)).length;
    const bulk = await call('POST', `~/events/${evId}/teams/bulk`, { ...asA, body: { rows: 'zz-sec sh3, Al, Bo, 7\nzz-sec sh4, Cy, Di' } });
    ok(bulk.status === 403 && /Remove the hole numbers/.test(bulk.data?.error || ''), `FL-60 League bulk with holes -> ${bulk.status} ${JSON.stringify(bulk.data).slice(0, 160)}`);
    const after = (await must('GET', `~/events/${evId}/teams`)).length;
    ok(after === before, `FL-60 refused bulk added nothing -> ${before} then ${after}`);
    const imp = await call('POST', `~/events/${evId}/teams/import`, { ...asA, body: { teams: [{ team_name: 'zz-sec sh5', players: ['E1'], starting_hole: 5 }] } });
    ok(imp.status === 403 && /Leave the starting hole column empty/.test(imp.data?.error || ''), `FL-60 League import with a hole -> ${imp.status} ${JSON.stringify(imp.data).slice(0, 120)}`);
    // Foursome hears about Crew.
    await setPlanA('foursome');
    const f7 = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: 9 } });
    ok(f7.status === 403 && f7.data?.upgrade === 'crew' && !/Split the round/.test(f7.data?.error || ''), `FL-60 Foursome starting hole -> ${f7.status} ${JSON.stringify(f7.data).slice(0, 160)}`);
    // Clone with teams on League: a hole the plan wouldn't allow is dropped.
    await setPlanA('league');
    await must('POST', `~/events/${evId}/status`, { body: { status: 'completed' } }).catch(() => null);
    const cl = await call('POST', `~/events/${evId}/clone`, { ...asA, body: { name: 'zz-sec sh clone', slug: `zz-sec-sh-clone-${RUN}`, copy_teams: true } });
    const clId = cl.data?.id || cl.data?.event?.id || cl.data?.event_id;
    if (clId) made.push(clId);
    if ([200, 201].includes(cl.status) && clId) {
      const ct = await must('GET', `~/events/${clId}/teams`);
      ok(ct.length > 0 && ct.every((x) => x.starting_hole == null), `FL-60 League clone drops starting holes -> ${JSON.stringify(ct.map((x) => x.starting_hole))}`);
    } else {
      ok(false, `FL-60 League clone with teams -> ${cl.status} ${JSON.stringify(cl.data).slice(0, 160)}`);
    }
    // League round split into play groups keeps starting holes.
    const gId = await mk('grp', { scoring_mode: 'single' });
    await must('POST', `~/events/${gId}/teams/bulk`, { body: { rows: 'zz-sec G1\nzz-sec G2\nzz-sec G3\nzz-sec G4' } });
    const split = await call('POST', `~/events/${gId}/play-groups`, { ...asA, body: { mode: 'auto', size: 2 } });
    ok(split.status === 201, `FL-60 League split into groups -> ${split.status} ${JSON.stringify(split.data).slice(0, 120)}`);
    const gt = await must('GET', `~/events/${gId}/teams`);
    if (gt[0]) {
      const g10 = await call('PATCH', `~/events/${gId}/teams/${gt[0].id}/starting-hole`, { ...asA, body: { starting_hole: 10 } });
      ok(g10.status === 200, `FL-60 League with groups hole 10 -> ${g10.status} ${JSON.stringify(g10.data).slice(0, 120)}`);
    }
    // An outing plan sets any hole.
    await setPlanA('outing');
    const o7 = await call('PATCH', `~/events/${evId}/teams/${t.id}/starting-hole`, { ...asA, body: { starting_hole: 12 } });
    ok(o7.status === 200, `FL-60 Outing starting hole 12 -> ${o7.status}`);
    await setPlanA('full');
    for (const id of made.reverse()) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }

  // FL-58: every gate offers the plan that unlocks it. Organizer A.
  {
    const setPlanA = (id) => must('PATCH', `~/orgs/${A.org.id}/season`, { body: { group_plan: id, confirm_free: true } });
    const asA = { as: ORG_A_USER };
    const made = [];
    const mk = async (tag, who = {}) => {
      const r = await call('POST', `~/orgs/${A.org.id}/events`, { ...who, body: { name: `zz-sec up ${tag}`, slug: `zz-sec-up-${tag}-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play'], format_preset: 'best_ball', team_size: 2, balls_counted: 1 } });
      const id = r.data?.id || r.data?.event?.id; if (id) made.push(id); return { r, id };
    };
    // League adds a sponsor: book an Outing.
    await setPlanA('league');
    const { id: lgId } = await mk('lg');
    if (lgId) {
      const sp = await call('POST', `~/events/${lgId}/sponsors`, { ...asA, body: { name: 'zz-sec sp', logo_url: 'https://example.com/zz.png', hole_number: 1 } });
      ok(sp.status === 403 && sp.data?.book_plan === 'outing' && /Outing plan/.test(sp.data?.error || '') && !/Full access/.test(sp.data?.error || ''), `FL-58 League sponsor -> ${sp.status} ${JSON.stringify(sp.data).slice(0, 160)}`);
    }
    // Foursome goes past 4 players: ask for Crew.
    await setPlanA('foursome');
    if (lgId) {
      await call('POST', `~/events/${lgId}/teams`, { ...asA, body: { team_name: 'zz-sec up1', players: ['U1', 'U2'] } });
      await call('POST', `~/events/${lgId}/teams`, { ...asA, body: { team_name: 'zz-sec up2', players: ['U3', 'U4'] } });
      const over = await call('POST', `~/events/${lgId}/teams`, { ...asA, body: { team_name: 'zz-sec up3', players: ['U5', 'U6'] } });
      ok(over.status === 403 && over.data?.upgrade === 'crew' && over.data?.current_plan === 'foursome', `FL-58 Foursome 5th player -> ${over.status} ${JSON.stringify(over.data).slice(0, 160)}`);
    }
    // The organizer asks to move up from the admin; org B can't for A.
    const upBody = { plan: 'crew', name: 'zz-sec mover', email: `zz-sec-mover-${RUN}@example.com`, note: 'zz-sec' };
    const upB = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { as: ORG_B_USER, body: upBody });
    ok([401, 403, 404].includes(upB.status), `FL-58 org B move-up request for A -> ${upB.status}`);
    const upLow = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { ...asA, body: { ...upBody, plan: 'foursome' } });
    ok(upLow.status === 400, `FL-58 move up to the same plan -> ${upLow.status}`);
    const upX = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { ...asA, headers: { Origin: 'https://evil.example' }, body: upBody });
    ok(upX.status === 403, `FL-58 cross-site move-up request -> ${upX.status}`);
    const upA = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { ...asA, body: upBody });
    ok(upA.status === 201, `FL-58 organizer move-up request -> ${upA.status} ${JSON.stringify(upA.data).slice(0, 120)}`);
    const leads58 = await must('GET', '~/leads', {});
    const lead58 = (Array.isArray(leads58) ? leads58 : leads58.leads || []).find((l) => l.email === upBody.email);
    ok(lead58 && lead58.source === 'admin_upgrade' && lead58.package === 'Group: Crew', `FL-58 move-up lead ${JSON.stringify(lead58).slice(0, 200)}`);
    if (lead58?.id) {
      const appr = await call('POST', `~/leads/${lead58.id}/approve`, { body: {} });
      ok(appr.status === 409, `FL-58 move-up lead can't be approved as a new customer -> ${appr.status}`);
      await call('DELETE', '~/leads', { body: { id: lead58.id } });
    }
    // League is the top of the ladder; a Full org has no group ladder.
    await setPlanA('league');
    const top = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { ...asA, body: { ...upBody, plan: 'league' } });
    ok(top.status === 400, `FL-58 League move-up request -> ${top.status}`);
    // Outing at its one event: the Course Season line comes with the note.
    await setPlanA('outing');
    await mk('o1'); await mk('o2');
    const { r: third } = await mk('o3', asA);
    ok(third.status === 403 && third.data?.season_link === true && third.data?.book_plan === 'outing', `FL-58 Outing over its limit -> ${third.status} ${JSON.stringify(third.data).slice(0, 160)}`);
    await setPlanA('full');
    const full = await call('POST', `~/orgs/${A.org.id}/upgrade-request`, { ...asA, body: upBody });
    ok(full.status === 400, `FL-58 Full org move-up request -> ${full.status}`);
    for (const id of made.reverse()) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }

  // Triple check (Chris, Dec 21): no group plan (Free, Foursome, Crew,
  // League, Trip pass) can run an outing or an outing-only feature. Org A's
  // organizer, one plan at a time, straight at the API.
  {
    const setPlanA = (id) => must('PATCH', `~/orgs/${A.org.id}/season`, { body: { group_plan: id, confirm_free: true } });
    const asA = { as: ORG_A_USER };
    const made = [];
    const keep = (r) => { const id = r?.data?.id || r?.data?.event?.id; if (id) made.push(id); return id; };
    const create = (tag, extra, who = asA) => call('POST', `~/orgs/${A.org.id}/events`, {
      ...who, body: { name: `zz-sec tc ${tag}`, slug: `zz-sec-tc-${tag}-${RUN}`, holes: 18, course_id: A.courseId, enabled_games: ['stroke_play'], ...extra },
    });
    const CAPS = { group_free: 4, foursome: 4, crew: 16, league: null, trip: 24 };
    const BRANDING = { group_free: false, foursome: false, crew: true, league: true, trip: false };
    const OUTING_CREATES = [
      ['scr', { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' }],
      ['scr2', { format_preset: 'charity_scramble', team_size: 2, start_type: 'standard' }],
      ['tex', { format_preset: 'texas_scramble', team_size: 2 }],
      ['sha', { format_preset: 'shamble', team_size: 2 }],
      ['gun', { format_preset: 'custom', team_size: 2, start_type: 'shotgun' }],
      ['t3', { format_preset: 'custom', team_size: 3 }],
      ['t4', { format_preset: 'custom', team_size: 4 }],
      ['t8', { format_preset: 'custom', team_size: 8 }],
    ];
    for (const plan of ['group_free', 'foursome', 'crew', 'league', 'trip']) {
      await setPlanA(plan);
      const trip = plan === 'trip';
      const tag = plan.replace('_', '');
      const say = (what, r) => `triple check ${plan}: ${what} -> ${r.status} ${JSON.stringify(r.data).slice(0, 100)}`;
      // A pairs round the owner sets up (it also uses up the Trip pass's one event).
      const base = await create(`${tag}-base`, { format_preset: 'best_ball', team_size: 2, balls_counted: 1 }, {});
      const baseId = keep(base);
      ok(base.status === 201, say('owner pairs round', base));
      if (!baseId) continue;

      // 1. Outing formats on a new event.
      if (!trip) {
        for (const [k, extra] of OUTING_CREATES) {
          const r = await create(`${tag}-${k}`, extra); keep(r);
          ok(r.status === 403 && r.data?.plan_limit === true, say(`create ${k}`, r));
        }
      } else {
        // Trip pass: scrambles of up to 4 are part of the pass (FL-69); a
        // second event and teams of 5+ are not.
        const second = await create(`${tag}-2nd`, { format_preset: 'best_ball', team_size: 2, balls_counted: 1 }); keep(second);
        ok(second.status === 403 && second.data?.plan_limit === true, say('second event', second));
        const t5 = await create(`${tag}-t5`, { format_preset: 'custom', team_size: 5 }); keep(t5);
        ok(t5.status === 403, say('teams of 5', t5));
      }

      // 2. Teams of 3+ on the pairs round.
      const pair = await call('POST', `~/events/${baseId}/teams`, { ...asA, body: { team_name: `zz-sec tc ${tag} p`, players: [`${tag}A`, `${tag}B`] } });
      ok(pair.status === 201, say('pair', pair));
      let players = 2;
      const trio = await call('POST', `~/events/${baseId}/teams`, { ...asA, body: { team_name: `zz-sec tc ${tag} t`, players: [`${tag}C`, `${tag}D`, `${tag}E`] } });
      if (trip) { ok(trio.status === 201, say('trip team of 3', trio)); if (trio.status === 201) players += 3; }
      else ok(trio.status === 403 && trio.data?.plan_limit === true, say('team of 3', trio));
      const five = await call('POST', `~/events/${baseId}/teams`, { ...asA, body: { team_name: `zz-sec tc ${tag} f`, players: ['F1', 'F2', 'F3', 'F4', 'F5'].map((x) => tag + x) } });
      ok(five.status === 403, say('team of 5', five));
      if (pair.data?.id) {
        const grow = await call('PATCH', `~/events/${baseId}/teams/${pair.data.id}`, { ...asA, body: { players: [`${tag}A`, `${tag}B`, `${tag}G`, `${tag}H`, `${tag}I`] } });
        ok(grow.status === 403, say('pair grown to 5', grow));
        if (!trip) {
          const grow3 = await call('PATCH', `~/events/${baseId}/teams/${pair.data.id}`, { ...asA, body: { players: [`${tag}A`, `${tag}B`, `${tag}G`] } });
          ok(grow3.status === 403, say('pair grown to 3', grow3));
        }
        const bulk3 = await call('POST', `~/events/${baseId}/teams/bulk`, { ...asA, body: { rows: `zz-sec tc ${tag} b, ${tag}K, ${tag}L, ${tag}M, ${tag}N, ${tag}O` } });
        ok(bulk3.status === 403, say('bulk team of 5', bulk3));
        // 3. Shotgun by the back door: a team's own starting hole.
        const hole = await call('PATCH', `~/events/${baseId}/teams/${pair.data.id}/starting-hole`, { ...asA, body: { starting_hole: 10 } });
        // FL-88: a Trip pass is sold with shotgun starts, so it may.
        if (trip) ok(hole.status === 200, say('starting hole 10', hole));
        else ok(hole.status === 403 && hole.data?.plan_limit === true, say('starting hole 10', hole));
      }

      // 4. Sponsors (Outing plans only).
      const sp = await call('POST', `~/events/${baseId}/sponsors`, { ...asA, body: { logo_url: 'https://example.com/zz.png' } });
      ok(sp.status === 403 && sp.data?.plan_limit === true, say('sponsor logo', sp));

      // 5. Branding follows the plan on every route that saves it.
      const brand = { primary_color: '#123456' };
      const gsB = await call('POST', `~/events/${baseId}/game-settings`, { ...asA, body: { enabled_games: ['stroke_play'], branding_overrides: brand } });
      const edB = await call('PATCH', `~/events/${baseId}`, { ...asA, body: { branding_overrides: brand } });
      if (BRANDING[plan]) { ok(gsB.status === 200 && edB.status === 200, say(`branding allowed (${gsB.status}/${edB.status})`, gsB)); }
      else { ok(gsB.status === 403 && edB.status === 403, say(`branding refused (${gsB.status}/${edB.status})`, gsB)); }

      // 6. The private game can't be added later.
      const jm = await call('POST', `~/events/${baseId}/game-settings`, { ...asA, body: { enabled_games: ['jeff_martin'] } });
      ok(jm.status === 403, say('private game in settings', jm));

      // 7. More players than the plan covers.
      if (CAPS[plan] != null) {
        let refusedAt = null;
        for (let i = 0; i < 14 && refusedAt == null; i++) {
          const r = await call('POST', `~/events/${baseId}/teams`, { ...asA, body: { team_name: `zz-sec tc ${tag} c${i}`, players: [`${tag}c${i}a`, `${tag}c${i}b`] } });
          if (r.status === 201) players += 2; else refusedAt = r;
        }
        ok(refusedAt?.status === 403 && players <= CAPS[plan], `triple check ${plan}: player cap ${CAPS[plan]} held at ${players} -> ${refusedAt?.status}`);
      }

      // 8. Free: no second round. 9. A clone of an owner-made scramble.
      if (plan === 'group_free') {
        const r2 = await call('POST', `~/events/${baseId}/rounds`, { ...asA, body: {} });
        ok(r2.status === 403, say('round 2', r2));
      }
      if (!trip) {
        const scr = await create(`${tag}-oscr`, { format_preset: 'charity_scramble', team_size: 4, start_type: 'shotgun' }, {});
        const scrId = keep(scr);
        if (scrId) {
          const cl = await call('POST', `~/events/${scrId}/clone`, { ...asA, body: { slug: `zz-sec-tc-${tag}-cl-${RUN}` } });
          keep(cl);
          ok(cl.status === 403, say('clone of a scramble', cl));
        }
      }
    }
    await setPlanA('full');
    for (const id of made.reverse()) {
      await call('POST', `~/events/${id}/status`, { body: { status: 'draft' } });
      await call('DELETE', `~/events/${id}`);
    }
  }

  // Clean up only what this run made.
  if (memberA?.id) await call('DELETE', `~/members/${memberA.id}`);
  const all = await must('GET', '~/members', {});
  for (const m of (Array.isArray(all) ? all : all.members || [])) if (m.email?.startsWith('zz-sec-')) await call('DELETE', `~/members/${m.id}`);
  for (const S of [A, B]) {
    await call('POST', `~/events/${S.ev.id}/status`, { body: { status: 'draft' } });
    await call('DELETE', `~/events/${S.ev.id}`);
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
