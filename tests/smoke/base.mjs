// FL-39: the browser smoke test only ever talks to a local server.
// Kept free of Playwright imports so `npm test` can check the guard.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// Returns the base address if it is http(s) on this machine, else throws.
export function assertLocalBase(base) {
  let u;
  try { u = new URL(String(base)); } catch { throw new Error(`smoke: not an address: ${base}`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`smoke: http(s) only, got ${u.protocol}`);
  if (!LOCAL_HOSTS.has(u.hostname)) throw new Error(`smoke: refusing ${u.hostname}; the smoke test runs against a local server only`);
  return u.origin;
}

export const SMOKE_BASE = assertLocalBase(process.env.SMOKE_BASE || 'http://127.0.0.1:8788');
