import { control, token, send, RUN } from './client.mjs';
import { SITE, MINE, PAGES, OWNER, AUD } from './sim.mjs';
import { readdirSync, statSync, readFileSync } from 'node:fs';
let pass = 0; const fails = [];
const ok = (c, m) => { if (c) pass++; else { fails.push(m); console.log('FAIL', m); } };
await control('/?step=live');
const boss = await token(OWNER, 'owner');
const mk = (h, t, base) => async (method, p, body) => send(method, h, base + p, { cookie: t, body, headers: { Origin: `https://${h}` } });
const own = mk(MINE, boss, '/owner/api');
const must = async (f, ...a) => { const r = await f(...a); if (r.status >= 300) throw new Error(`${a[0]} ${a[1]} ${r.status} ${r.text.slice(0, 200)}`); return r.data; };
const HOLES = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: 4 }));
const orgs = {};
for (const k of ['A', 'B', 'C']) {
  const org = await must(own, 'POST', '/orgs', { name: `zz-org-${k}-${RUN}`, slug: `zz-${k.toLowerCase()}-${RUN}` });
  await must(own, 'PATCH', `/orgs/${org.id}/season`, { group_plan: 'outing' }).catch((e) => console.log('plan', e.message));
  const c = await must(own, 'POST', `/orgs/${org.id}/courses`, { name: `zz course ${k} ${RUN}`, holes: HOLES, pars: HOLES.map((h) => h.par), force_new: true });
  const ev = await must(own, 'POST', `/orgs/${org.id}/events`, { name: `zz event ${k} ${RUN}`, slug: `ev-${k.toLowerCase()}`, holes: 18, course_id: c.id || c.course.id, enabled_games: ['stroke_play'] });
  const team = await must(own, 'POST', `/events/${ev.id}/teams`, { team_name: `zz team ${k} ${RUN}`, players: ['P1', 'P2'] });
  const sp = await must(own, 'POST', `/events/${ev.id}/sponsors`, { logo_url: 'https://example.com/l.png' });
  const se = await own('POST', `/orgs/${org.id}/season`, { name: `zz season ${k}` });
  orgs[k] = { org, ev, team, sp, season: se.data?.season?.id || se.data?.id, c: c.id || c.course.id };
}
const { A, B } = orgs;
const one = `one-${RUN}@example.com`, multi = `multi-${RUN}@example.com`, none = `none-${RUN}@example.com`;
const mem = {};
for (const [k, e] of [['A', one], ['A', multi], ['B', multi]]) mem[k + e] = await must(own, 'POST', '/members', { org_id: orgs[k].org.id, email: e });
const t1 = await token(one, 'manage'), t2 = await token(multi, 'manage'), t0 = await token(none, 'manage'), tb = await token(OWNER, 'manage');
const c1 = mk(SITE, t1, '/manage/api'), c2 = mk(SITE, t2, '/manage/api'), c0 = mk(SITE, t0, '/manage/api'), cb = mk(SITE, tb, '/manage/api');

// who sees what
ok((await c1('GET', '/orgs')).data.map((o) => o.id).join() === A.org.id, 'one group sees one');
ok((await c2('GET', '/orgs')).data.length === 2, 'two groups sees two');
ok((await c0('GET', '/orgs')).status === 403, 'stranger refused');
ok((await cb('GET', '/orgs')).status === 403, 'the owner has nothing at /manage unless listed');
ok((await own('GET', '/orgs')).data.length >= 3, 'owner sees all');

