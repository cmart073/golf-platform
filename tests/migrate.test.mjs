// Migration runner planning (scripts/migrate.mjs): files run once, then are skipped.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planRun, parseWranglerJson, NAME_RE } from '../scripts/migrate.mjs';

const t = (name, fn) => { fn(); console.log('PASS', name); };
const FILES = ['0002_b.sql', '0001_a.sql', '0003_team_lock.sql'];

t('fresh database runs every file in order', () => {
  const p = planRun({ files: FILES, applied: [], hasTables: false });
  assert.equal(p.error, null);
  assert.deepEqual(p.run, ['0001_a.sql', '0002_b.sql', '0003_team_lock.sql']);
  assert.deepEqual(p.record, []);
});

t('everything recorded runs nothing', () => {
  const p = planRun({ files: FILES, applied: FILES, hasTables: true });
  assert.deepEqual(p.run, []);
  assert.equal(p.error, null);
});

t('one new file runs only that file', () => {
  const p = planRun({ files: [...FILES, '0004_new.sql'], applied: FILES, hasTables: true });
  assert.deepEqual(p.run, ['0004_new.sql']);
});

t('tables with no record stop with the baseline message', () => {
  const p = planRun({ files: FILES, applied: [], hasTables: true });
  assert.deepEqual(p.run, []);
  assert.match(p.error, /--baseline/);
});

t('--baseline marks files without running them', () => {
  const p = planRun({ files: FILES, applied: [], hasTables: true, baseline: '0002' });
  assert.equal(p.error, null);
  assert.deepEqual(p.run, []);
  assert.deepEqual(p.record, ['0001_a.sql', '0002_b.sql']);
  const again = planRun({ files: FILES, applied: ['0001_a.sql'], hasTables: true, baseline: '0002' });
  assert.deepEqual(again.record, ['0002_b.sql']);
});

t('a baseline that matches no file is refused', () => {
  assert.match(planRun({ files: FILES, baseline: '0009' }).error, /doesn't match/);
  assert.match(planRun({ files: FILES, baseline: '2; DROP' }).error, /doesn't match/);
  assert.match(planRun({ files: FILES, baseline: '' }).error, /doesn't match/);
});

t('odd file names are refused before anything runs', () => {
  for (const bad of ["0004_x'); DROP TABLE events;--.sql", '0004_Upper.sql', 'readme.sql', '004_short.sql']) {
    const p = planRun({ files: [...FILES, bad] });
    assert.match(p.error, /unexpected migration file name/, bad);
    assert.deepEqual(p.run, []);
    assert.equal(NAME_RE.test(bad), false);
  }
});

t('--from re-runs from that number even if recorded', () => {
  const p = planRun({ files: FILES, applied: FILES, hasTables: true, from: '0002' });
  assert.deepEqual(p.run, ['0002_b.sql', '0003_team_lock.sql']);
  assert.match(planRun({ files: FILES, from: '0009' }).error, /No migration files/);
  assert.match(planRun({ files: FILES, from: 'abc' }).error, /four-digit/);
  assert.match(planRun({ files: FILES, from: '0002', baseline: '0002' }).error, /not both/);
});

t('wrangler --json output is read defensively', () => {
  assert.deepEqual(parseWranglerJson('[{"results":[{"name":"0001_a.sql"}],"success":true}]'), [{ name: '0001_a.sql' }]);
  assert.deepEqual(parseWranglerJson('some banner\n[{"results":[]}]'), []);
  assert.equal(parseWranglerJson('not json'), null);
  assert.equal(parseWranglerJson('[]'), null);
  assert.equal(parseWranglerJson('[{"error":"x"}]'), null);
});

t('every real migration file has a valid name', () => {
  const files = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql'));
  assert.ok(files.length > 20);
  for (const f of files) assert.ok(NAME_RE.test(f), f);
});

t('dev:full uses the wrangler.toml database, not --d1=', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(!pkg.scripts['dev:full'].includes('--d1'));
  assert.ok(pkg.scripts['migrate:status'].includes('--dry-run'));
});

