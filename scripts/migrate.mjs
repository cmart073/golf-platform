#!/usr/bin/env node
// Applies migrations/*.sql to the golf-db D1 database, in file-name order,
// and records each one in a `schema_migrations` table so it never runs twice.
//
// Usage:
//   node scripts/migrate.mjs --local                 # run only files not yet recorded
//   node scripts/migrate.mjs --remote                # same, on production
//   node scripts/migrate.mjs --remote --dry-run      # show what would run, change nothing
//   node scripts/migrate.mjs --local --baseline 0025 # mark 0001..0025 as applied without running them
//   node scripts/migrate.mjs --remote --from 0009    # re-run 0009 onward even if recorded (one-off fixes)
//
// Many migrations are plain `ALTER TABLE ... ADD COLUMN`, which fails if run
// twice. That is why the record matters: a database that already has tables
// but no record is refused until it is baselined (see docs/local-dev.md).
//
// schema_migrations is created by this script (not by a numbered file), holds
// only file names and times, and touches no other data.

import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAME_RE = /^\d{4}_[a-z0-9_]+\.sql$/;

const prefixOf = (f) => f.slice(0, 4);

// Pure planning step. Returns { run, record, error }.
//   run:    files to execute, in order (each is recorded after it succeeds)
//   record: files to mark applied without running (baseline only)
export function planRun({ files, applied = [], hasTables = false, from = null, baseline = null }) {
  const bad = files.filter((f) => !NAME_RE.test(f));
  if (bad.length) {
    return { run: [], record: [], error: `Refusing to run: unexpected migration file name(s): ${bad.join(', ')}. Names must look like 0001_some_name.sql.` };
  }
  const sorted = [...files].sort();
  const done = new Set(applied);

  if (baseline != null) {
    if (!/^\d{4}$/.test(baseline) || !sorted.some((f) => prefixOf(f) === baseline)) {
      return { run: [], record: [], error: `--baseline ${baseline} doesn't match any file in migrations/.` };
    }
    if (from != null) return { run: [], record: [], error: 'Use --baseline or --from, not both.' };
    return { run: [], record: sorted.filter((f) => prefixOf(f) <= baseline && !done.has(f)), error: null };
  }

  if (from != null) {
    if (!/^\d{4}$/.test(from)) return { run: [], record: [], error: `--from needs a four-digit number like 0009, not "${from}".` };
    const run = sorted.filter((f) => prefixOf(f) >= from);
    if (!run.length) return { run: [], record: [], error: `No migration files from ${from} onward.` };
    return { run, record: [], error: null };
  }

  if (hasTables && done.size === 0) {
    return {
      run: [],
      record: [],
      error:
        'This database already has tables but no migration record. ' +
        'Run with --baseline NNNN to mark 0001..NNNN as applied (only files whose changes are really in this database), ' +
        'or delete .wrangler/state to start a fresh local database.',
    };
  }

  return { run: sorted.filter((f) => !done.has(f)), record: [], error: null };
}

// Reads the `results` rows from `wrangler d1 execute --json` output.
// Returns null if the shape isn't what we expect.
export function parseWranglerJson(text) {
  try {
    const start = text.indexOf('[');
    if (start < 0) return null;
    const data = JSON.parse(text.slice(start));
    if (!Array.isArray(data) || !data[0] || !Array.isArray(data[0].results)) return null;
    return data[0].results;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const val = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] ?? '' : null;
  };
  return {
    target: argv.includes('--remote') ? '--remote' : '--local',
    from: val('--from'),
    baseline: val('--baseline'),
    dryRun: argv.includes('--dry-run'),
  };
}

function wrangler(target, extra, { json = false } = {}) {
  const args = ['d1', 'execute', 'golf-db', target, ...(json ? ['--json'] : []), ...extra];
  return spawnSync('wrangler', args, {
    stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  });
}

function query(target, sql) {
  const r = wrangler(target, ['--command', sql], { json: true });
  if (r.status !== 0) return null;
  return parseWranglerJson(r.stdout || '');
}

function fail(msg, code = 1) {
  console.error(`\n✗ ${msg}`);
  process.exit(code);
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = join(here, '..', 'migrations');
  const opts = parseArgs(process.argv.slice(2));
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));

  // Read state without changing anything (dry runs create nothing).
  const tableRows = query(opts.target, "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('events','schema_migrations')");
  if (tableRows === null) fail('Could not read the database (wrangler failed or gave unexpected output). Nothing was run.');
  const names = new Set(tableRows.map((r) => r.name));
  let applied = [];
  if (names.has('schema_migrations')) {
    const rows = query(opts.target, 'SELECT name FROM schema_migrations');
    if (rows === null) fail('Could not read schema_migrations. Nothing was run.');
    applied = rows.map((r) => r.name);
  }

  const plan = planRun({ files, applied, hasTables: names.has('events'), from: opts.from, baseline: opts.baseline });
  if (plan.error) fail(plan.error);

  if (opts.from) console.log(`! --from ${opts.from}: re-running files even if already recorded.`);
  console.log(`Target ${opts.target}. Already recorded: ${applied.length}.`);
  if (plan.record.length) {
    console.log(`Marking ${plan.record.length} file(s) as applied without running them:`);
    for (const f of plan.record) console.log('  •', f);
  }
  if (plan.run.length) {
    console.log(`Running ${plan.run.length} file(s):`);
    for (const f of plan.run) console.log('  •', f);
  }
  const skipped = files.length - plan.run.length - plan.record.length;
  if (opts.dryRun) {
    console.log(`\nDry run: would apply ${plan.run.length}, mark ${plan.record.length}, skip ${skipped}. Nothing changed.`);
    return;
  }

  const ensure = wrangler(opts.target, ['--command',
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))"]);
  if (ensure.status !== 0) fail('Could not create schema_migrations. Nothing was run.');

  const mark = (f) => {
    if (!NAME_RE.test(f)) fail(`Bad file name ${f}`); // names go into SQL; pattern allows only [0-9a-z_.]
    const r = wrangler(opts.target, ['--command', `INSERT OR IGNORE INTO schema_migrations (name) VALUES ('${f}')`]);
    if (r.status !== 0) fail(`Ran ${f} but could not record it. Record it by hand before running again.`);
  };

  for (const f of plan.record) mark(f);
  for (const f of plan.run) {
    const r = wrangler(opts.target, [`--file=${join('migrations', f)}`]);
    if (r.status !== 0) fail(`Migration failed: ${f}`, r.status || 1);
    mark(f);
  }
  console.log(`\n✓ Applied ${plan.run.length}, marked ${plan.record.length}, skipped ${skipped}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
