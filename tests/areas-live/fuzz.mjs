// Random spellings of real addresses, as a signed-in organizer of another
// group and as a signed-in stranger, on both areas' hosts.
import { control, token, send, RUN } from './client.mjs';
import { SITE, MINE, OWNER } from './sim.mjs';
await control('/?step=live');
const boss = await token(OWNER, 'owner'); const own = (m, p, b) => send(m, MINE, `/owner/api${p}`, { cookie: boss, body: b, headers: { Origin: `https://${MINE}` } }).then((r) => r.data);
const o = await own('POST', '/orgs', { name: `zz-secret-${RUN}`, slug: `zz-secret-${RUN}` }); const mine = await own('POST', '/orgs', { name: `zz-mine-${RUN}`, slug: `zz-mine-${RUN}` });
await own('POST', '/members', { org_id: mine.id, email: `f-${RUN}@example.com` });
const jwts = [await token(`f-${RUN}@example.com`, 'manage'), await token(`s-${RUN}@example.com`, 'manage'), await token(`f-${RUN}@example.com`, 'owner')];
const real = [`/manage/api/orgs/${o.id}`, `/manage/api/orgs/${o.id}/summary`, `/manage/api/orgs/${o.id}/events`, `/owner/api/orgs`, '/owner/api/leads', '/owner/api/members', '/owner'];
const rnd = (n) => Math.floor(Math.random() * n), pick = (a) => a[rnd(a.length)];
const bend = (p) => { let s = p; for (let i = 0; i <= rnd(3); i++) { const k = 1 + rnd(s.length - 1); const c = s[k]; s = s.slice(0, k) + pick([c.toUpperCase(), `%${c.charCodeAt(0).toString(16)}`, `%25${c.charCodeAt(0).toString(16)}`, `${c}/`, `/${c}`, `${c}/./`, `${c};a=1`, `${c}.`, `${c}%20`, `${c}%00`, `${c}\\`, `${c}%2f`, `${c}%09`, `/x/..${c}`, `${c}?`, `${c}#`, 'ı', 'ſ', c.toUpperCase()]).replace('ı', '%C4%B1').replace('ſ', '%C5%BF') + s.slice(k + 1); } return s; };
let n = 0, leak = 0, e5 = 0, shell = 0; const end = Date.now() + 50000;
await Promise.all(Array.from({ length: 12 }, async () => { while (Date.now() < end) { const p = bend(pick(real)); const h = pick([SITE, MINE, MINE, SITE, 'golf-platform.pages.dev']); let r; try { r = await send(pick(['GET', 'GET', 'GET', 'POST', 'PATCH']), h, p, { jwt: pick(jwts), port: 8801, body: undefined }); } catch { continue; } n++;
  if (r.text.startsWith('[wrangler]')) { continue; } // the local tool repeats the address back
  if (r.text.includes('zz-secret') || r.text.includes(o.id)) { leak++; console.log('LEAK', h, p, r.status); } if (r.status >= 500) { e5++; if (e5 < 6) console.log('5xx', h, p, r.status, r.text.slice(0, 80)); } if (/src="\/owner\/assets/.test(r.text)) shell++; } }));
console.log(n, 'random addresses,', leak, 'leaks,', e5, 'server errors,', shell, 'empty owner screens');
