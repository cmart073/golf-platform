// A small stand-in for the browser's IndexedDB, for tests in node: only what
// src/offline/store.js uses. Transactions on one store run one at a time and
// count only once complete. phone.full: nothing more can be stored.
// phone.broken: the database doesn't open.
export const phone = { full: false, broken: false };
const dbs = new Map();
const later = (f) => setTimeout(f, 0);


function transaction(store, mode) {
  const tx = { state: 'waiting' };
  let work = null; let todo = []; let open = 0;
  const settle = () => later(() => { if (tx.state === 'on' && !open && !todo.length) { store.rows = work; store.next = tx.next; end('done'); tx.oncomplete?.(); } });
  const end = (state) => { tx.state = state; store.queue.shift(); store.queue[0]?.begin(); };
  const fail = (e) => { if (tx.state === 'done' || tx.state === 'aborted') return; tx.error = e; end('aborted'); later(() => tx.onabort?.()); };
  const ask = (run) => {
    if (tx.state === 'done' || tx.state === 'aborted') throw new Error('TransactionInactiveError');
    const r = {};
    const go = () => {
      open += 1;
      later(() => {
        if (tx.state !== 'on') return;
        try { r.result = run(); open -= 1; r.onsuccess?.({}); settle(); } catch (e) { r.error = e; r.onerror?.({}); fail(e); }
      });
    };
    if (tx.state === 'on') go(); else todo.push(go);
    return r;
  };
  tx.begin = () => { tx.state = 'on'; work = new Map(store.rows); tx.next = store.next; const t = todo; todo = []; t.forEach((f) => f()); settle(); };
  tx.abort = () => { if (tx.state === 'done' || tx.state === 'aborted') throw new Error('InvalidStateError'); fail(null); };
  const canWrite = () => { if (mode !== 'readwrite') throw new Error('ReadOnlyError'); };
  tx.objectStore = () => ({
    get: (k) => ask(() => structuredClone(work.get(k))),
    getAll: () => ask(() => [...work.values()].map((v) => structuredClone(v))),
    delete: (k) => ask(() => { canWrite(); work.delete(k); }),
    put: (v) => { const row = structuredClone(v); return ask(() => {
      canWrite();
      if (phone.full) throw new Error('QuotaExceededError');
      let k = row[store.key];
      if (k === undefined) { k = tx.next; row[store.key] = k; }
      tx.next = Math.max(tx.next, Number(k) + 1 || 0);
      work.set(k, row);
      return k;
    }); },
  });
  store.queue.push(tx);
  if (store.queue.length === 1) later(() => tx.state === 'waiting' && tx.begin());
  return tx;
}

globalThis.indexedDB = {
  open(name) {
    const r = {};
    later(() => {
      if (phone.broken) { r.error = new Error('UnknownError'); r.onerror?.({}); return; }
      const isNew = !dbs.has(name);
      if (isNew) dbs.set(name, new Map());
      const stores = dbs.get(name);
      r.result = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s, o) => { stores.set(s, { key: o.keyPath, rows: new Map(), next: 1, queue: [] }); return { createIndex() {} }; },
        transaction: (s, mode) => transaction(stores.get(s), mode),
        close() {},
      };
      if (isNew) r.onupgradeneeded?.({});
      r.onsuccess?.({});
    });
    return r;
  },
};
// What is really on the phone, as the next visit would find it.
export const stored = (name, store) => [...(dbs.get(name)?.get(store)?.rows.values() || [])];
