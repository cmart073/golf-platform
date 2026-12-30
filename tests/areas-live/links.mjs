// The "one address, one spelling" rule must not touch anyone's real link:
// the version live today and the new one, asked the same addresses.
import { control, token, send, RUN } from './client.mjs';
import { SITE, MINE, OWNER } from './sim.mjs';
import { looseArea } from '../../functions/_areas.js';
await control('/?step=live'); const boss = await token(OWNER, 'owner');
const own = (m, p, b) => send(m, MINE, `/owner/api${p}`, { cookie: boss, body: b, headers: { Origin: `https://${MINE}` } }).then((r) => { if (r.status > 299) throw new Error(`${p} ${r.text}`); return r.data; });
const H = Array.from({ length: 18 }, (_, i) => ({ hole_number: i + 1, par: i ? 4 : 5 })); const paths = new Set(['/', '/?plan=outing#book', '/?fbclid=abc&utm_source=ig', '/login', '/login/', '/terms', '/privacy', '/golf-groups', '/golf-groups/', '/skins', '/match-play', '/nassau', '/golf-trips', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/sw.js', '/version.json', '/favicon.svg', '/brand/fairways-live-logo-dark.svg', '/nope', '/api/public/pricing', '/api/nope']);
const auth = [];
// Groups named after the areas themselves are the hardest case.
for (const slug of [`manage-${RUN}`, `owner-${RUN}`, `zz.dot-${RUN}`.replace('.', '-')]) {
  const o = await own('POST', '/orgs', { name: slug, slug }); const c = await own('POST', `/orgs/${o.id}/courses`, { name: `c ${slug}`, holes: H, pars: H.map((h) => h.par), force_new: true });
  await own('PATCH', `/orgs/${o.id}/season`, { season_tracking: true });
  for (const es of ['manage', 'owner', 'api']) for (const mode of ['distributed', 'single']) {
    const ev = await own('POST', `/orgs/${o.id}/events`, { name: es, slug: mode === 'single' ? `${es}-m` : es, holes: 18, course_id: c.id || c.course.id, enabled_games: ['stroke_play'], scoring_mode: mode, leaderboard_visible: true });
    const t = await own('POST', `/events/${ev.id}/teams`, { team_name: 'T', players: ['Ann'] }); await own('POST', `/events/${ev.id}/status`, { status: 'live' });
    const s = mode === 'single' ? `${es}-m` : es; const b = `/o/${slug}/e/${s}`;
    for (const p of [b, `${b}/`, `${b}/leaderboard`, `${b}/tv`, `${b}/results`, `/embed${b}`, `/embed${b}/`, `/o/${slug}/season`, `/o/${slug}/season/`, `/api/public/org/${slug}/event/${s}/leaderboard`, `/api/public/org/${slug}/season`]) paths.add(p);
    if (mode === 'single') { paths.add(`/match/${ev.scorer_token}`); paths.add(`/api/score/match/${ev.scorer_token}/context`); } else { paths.add(`/score/${t.access_token}`); paths.add(`/score/${t.access_token}/`); paths.add(`/api/score/${t.access_token}/context`); const r = await own('POST', `/events/${ev.id}/teams/${t.id}/roster-link`, {}); const k = r.roster_token || r.token || /roster\/([\w-]+)/.exec(JSON.stringify(r))?.[1]; if (k) { paths.add(`/roster/${k}`); paths.add(`/api/public/roster/${k}`); } else console.log('no roster key', JSON.stringify(r)); }
    if (mode !== 'single') auth.push(o.id, ev.id);
  }
}
let same = 0, diff = 0;
const strip = (r) => r.text.replace(/assets\/index-[\w-]+/g, 'A').replace(/"(server_time|now|generated_at|updated_at|served_at)":"[^"]*"/g, '').replace(/<meta[^>]*>/g, '').length;
for (const p of paths) { const [a, b] = [await send('GET', SITE, p, { port: 8802 }), await send('GET', SITE, p, { port: 8801 })];
  const ok = a.status === b.status && a.headers['content-type'] === b.headers['content-type'] && a.to === b.to && !/data-missing/.test(b.text); if (ok) same++; else { diff++; console.log('DIFFERENT', p, a.status, a.headers['content-type'], '->', b.status, b.headers['content-type'], b.text.slice(0, 60)); } if (ok && Math.abs(strip(a) - strip(b)) > 400) console.log('size', p, strip(a), strip(b)); }
console.log(`${paths.size} public addresses: ${same} answered as today, ${diff} different`);
// signed-in addresses with and without the slash at the end, HEAD too
const [org, ev] = auth; let bad = 0, n = 0;
for (const [h, base, t] of [[SITE, '/manage', await token(OWNER, 'manage')], [MINE, '/owner', boss]]) for (const p of ['', '/', '?x=1', '/?x=1', `/org/${org}`, `/org/${org}/`, `/org/${org}?tab=plan`, '/wizard', '/wizard/', `/wizard?org=${org}`, `/event/${ev}`, `/event/${ev}/`, ...['qr-pack', 'audit', 'print', 'sponsor-report'].flatMap((x) => [`/event/${ev}/${x}`, `/event/${ev}/${x}/`])]) for (const m of ['GET', 'HEAD']) { n++; const r = await send(m, h, base + p, { cookie: t }); if (r.status !== 200 || (m === 'GET' && !/id="root"/.test(r.text)) || /data-missing/.test(r.text)) { bad++; console.log('AREA', m, h, base + p, r.status); } }
for (const p of ['', '/', '/?x=1']) { n++; const r = await send('GET', MINE, p || '/', {}); if (r.status !== 302 || r.to !== '/owner') { bad++; console.log('bare owner', p, r.status, r.to); } }
console.log(`${n} area addresses, ${bad} bad`);
// made-up keys and names never look like an area
const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; let hit = 0; for (let i = 0; i < 1e6; i++) { let k = ''; for (let j = 0; j < 32; j++) k += chars[Math.floor(Math.random() * 62)]; if (looseArea(`/score/${k}`) || looseArea(`/o/${k.slice(0, 6)}/e/${k.slice(6, 12)}`)) hit++; } console.log('1,000,000 made-up keys, taken for an area:', hit);
