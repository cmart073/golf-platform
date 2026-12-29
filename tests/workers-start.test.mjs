// FL-85 (Review Guy, Dec 27): start both separate Workers exactly as they
// ship: `wrangler dev` from each Worker's own folder and wrangler.toml, in
// Cloudflare's own runtime (workerd), the real worker.js as the main file,
// no wrapper. Loading a file in Node does not prove Cloudflare will accept
// it (a main file may export only handlers). Local only: nothing deployed,
// local simulated bindings, nothing leaves this machine.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = join(root, 'node_modules/wrangler/bin/wrangler.js');
let passed = 0; let failed = 0;

function devServer(dir, port) {
  const child = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1000), '--show-interactive-dev-session=false'], {
    cwd: join(root, dir), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', NO_PROXY: '*', no_proxy: '*' },
  });
  let log = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no "Ready" in 90 s:\n${log.slice(-800)}`)), 90000);
    const on = (b) => {
      log += b.toString();
      if (/Ready on/.test(log)) { clearTimeout(timer); resolve(); }
      // Only a refusal of the main module fails fast; wrangler's own network
      // lookups (blocked on this machine) are noise.
      if (/Incorrect type for map entry|Uncaught SyntaxError|No such module/i.test(log)) { clearTimeout(timer); reject(new Error(log.split('\n').filter((l) => /incorrect|uncaught|no such module/i.test(l)).slice(0, 2).join(' | '))); }
    };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`wrangler dev exited ${code}:\n${log.slice(-800)}`)); });
  });
  const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } };
  return { ready, stop, log: () => log };
}

async function start(name, dir, port, check) {
  const s = devServer(dir, port);
  try {
    await s.ready;
    // workerd reports problems in the main module on first request too.
    await check(`http://127.0.0.1:${port}`);
    assert.ok(!/Incorrect type for map entry/.test(s.log()), 'workerd refused the main module');
    passed++; console.log('PASS', name);
  } catch (e) {
    failed++; console.log('FAIL', name, '\n  ', String(e?.message || e).split('\n').slice(0, 3).join(' '));
  } finally {
    s.stop();
    // wrangler dev leaves bundles and local state in the Worker's folder
    // (gitignored); remove them so other guard tests don't read them.
    await new Promise((r) => setTimeout(r, 300));
    rmSync(join(root, dir, '.wrangler'), { recursive: true, force: true });
  }
}

await start('fairways-mail starts as it ships and answers /health', 'workers/fairways-mail', 8911, async (base) => {
  const r = await fetch(`${base}/health`);
  const t = await r.text();
  assert.equal(r.status, 200, `health ${r.status}: ${t.slice(0, 200)}`);
  assert.equal(t, 'ok');
  const g = await fetch(`${base}/`);
  assert.equal(g.status, 405);
  await g.text();
});

await start('fairways-ops starts as it ships and has no public page', 'workers/fairways-ops', 8913, async (base) => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 404, await r.text());
});

console.log(`workers-start tests: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
process.exit();
