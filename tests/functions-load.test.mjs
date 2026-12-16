// Loads every Pages Function module so a bad import path fails CI instead
// of failing the Cloudflare Functions build. Run: node tests/functions-load.test.mjs
import { readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'functions');
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js')) files.push(p);
  }
})(root);

let failed = 0;
for (const f of files) {
  try { await import(pathToFileURL(f).href); }
  catch (e) { failed++; console.log('FAIL', f.slice(root.length + 1), '\n  ', e.message.split('\n')[0]); }
}
if (failed) { console.log(`\n${failed} of ${files.length} function files failed to load`); process.exit(1); }
console.log(`All ${files.length} function files load`);
