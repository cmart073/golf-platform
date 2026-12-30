// Very long addresses, no sign-in: how long does the site take, and does an
// ordinary scorecard request wait behind them?
import { send } from './client.mjs';
import { SITE } from './sim.mjs';
const go = async (p) => { const t = performance.now(); const r = await send('GET', SITE, p, { port: 8801 }).catch((e) => ({ status: e.code })); return [r.status, Math.round(performance.now() - t)]; };
await go('/api/nope'); const plain = await go('/api/nope');
const N = 15000; for (const pre of ['/api/public/', '/o/', '/manage/', '/owner/', '/']) for (const [k, s] of Object.entries({ dots: '.'.repeat(N) + 'x', '%2e': '%2e'.repeat(N / 3) + 'x', '%20': '%20'.repeat(N / 3) + 'x', ';': ';'.repeat(N) + 'x', '/': '/a'.repeat(N / 2) + '!', slashes: '/'.repeat(N) + 'x', letters: 'a'.repeat(N), 'a.': 'a.'.repeat(N / 2) + '!' })) { const [st, ms] = await go(pre + s); if (ms > 60) console.log('SLOW', pre, k, st, ms); }
const [, busy] = (await Promise.all([...Array(12)].map(() => go(`/api/public/${'.'.repeat(N)}x`)).concat([new Promise((r) => setTimeout(r, 5)).then(() => go('/api/score/nokey/context'))]))).at(-1);
console.log('ordinary', plain[1], 'ms; a scorecard asked behind 12 long ones', busy, 'ms');