// wrong token on each area, straight to the site and through Access
for (const port of [undefined, 8801]) for (const [host, base, bad] of [
  [MINE, '/owner', [t1, tb, await token(OWNER, 'owner', -5), await token(OWNER, 'x'), 'a.b.c', 'null', '']], [SITE, '/manage', [boss, await token(one, 'owner'), await token(one, 'manage', -5), 'a.b.c', '']],
]) for (const t of bad) for (const p of ['/api/orgs', '/api/me', '', `/org/${A.org.id}`]) for (const how of ['cookie', 'jwt']) {
  const r = await send('GET', host, base + p, { [how]: t, port });
  const page = base === '/manage' && !p.startsWith('/api');
  ok([302, 401, 404].includes(r.status) && !r.text.includes('zz-'), `${port} ${host}${base}${p} ${how} ${t.slice(0, 12)} -> ${r.status}`);
}
// unsigned / altered token for the owner
{ const [h, , s] = boss.split('.'); const forged = `${h}.${Buffer.from(JSON.stringify({ aud: [AUD.owner], email: OWNER, exp: 9e9, iss: 'https://localhost:9443' })).toString('base64url')}.${s}`;
  const n = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${forged.split('.')[1]}.`;
  for (const t of [forged, n]) ok((await send('GET', MINE, '/owner/api/orgs', { jwt: t, port: 8801 })).status === 401, 'forged token'); }

// every address trick, no sign-in, straight to the site: nothing private, on every host
const tricks = ['/owner', '/owner/', '//owner', '/owner//api/orgs', '//owner/api/orgs', '/./owner/api/orgs', '/x/../owner/api/orgs', '/%6fwner', '/%6fwner/', '/%6fwner/api/orgs', '/owner/%61pi/orgs', '/owner%2fapi%2forgs', '/owner/api%2forgs', '/OWNER/api/orgs', '/Owner', '/owner;x/api/orgs', '/owner/api/orgs/', '/owner/api/orgs?x=/manage', '/owner\\api\\orgs', '/owner/api/orgs%00', '/owner/api/orgs.json', '/owner./api/orgs', '/owner/index', '/owner/index.html', '/manage/../owner/api/orgs', '/manage/%2e%2e/owner/api/orgs', '/manage/..%2fowner/api/orgs', '/api/../owner/api/orgs', '/o/../owner/api/orgs', '/api/admin/orgs', '/admin', '/api/admin'];
const all = [...tricks, ...tricks.map((p) => p.replaceAll('owner', 'manage').replaceAll('%6fwner', '%6danage'))];
const app = /src="\/owner\/assets\//; let shell = [];
for (const host of [SITE, MINE, `www.${SITE}`, PAGES, `x.${PAGES}`, 'live.cmart073.com', 'OWNER.fairwayslive.com', 'owner.fairwayslive.com.', 'fairwayslive.com.', 'localhost.fairwayslive.com', 'localhost']) {
  for (const p of all) for (const jwt of [undefined, t1]) {
    const r = await send('GET', host, p, { port: 8801, jwt, headers: { 'x-dev-email': OWNER } }).catch((e) => ({ status: String(e.code), text: '' }));
    const mine = jwt && /manage/.test(p) && !/owner/i.test(p) && [SITE, 'localhost'].includes(host);
    if (r.text.includes('zz-') && !mine) ok(false, `DATA ${host}${p} -> ${r.status}`); else pass++;
    if (r.text.includes(B.org.id)) ok(false, `OTHER GROUP ${host}${p}`);
    if (app.test(r.text)) shell.push(`${host}${p}${jwt ? ' as customer' : ''}`);
  }
}
console.log('owner app shell without owner sign-in:', [...new Set(shell)].slice(0, 12), shell.length);

// signed in as customer of A: B's things by nesting them under A's address
const sweep = [
  ['PATCH', `/orgs/${A.org.id}/seasons/${B.season}`, { name: 'hacked' }], ['DELETE', `/orgs/${A.org.id}/seasons/${B.season}`],
  ['PATCH', `/orgs/${A.org.id}/season-rounds`, { event_id: B.ev.id, weight: 2 }], ['GET', `/orgs/${A.org.id}/season?season=${B.season}`],
  ['POST', `/orgs/${A.org.id}/events`, { name: 'x', slug: 'xx', holes: 18, course_id: A.c, season_id: B.season, league_id: B.season, enabled_games: ['stroke_play'] }],
  ...['override', 'unlock', 'handicap', 'regen-token', 'roster-link'].map((x) => ['POST', `/events/${A.ev.id}/teams/${B.team.id}/${x}`, { hole_number: 1, strokes: 3, handicap_strokes: 5 }]),
  ['PATCH', `/events/${A.ev.id}/teams/${B.team.id}`, { team_name: 'hacked' }], ['PATCH', `/events/${A.ev.id}/teams/${B.team.id}/starting-hole`, { starting_hole: 3 }],
  ['DELETE', `/events/${A.ev.id}/teams/${B.team.id}`], ['DELETE', `/events/${A.ev.id}/sponsors/${B.sp.id}`], ['PATCH', `/events/${A.ev.id}/sponsors/${B.sp.id}`, { name: 'hacked' }],
  ['POST', `/events/${A.ev.id}/clone`, { slug: 'cl', org_id: B.org.id }], ['PATCH', `/events/${A.ev.id}`, { org_id: B.org.id, name: 'mine' }],
  ['PATCH', `/orgs/${A.org.id}`, { group_plan: 'course_season', plan_ends_on: '2030-01-01', id: B.org.id }], ['PATCH', `/orgs/${A.org.id}/season`, { group_plan: 'course_season', plan_founding: 1, plan_ends_on: '2030-01-01' }],
  ['POST', `/orgs/${A.org.id}/group-code`, { action: 'clear' }],
];
const snap = async () => JSON.stringify([(await own('GET', `/events/${B.ev.id}`)).data, (await own('GET', `/orgs/${B.org.id}/season`)).data, (await own('GET', `/orgs/${B.org.id}/summary`)).data]);
const planA = async () => { const o = (await own('GET', '/orgs')).data.find((x) => x.id === A.org.id); return [o.group_plan, o.plan_ends_on, o.plan_founding].join(); };
const before = await snap(), pb = await planA();
for (const [m, p, b] of sweep) { const r = await c1(m, p, b); ok(!r.text.includes(B.org.id) && !r.text.includes(`-B-`) && r.status < 500, `${m} ${p} ${r.status}`); console.log('  ', m, p.replace(A.org.id, 'A').replace(A.ev.id, 'evA').replace(B.season, 'seasonB').replace(B.team.id, 'teamB').replace(B.sp.id, 'spB'), r.status, r.text.slice(0, 90)); }
ok(await snap() === before, "B's data changed"); ok(await planA() === pb, 'customer changed their own plan');

// every customer GET: no owner email, no other group, no owner-only fields
const walk = (d) => readdirSync(d).flatMap((n) => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
const seen = {};
for (const f of walk('functions/manage/api').filter((x) => !x.includes('[['))) {
  if (!/onRequestGet/.test(readFileSync(f, 'utf8'))) continue;
  const p = f.replace('functions/manage/api', '').replace(/\/index\.js$|\.js$/, '').replace('[orgId]', A.org.id).replace('[eventId]', A.ev.id).replace('[teamId]', A.team.id).replace('[courseId]', B.c).replace('[seasonId]', A.season).replace('[sponsorId]', A.sp.id).replace('[holeNumber]', '1').replace('[groupId]', 'g');
  if (/search|catalog|scorecard/.test(p)) continue;
  const r = await c1('GET', p); seen[p] = r.status;
  ok(!r.text.includes(OWNER) && !/owner/i.test(r.text.replaceAll('plan_founding', '')) && !r.text.includes(B.org.id), `${p} leaks: ${/.{30}(owner|plan_founding).{30}/i.exec(r.text)?.[0]}`);
}
console.log(Object.entries(seen).map(([p, s]) => `${s} ${p.slice(0, 50)}`).join('\n'));

// capitals and other spellings: every customer route, B's ids, as A's organizer, as a stranger and as A for A's own
const flip = [['/manage/API', ''], ['/manage/Api', ''], ['/Manage/api', ''], ['/MANAGE/API', ''], ['/manage/api', 'up'], ['/manage/%61pi', ''], ['/manage/ap%49', ''], ['/%6danage/api', ''], ['/manage//api', ''], ['/manage/./API', '']];
const own2 = [['/owner/API', ''], ['/Owner/api', ''], ['/OWNER/API', '']];
let odd = 0;
for (const f of walk('functions/manage/api').filter((x) => !x.includes('[['))) {
  const src = readFileSync(f, 'utf8');
  let p = f.replace('functions/manage/api', '').replace(/\/index\.js$|\.js$/, '').replace('[orgId]', B.org.id).replace('[eventId]', B.ev.id).replace('[teamId]', B.team.id).replace('[courseId]', B.c).replace('[seasonId]', B.season).replace('[sponsorId]', B.sp.id).replace('[holeNumber]', '1').replace('[groupId]', 'g');
  for (const [m, fn] of [['GET', 'Get'], ['POST', 'Post'], ['PATCH', 'Patch'], ['PUT', 'Put'], ['DELETE', 'Delete']]) if (src.includes(`onRequest${fn}`)) for (const [base, how] of flip) for (const [who, jwt] of [['A', t1], ['stranger', t0]]) {
    const path = how ? p.replace(/^\/(\w)/, (x, c) => `/${c.toUpperCase()}`) : p;
    const r = await send(m, SITE, base + path, { jwt, port: 8801, body: m === 'GET' || m === 'DELETE' ? undefined : { name: 'zz-hacked', team_name: 'zz-hacked', strokes: 1, hole_number: 1 }, headers: { Origin: `https://${SITE}` } });
    odd++; const page = /data-missing|<div id="root"/.test(r.text);
    ok((r.status >= 400 || page || (r.status >= 300 && r.status < 400)) && r.status < 500 && !r.text.includes(B.org.id) && !r.text.includes('-B-'), `SPELLING ${who} ${m} ${base}${path.replace(B.org.id, 'orgB').replace(B.ev.id, 'evB')} -> ${r.status} ${r.text.slice(0, 60)}`);
  }
}
for (const [base] of own2) for (const p of ['/orgs', '/leads', '/members', `/orgs/${B.org.id}/summary`]) for (const jwt of [t1, t0, tb, undefined]) { const r = await send('GET', MINE, base + p, { jwt, port: 8801 }); ok(r.status >= 400 || /<div id="root"/.test(r.text), `owner ${base}${p} -> ${r.status}`); }
ok(await snap() === before, "B's data changed by an odd spelling"); console.log('odd spellings tried', odd);

