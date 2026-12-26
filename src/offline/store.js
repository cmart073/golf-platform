// FL-84: what this phone keeps while it scores (IndexedDB).
//
//   rows   taps not on the server yet (src/offline/outbox.js). Same database
//          as before FL-84, so scores waiting on a phone when it updates are
//          picked up, not lost.
//   cards  the last scorecard this phone saw for each link, so it can open
//          with no signal.
//
// Where the browser gives no IndexedDB (some private windows, or tests in
// node), both live in memory: nothing survives a reload, but every score is
// still sent.
const ROWS_DB = 'golf-platform-offline';
const ROWS = 'submissions';
const CARDS_DB = 'fairways-cards';
const CARDS = 'cards';
const OPEN_MS = 4000;
const KEEP_CARDS = 12;

const reqDone = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

function opener(name, setup) {
  let p = null;
  return {
    get() {
      if (p) return p;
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
      p.catch(() => { p = null; });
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

let memory = null; // { rows: Map, next } once IndexedDB has let us down
const inMemory = () => { memory ||= { rows: new Map(), next: 1 }; return memory; };
const copy = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

async function rowsTx(mode, work) {
  for (let i = 0; i < 2; i++) {
    let db;
    try { db = await rowsDb.get(); } catch { break; }
    try {
      const tx = db.transaction(ROWS, mode);
      const done = new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error || new Error('aborted')); });
      done.catch(() => {});
      const out = await work(tx.objectStore(ROWS));
      await done; // on the phone's disk before anyone is told it's saved
      return { out };
    } catch { rowsDb.reset(); } // the browser dropped the connection: once more
  }
  return null;
}

const byId = (a, b) => a.id - b.id;

export async function listRows() {
  if (!memory) {
    const r = await rowsTx('readonly', (s) => reqDone(s.getAll()));
    if (r) return r.out.sort(byId);
  }
  return [...inMemory().rows.values()].map(copy).sort(byId);
}

// Read and change the rows in one step, so two tabs or a save during a send
// can't overwrite each other. change(rows) must answer straight away with
// { put: [row, ...], del: [id, ...], out }. A new row (no id) gets its id.
export async function editRows(change) {
  if (!memory) {
    const r = await rowsTx('readwrite', async (s) => {
      const { put = [], del = [], out } = change((await reqDone(s.getAll())).sort(byId)) || {};
      for (const id of del) await reqDone(s.delete(id));
      for (const row of put) row.id = await reqDone(s.put(row));
      return out;
    });
    if (r) return r.out;
  }
  const m = inMemory();
  const { put = [], del = [], out } = change([...m.rows.values()].map(copy).sort(byId)) || {};
  for (const id of del) m.rows.delete(id);
  for (const row of put) { if (row.id == null) row.id = m.next++; m.rows.set(row.id, copy(row)); }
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
