// FL-84: what this phone keeps while it scores (IndexedDB).
//
//   rows   taps not on the server yet (src/offline/outbox.js). Same database
//          as before FL-84, so scores waiting on a phone when it updates are
//          picked up, not lost.
//   cards  the last scorecard this phone saw for each link, so it can open
//          with no signal.
//
// When the phone can't store something (no room left, some private windows),
// it stays in this page's memory and is marked "loose": it still sends, but
// is gone if the page closes first, so the page says to stay open. Every
// later change tries to get it onto the phone after all.
const ROWS_DB = 'golf-platform-offline';
const ROWS = 'submissions';
const CARDS_DB = 'fairways-cards';
const CARDS = 'cards';
const OPEN_MS = 4000;
const REST_MS = 15_000; // after a failed open, don't make every tap wait for another
const KEEP_CARDS = 12;

const reqDone = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

function opener(name, setup) {
  let p = null;
  let restUntil = 0;
  return {
    get() {
      if (p) return p;
      if (Date.now() < restUntil) return Promise.reject(new Error('IndexedDB did not open'));
      p = new Promise((ok, no) => {
        if (typeof indexedDB === 'undefined') { no(new Error('no IndexedDB')); return; }
        const t = setTimeout(() => no(new Error('IndexedDB did not open')), OPEN_MS);
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => setup(r.result);
        r.onerror = () => { clearTimeout(t); no(r.error); };
        r.onsuccess = () => {
          clearTimeout(t);
          r.result.onclose = () => { p = null; };
          r.result.onversionchange = () => { r.result.close(); p = null; };
          ok(r.result);
        };
      });
      p.catch(() => { p = null; restUntil = Date.now() + REST_MS; });
      return p;
    },
    reset() { p = null; },
  };
}

const rowsDb = opener(ROWS_DB, (db) => {
  if (db.objectStoreNames.contains(ROWS)) return;
  const s = db.createObjectStore(ROWS, { keyPath: 'id', autoIncrement: true });
  s.createIndex('dedup_key', 'dedup_key', { unique: false });
  s.createIndex('status', 'status', { unique: false });
});
const cardsDb = opener(CARDS_DB, (db) => {
  if (!db.objectStoreNames.contains(CARDS)) db.createObjectStore(CARDS, { keyPath: 'token' });
});

const copy = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const byId = (a, b) => a.id - b.id;

// What the phone could not store, laid over what it did: id -> the row as it
// is now, or null for one that is gone.
const loose = new Map();
let onDisk = []; // as last read, for when even reading fails
// Ids for rows born in memory: after every other one, and not the same in
// two tabs.
let lastId = 1e12;
const newRowId = (rows) => { lastId = Math.max(lastId, ...rows.map((r) => r.id)) + 1 + Math.floor(Math.random() * 1e6); return lastId; };

// A row is only "loose" to the scorer when its scores aren't on the phone.
// When it was last tried, or why it was refused, is no loss.
const holds = (r) => JSON.stringify([r?.cells, r?.body]);
function merged(disk) {
  const all = new Map(disk.map((r) => [r.id, r]));
  for (const [id, row] of loose) {
    if (!row) { all.delete(id); continue; }
    const safe = holds(all.get(id)) === holds(row);
    all.set(id, copy(row));
    if (safe) delete all.get(id).loose; else all.get(id).loose = true;
  }
  return [...all.values()].sort(byId);
}

async function rowsTx(mode, work) {
  for (let i = 0; i < 2; i++) {
    let db;
    try { db = await rowsDb.get(); } catch { break; }
    let tx = null;
    try {
      tx = db.transaction(ROWS, mode);
      const done = new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error || new Error('aborted')); });
      done.catch(() => {});
      const out = await work(tx.objectStore(ROWS));
      await done; // on the phone's disk before anyone is told it's saved
      return { out };
    } catch {
      try { tx?.abort(); } catch { /* already over */ }
      rowsDb.reset(); // the browser may have dropped the connection: once more
    }
  }
  return null;
}

async function readDisk() {
  const r = await rowsTx('readonly', (s) => reqDone(s.getAll()));
  if (r) onDisk = r.out;
  return onDisk.map(copy);
}

// For tests: as if the browser closed the database under us.
export function dropConnection() { rowsDb.reset(); }

export async function listRows() {
  return merged(await readDisk());
}

// Is anything here only as long as this page is open?
export const anyLoose = () => merged(onDisk).some((r) => r.loose);

// Read and change the rows in one step, so two tabs or a save during a send
// can't overwrite each other. change(rows) must answer straight away with
// { put: [row, ...], del: [id, ...], out }, and may be asked twice. A new
// row (no id) gets its id. A row that is only in memory has loose: true.
export async function editRows(change) {
  let taken = []; // what this step puts on the phone from memory
  const r = await rowsTx('readwrite', async (s) => {
    const disk = await reqDone(s.getAll());
    taken = [...loose];
    const { put = [], del = [], out } = change(merged(disk)) || {};
    const kept = taken.filter(([id]) => !put.some((x) => x.id === id) && !del.includes(id));
    for (const id of [...del, ...kept.filter(([, row]) => !row).map(([id]) => id)]) await reqDone(s.delete(id));
    for (const row of [...kept.filter(([, row]) => row).map(([, row]) => copy(row)), ...put]) {
      delete row.loose;
      row.id = await reqDone(s.put(row));
    }
    return out;
  });
  if (r) {
    for (const [id, row] of taken) if (loose.get(id) === row) loose.delete(id);
    return r.out;
  }
  const rows = merged(await readDisk());
  const { put = [], del = [], out } = change(rows) || {};
  for (const id of del) loose.set(id, null);
  // A full phone can still delete: what has been sent must not come back.
  const gone = [...loose].filter(([, row]) => !row).map(([id]) => id);
  if (gone.length && await rowsTx('readwrite', async (s) => { for (const id of gone) await reqDone(s.delete(id)); })) {
    for (const id of gone) if (loose.get(id) === null) loose.delete(id);
  }
  for (const row of put) {
    if (row.id == null) row.id = newRowId(rows);
    row.loose = true;
    loose.set(row.id, copy(row));
  }
  return out;
}

const cardMemory = new Map();

async function cardsTx(mode, work) {
  try {
    const db = await cardsDb.get();
    return await work(db.transaction(CARDS, mode).objectStore(CARDS));
  } catch { cardsDb.reset(); return undefined; }
}

export async function getCard(token) {
  const got = await cardsTx('readonly', (s) => reqDone(s.get(token)));
  return got?.ctx || cardMemory.get(token) || null;
}

export async function putCard(token, ctx) {
  cardMemory.set(token, ctx);
  await cardsTx('readwrite', async (s) => {
    await reqDone(s.put({ token, ctx, at: Date.now() }));
    const all = await reqDone(s.getAll());
    all.sort((a, b) => b.at - a.at);
    for (const old of all.slice(KEEP_CARDS)) await reqDone(s.delete(old.token));
  });
}

export async function dropCard(token) {
  cardMemory.delete(token);
  await cardsTx('readwrite', (s) => reqDone(s.delete(token)));
}
