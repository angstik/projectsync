// Stockage local : IndexedDB dans le navigateur, mémoire pour les tests.
// Magasins : kv (réglages), blobs (sha -> texte), docs (instantané serveur), pending (file d'envoi), conflicts.

export const STORES = ['kv', 'blobs', 'docs', 'pending', 'conflicts'];

export class MemoryStore {
  constructor() { this.s = Object.fromEntries(STORES.map(n => [n, new Map()])); }
  async get(store, key) { const v = this.s[store].get(key); return v === undefined ? undefined : structuredClone(v); }
  async put(store, key, value) { this.s[store].set(key, structuredClone(value)); }
  async del(store, key) { this.s[store].delete(key); }
  async all(store) { return [...this.s[store].entries()].map(([key, value]) => ({ key, value: structuredClone(value) })); }
  async clear(store) { this.s[store].clear(); }
}

export class IDBStore {
  constructor(name) { this.name = name; this.dbp = null; }
  open() {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.name, 1);
        req.onupgradeneeded = () => { for (const n of STORES) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('Base locale bloquée par un autre onglet'));
      });
    }
    return this.dbp;
  }
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const os = t.objectStore(store);
      let result;
      Promise.resolve(fn(os)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction annulée'));
    });
  }
  async get(store, key) {
    return this.tx(store, 'readonly', os => new Promise(r => { const q = os.get(key); q.onsuccess = () => r(q.result); }));
  }
  async put(store, key, value) { return this.tx(store, 'readwrite', os => { os.put(value, key); }); }
  async del(store, key) { return this.tx(store, 'readwrite', os => { os.delete(key); }); }
  async clear(store) { return this.tx(store, 'readwrite', os => { os.clear(); }); }
  async all(store) {
    return this.tx(store, 'readonly', os => new Promise(r => {
      const out = [];
      const q = os.openCursor();
      q.onsuccess = () => { const c = q.result; if (c) { out.push({ key: c.key, value: c.value }); c.continue(); } else r(out); };
    }));
  }
  async destroy() {
    const db = await this.open(); db.close(); this.dbp = null;
    await new Promise((res, rej) => { const q = indexedDB.deleteDatabase(this.name); q.onsuccess = res; q.onerror = () => rej(q.error); q.onblocked = res; });
  }
}