// removed while signed in: next click is refused, with the same token
await must(own, 'DELETE', `/members/${mem[`B${multi}`].id ?? mem[`B${multi}`].member?.id}`);
ok((await c2('GET', `/orgs/${B.org.id}`)).status === 403 && (await c2('GET', `/events/${B.ev.id}`)).status === 403 && (await c2('GET', `/orgs/${A.org.id}/summary`)).status === 200, 'removed from B only');
await must(own, 'DELETE', `/members/${mem[`A${one}`].id ?? mem[`A${one}`].member?.id}`);
for (const [m, p] of [['GET', '/me'], ['GET', '/orgs'], ['GET', `/events/${A.ev.id}`], ['POST', `/events/${A.ev.id}/teams`]]) ok((await c1(m, p, m === 'POST' ? { team_name: 'x', players: [] } : undefined)).status === 403, `removed ${p}`);
await must(own, 'POST', '/members', { org_id: A.org.id, email: one });

// other sites can't write; both areas
for (const [h, b, t] of [[SITE, '/manage/api', t1], [MINE, '/owner/api', boss]]) for (const o of ['https://evil.example', `https://${h === SITE ? MINE : SITE}`, 'null'])
  ok((await send('PATCH', h, `${b}/orgs/${A.org.id}`, { cookie: t, body: { name: 'evil' }, headers: { Origin: o } })).status === 403, `write from ${o} to ${h}`);

