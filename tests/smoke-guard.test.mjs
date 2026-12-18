// FL-39: the browser smoke test refuses any server but this machine, and
// stays out of `npm test` (routines may have no browser).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertLocalBase } from './smoke/base.mjs';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('smoke base accepts only local addresses', () => {
  assert.equal(assertLocalBase('http://127.0.0.1:8788'), 'http://127.0.0.1:8788');
  assert.equal(assertLocalBase('http://localhost:8788/x'), 'http://localhost:8788');
  for (const bad of ['https://fairwayslive.com', 'http://127.0.0.1.evil.example', 'http://10.0.0.5:8788', 'file:///etc/passwd', 'nonsense']) {
    assert.throws(() => assertLocalBase(bad), /smoke/);
  }
});

t('smoke specs go through the guarded base', () => {
  const cfg = readFileSync('playwright.config.mjs', 'utf8');
  assert.ok(cfg.includes("from './tests/smoke/base.mjs'") && cfg.includes('baseURL: SMOKE_BASE'));
  const helpers = readFileSync('tests/smoke/helpers.mjs', 'utf8');
  assert.ok(helpers.includes("from './base.mjs'") && helpers.includes('BASE = SMOKE_BASE'));
  assert.ok(!/fairwayslive\.com/.test(helpers), 'smoke helpers name the live site');
});

t('test:smoke is separate from npm test', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(pkg.scripts['test:smoke']?.includes('playwright test'));
  assert.ok(!pkg.scripts.test.includes('playwright'));
});
