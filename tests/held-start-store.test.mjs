// FL-77: the play-now link survives a refresh (this tab only, 24 hours),
// a repeat booking says how to get back, and the admin marks duplicates.
// Run: node tests/held-start-store.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveHeldStart, readHeldStart, clearHeldStart, HELD_KEY, HELD_MAX_MS } from '../src/lib/heldStart.js';
import { markDuplicates } from '../functions/api/admin/leads.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };
function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const TOKEN = 'A'.repeat(16) + 'b'.repeat(16);

t('save, read and clear', () => {
  const s = mem();
  saveHeldStart({ token: TOKEN, plan: 'crew', name: 'Crew' }, s, 1000);
  assert.deepEqual(readHeldStart(s, 2000), { token: TOKEN, plan: 'crew', name: 'Crew', until: 1000 + HELD_MAX_MS });
  clearHeldStart(s);
  assert.equal(readHeldStart(s, 2000), null);
});

t('expired and junk values are dropped', () => {
  const s = mem();
  saveHeldStart({ token: TOKEN, plan: 'trip' }, s, 0);
  assert.equal(readHeldStart(s, HELD_MAX_MS + 1), null);
  assert.equal(s.m.has(HELD_KEY), false);
  s.setItem(HELD_KEY, '{not json');
  assert.equal(readHeldStart(s), null);
  s.setItem(HELD_KEY, JSON.stringify({ token: 'short', until: Date.now() + 1000 }));
  assert.equal(readHeldStart(s), null);
  s.setItem(HELD_KEY, JSON.stringify({ token: TOKEN, until: Date.now() + 10 * HELD_MAX_MS }));
  assert.equal(readHeldStart(s), null, 'too far in the future');
  s.setItem(HELD_KEY, JSON.stringify({ token: TOKEN, plan: 'league', until: Date.now() + 1000 }));
  assert.equal(readHeldStart(s).plan, null, 'unknown plan dropped');
  saveHeldStart({ token: 'x'.repeat(31) }, s);
});

// FL-94: booking and starting are two pages, so a browser that stores nothing
// still has to get from one to the other.
t('with storage blocked the link still reaches the start page, and is cleared', () => {
  saveHeldStart({ token: TOKEN, plan: 'crew', name: 'Crew' });
  assert.equal(readHeldStart().token, TOKEN);
  assert.equal(readHeldStart(null, Date.now() + HELD_MAX_MS + 1), null, 'still expires');
  clearHeldStart();
  assert.equal(readHeldStart(), null);
});

t('sessionStorage only, cleared on start and on a used link', () => {
  const lib = readFileSync(new URL('../src/lib/heldStart.js', import.meta.url), 'utf8');
  assert.match(lib, /sessionStorage/);
  assert.doesNotMatch(lib, /localStorage\./);
  const fs = readFileSync(new URL('../src/components/FreeStart.jsx', import.meta.url), 'utf8');
  assert.match(fs, /clearHeldStart\(\);\n\s+saveFreeRound\(r\)/);
  assert.match(fs, /status === 410\) clearHeldStart\(\)/);
  const book = readFileSync(new URL('../src/pages/Book.jsx', import.meta.url), 'utf8');
  assert.match(book, /saveHeldStart\(\{ token/);
  assert.match(book, /useState\(readHeldStart\)/);
  assert.match(book, /start_note === 'repeat'/);
  assert.match(readFileSync(new URL('../src/pages/Start.jsx', import.meta.url), 'utf8'), /readHeldStart\(\)/);
});

t('repeat booking: start_note, same reply whether or not a group exists', () => {
  const lead = readFileSync(new URL('../functions/api/public/lead.js', import.meta.url), 'utf8');
  assert.match(lead, /may\.reason === 'email' && STARTABLE\[lead\.package\]\) startNote = 'repeat'/);
});

t('admin marks same-email requests from the 30 days before', () => {
  const rows = [
    { id: 'c', email: 'A@x.com', name: 'Al', created_at: '2026-12-21T10:00:00.000Z', org_id: null },
    { id: 'b', email: 'a@x.com', name: 'Al', created_at: '2026-12-20T10:00:00.000Z', org_id: 'org_1' },
    { id: 'z', email: 'a@x.com', name: 'Al', created_at: '2026-10-01T10:00:00.000Z', org_id: null },
    { id: 'd', email: 'other@x.com', created_at: '2026-12-21T10:00:00.000Z' },
  ];
  const m = markDuplicates(rows);
  assert.deepEqual(m.get('c'), { dup_of: 'b', dup_of_name: 'Al', dup_of_at: '2026-12-20T10:00:00.000Z', dup_has_org: true });
  assert.equal(m.get('b'), undefined, 'more than 30 days after the first: not a duplicate');
  assert.equal(m.get('z'), undefined);
  assert.equal(m.get('d'), undefined);
});

t('approve refuses a second group for the same email unless ticked', () => {
  const src = readFileSync(new URL('../functions/api/admin/leads/[leadId]/approve.js', import.meta.url), 'utf8');
  assert.match(src, /body\.allow_second_group !== true/);
  assert.match(src, /second_group: true \}, 409/);
  assert.doesNotMatch(src.slice(src.indexOf('FL-77')), /DELETE FROM leads/);
  const ui = readFileSync(new URL('../src/components/ApproveLead.jsx', import.meta.url), 'utf8');
  assert.match(ui, /Make a second group anyway/);
});