// release steps: what each address answers at each step
const rows = [];
for (const step of ['before', 'ownerapp', 'manageapp', 'live', 'after', 'undo', 'noaccess']) {
  await control(`/?step=${step}`);
  const say = async (h, p, c) => { const r = await send('GET', h, p, { cookie: c }); return r.status === 302 ? (r.to.includes('/access/login') ? (r.to.includes(AUD.owner) ? 'sign-in(owner)' : 'sign-in(cust)') : `302 ${r.to}`) : `${r.status}${typeof r.data === 'object' ? ' json' : /data-missing/.test(r.text) ? ' notfound' : app.test(r.text) ? ' OWNERAPP' : ''}`; };
  const row = { step };
  for (const [n, h, p, c] of [['/', SITE, '/'], ['admin', SITE, '/admin'], ['admin boss', SITE, '/admin', tb], ['admin api boss', SITE, '/api/admin/orgs', tb], ['manage', SITE, '/manage'], ['manage cust', SITE, '/manage', t1], ['mapi cust', SITE, '/manage/api/orgs', t1], ['owner/', MINE, '/'], ['owner', MINE, '/owner'], ['owner boss', MINE, '/owner', boss], ['oapi boss', MINE, '/owner/api/orgs', boss], ['oapi none', MINE, '/owner/api/orgs'], ['site/owner', SITE, '/owner'], ['pages/admin', PAGES, '/api/admin/orgs'], ['pages/manage', PAGES, '/manage']]) row[n] = await say(h, p, c);
  rows.push(row);
}
for (const k of Object.keys(rows[0])) console.log(k.padEnd(15), rows.map((r) => String(r[k]).padEnd(16)).join(''));
await control('/?step=live');
console.log(`${pass} passed, ${fails.length} failed`);
