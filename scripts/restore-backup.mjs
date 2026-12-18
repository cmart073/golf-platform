#!/usr/bin/env node
// FL-40: put a weekly backup (or one event from it) back into a database.
// Local tool, not part of npm test's run (the pure helpers are tested).
//
//   node scripts/restore-backup.mjs --file backup.json.gz --target local [--persist-to DIR] [--event EVENT_ID] [--dry-run]
//   node scripts/restore-backup.mjs --file backup.json.gz --target golf-db-drill [--event EVENT_ID]
//
// --target local          the local D1 copy (wrangler --local; add --persist-to for a scratch folder)
// --target <db name>      a remote D1 database by name, e.g. a scratch "golf-db-drill"
// --target golf-db        the LIVE database: refused unless --i-have-chris-ok is passed, and even
//                         then it prints the plan and waits for "y". Only on Chris's own word.
// --event <id>            only that event: its organization, the event, holes, teams, scores,
//                         bets, sponsors, game points, wolf picks and view counts
// --dry-run / --out FILE  write the SQL file and stop
//
// Only INSERT OR IGNORE: rows already there are left alone, nothing is deleted or overwritten.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const LIVE_DB = 'golf-db';
const EVENT_TABLES = ['event_holes', 'teams', 'sponsors', 'event_bets', 'game_points', 'wolf_picks', 'event_view_counts'];
const TEAM_TABLES = ['hole_scores', 'player_hole_scores', 'hole_your_holes', 'team_mulligans'];

export function sqlValue(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
function ident(s) {
  if (!IDENT.test(s)) throw new Error(`bad name in backup: ${s}`);
  return s;
}

// Rows of one event only (plus its organization row).
export function pickEvent(copy, eventId) {
  const t = copy.tables || {};
  const ev = (t.events || []).find((e) => e.id === eventId);
  if (!ev) throw new Error(`event ${eventId} is not in this backup`);
  const out = { organizations: (t.organizations || []).filter((o) => o.id === ev.org_id), events: [ev] };
  for (const name of EVENT_TABLES) out[name] = (t[name] || []).filter((r) => r.event_id === eventId);
  const teamIds = new Set(out.teams.map((r) => r.id));
  for (const name of TEAM_TABLES) out[name] = (t[name] || []).filter((r) => teamIds.has(r.team_id));
  return { ...copy, tables: out };
}

// Backup tables are stored parents-first, so statements come out in a safe order.
export function toSql(copy) {
  const lines = ['-- Fairways Live restore (FL-40). INSERT OR IGNORE only.', `-- backup made ${copy.made_at}, schema ${copy.schema_max}`];
  const counts = {};
  for (const [name, rows] of Object.entries(copy.tables || {})) {
    if (name === 'schema_migrations') continue; // the target keeps its own record
    counts[name] = rows.length;
    for (const r of rows) {
      const cols = Object.keys(r).map(ident);
      lines.push(`INSERT OR IGNORE INTO ${ident(name)} (${cols.join(', ')}) VALUES (${cols.map((c) => sqlValue(r[c])).join(', ')});`);
    }
  }
  return { sql: lines.join('\n') + '\n', counts };
}

export function parseArgs(argv) {
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  return {
    file: val('--file'), target: val('--target'), event: val('--event'), persistTo: val('--persist-to'),
    out: val('--out'), dryRun: argv.includes('--dry-run'), chrisOk: argv.includes('--i-have-chris-ok'),
  };
}

// Returns null when allowed, else the reason.
export function refuseTarget(opts) {
  if (!opts.target) return 'say --target local or a scratch database name';
  if (opts.target === LIVE_DB && !opts.chrisOk) return `refusing to write to the live database (${LIVE_DB}) without --i-have-chris-ok`;
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.file) { console.error('Need --file <backup.json.gz>'); process.exit(2); }
  const raw = readFileSync(opts.file);
  let copy = JSON.parse(opts.file.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8'));
  if (copy.version !== 1) throw new Error(`unknown backup version ${copy.version}`);
  if (opts.event) copy = pickEvent(copy, opts.event);
  const { sql, counts } = toSql(copy);
  const out = opts.out || join(mkdtempSync(join(tmpdir(), 'fl-restore-')), 'restore.sql');
  writeFileSync(out, sql);
  console.log(`Backup ${copy.made_at} (schema ${copy.schema_max})${opts.event ? `, event ${opts.event} only` : ''}`);
  for (const [t, n] of Object.entries(counts)) console.log(`  ${t}: ${n}`);
  console.log(`SQL written to ${out}`);
  if (opts.dryRun || (opts.out && !opts.target)) return;
  const refused = refuseTarget(opts);
  if (refused) { console.error(refused); process.exit(2); }
  if (opts.target === LIVE_DB) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Write these rows into the LIVE database ${LIVE_DB}? Existing rows are kept. Type y to go on: `);
    rl.close();
    if (answer.trim().toLowerCase() !== 'y') { console.log('Stopped. Nothing written.'); return; }
  }
  const args = opts.target === 'local'
    ? ['wrangler', 'd1', 'execute', LIVE_DB, '--local', ...(opts.persistTo ? ['--persist-to', opts.persistTo] : []), '--file', out, '--yes']
    : ['wrangler', 'd1', 'execute', opts.target, '--remote', '--file', out, '--yes'];
  const r = spawnSync('npx', args, { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
