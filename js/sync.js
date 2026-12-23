// Moteur de synchronisation : instantané serveur + file locale + fusion à trois voies par fichier.
// Tout est écrit sur une seule branche (main) ; le verrou porte sur chaque fichier, pas sur la branche.
import { merge3, resolveConflict } from './merge.js';
import { isDataPath } from './model.js';
import { stableStringify, gitBlobSha, deepEqual, clone, pool } from './util.js';
import { StaleHeadError, NetworkError, AuthError, RateLimitError } from './backends/errors.js';

const MAX_ATTEMPTS = 6;

export class SyncEngine extends EventTarget {
  /**
   * @param {{backend, store, pushDelay?: number, lastWriterWins?: (path:string)=>boolean}} o
   *   lastWriterWins : fichiers pour lesquels un conflit est tranché en faveur de la version locale
   */
  constructor({ backend, store, pushDelay = 4000, lastWriterWins = () => false }) {
    super();
    this.backend = backend; this.store = store; this.pushDelay = pushDelay; this.lastWriterWins = lastWriterWins;
    this.signature = ''; // ex. initiales, préfixées aux messages de commit
    this.docs = new Map();      // path -> {sha, data}   (dernier état serveur connu = base de fusion)
    this.pending = new Map();   // path -> {path, baseSha, base, data, labels, ts}
    this.conflicts = new Map(); // path -> {path, base, mine, theirs, theirsSha, merged, fields, labels}
    this.head = null; this.etag = null;
    this.status = { online: true, syncing: false, lastSync: null, error: null, problems: [] };
    this.chain = Promise.resolve();
    this.pushTimer = null;
    this.retryAt = 0;
  }

  // ---------- état local ----------
  async load() {
    for (const { key, value } of await this.store.all('docs')) this.docs.set(key, value);
    for (const { key, value } of await this.store.all('pending')) this.pending.set(key, value);
    for (const { key, value } of await this.store.all('conflicts')) this.conflicts.set(key, value);
    this.head = (await this.store.get('kv', 'head')) ?? null;
    this.status.lastSync = (await this.store.get('kv', 'lastSync')) ?? null;
    this.emit('change');
  }

  /** Vue locale : serveur + modifications en attente. */
  files() {
    const m = new Map();
    for (const [p, d] of this.docs) m.set(p, d.data);
    for (const [p, q] of this.pending) { if (q.data === null) m.delete(p); else m.set(p, q.data); }
    return m;
  }

  get pendingCount() { return this.pending.size; }
  get conflictCount() { return this.conflicts.size; }

  emit(type) { this.dispatchEvent(new Event(type)); if (type !== 'status') this.dispatchEvent(new Event('status')); }
  setStatus(patch) { Object.assign(this.status, patch); this.dispatchEvent(new Event('status')); }

  /** Exécution séquentielle des opérations réseau. */
  run(fn) {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => {});
    return p;
  }

  // ---------- écriture locale ----------
  async write(path, data, label) {
    const now = Date.now();
    let p = this.pending.get(path);
    if (p) {
      p = { ...p, data: clone(data), labels: [...new Set([...(p.labels || []), label].filter(Boolean))], ts: now };
    } else {
      const doc = this.docs.get(path);
      p = { path, baseSha: doc?.sha ?? null, base: clone(doc?.data ?? null), data: clone(data), labels: label ? [label] : [], ts: now };
    }
    if (deepEqual(p.data, p.base)) { this.pending.delete(path); await this.store.del('pending', path); }
    else { this.pending.set(path, p); await this.store.put('pending', path, p); }
    this.emit('change');
    this.schedulePush();
  }

  /** Écritures groupées (import, initialisation) : un seul événement. */
  async writeMany(entries) {
    for (const { path, data, label } of entries) {
      const doc = this.docs.get(path);
      const prev = this.pending.get(path);
      const p = prev
        ? { ...prev, data: clone(data), labels: [...new Set([...(prev.labels || []), label].filter(Boolean))], ts: Date.now() }
        : { path, baseSha: doc?.sha ?? null, base: clone(doc?.data ?? null), data: clone(data), labels: label ? [label] : [], ts: Date.now() };
      this.pending.set(path, p);
      await this.store.put('pending', path, p);
    }
    this.emit('change');
    this.schedulePush(500);
  }

  async discardPending(path) {
    this.pending.delete(path); await this.store.del('pending', path); this.emit('change');
  }

  schedulePush(delay = this.pushDelay) {
    clearTimeout(this.pushTimer);
    if (this.disposed) return;
    this.pushTimer = setTimeout(() => { this.sync().catch(() => {}); }, delay);
    this.pushTimer?.unref?.(); // Node (tests) : ne pas bloquer la fin du processus
  }

  // ---------- réseau ----------
  async sync() {
    return this.run(async () => {
      if (Date.now() < this.retryAt) return;
      this.setStatus({ syncing: true });
      try {
        await this._pull();
        if (this.pending.size) await this._push();
        const now = new Date().toISOString();
        await this.store.put('kv', 'lastSync', now);
        this.setStatus({ online: true, error: null, lastSync: now });
      } catch (e) {
        this.handleError(e);
        throw e;
      } finally {
        this.setStatus({ syncing: false });
      }
    });
  }

  handleError(e) {
    if (e instanceof NetworkError) this.setStatus({ online: false, error: null });
    else if (e instanceof RateLimitError) { this.retryAt = e.retryAt || Date.now() + 60000; this.setStatus({ error: `Quota d’API atteint, reprise vers ${new Date(this.retryAt).toLocaleTimeString('fr-FR')}` }); }
    else if (e instanceof AuthError) this.setStatus({ error: e.message, auth: true });
    else this.setStatus({ error: e.message || String(e) });
  }

  async _pull(force = false) {
    const h = await this.backend.getHead(force ? null : this.etag);
    if (h.notModified) return false;
    this.etag = h.etag;
    if (h.sha === this.head && !force) return false;
    const problems = [];
    if (!h.sha) {
      for (const p of [...this.docs.keys()]) { this.docs.delete(p); await this.store.del('docs', p); }
    } else {
      const tree = (await this.backend.getTree(h.sha)).filter(e => isDataPath(e.path));
      const seen = new Set(tree.map(e => e.path));
      const todo = tree.filter(e => this.docs.get(e.path)?.sha !== e.sha);
      await pool(todo, 6, async e => {
        let text = await this.store.get('blobs', e.sha);
        if (text === undefined) { text = await this.backend.getBlob(e.sha); await this.store.put('blobs', e.sha, text); }
        let data;
        try { data = JSON.parse(text); } catch { problems.push(`JSON illisible : ${e.path}`); return; }
        const doc = { sha: e.sha, data };
        this.docs.set(e.path, doc);
        await this.store.put('docs', e.path, doc);
      });
      for (const p of [...this.docs.keys()]) if (!seen.has(p)) { this.docs.delete(p); await this.store.del('docs', p); }
    }
    this.head = h.sha;
    await this.store.put('kv', 'head', this.head);
    this.status.problems = problems;
    this.emit('change');
    return true;
  }

  async _push() {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await this._pull(true);
      const plan = [];
      for (const p of [...this.pending.values()]) {
        const doc = this.docs.get(p.path);
        const curSha = doc?.sha ?? null;
        let data = p.data;
        if (curSha !== p.baseSha) {
          let { merged, conflicts } = merge3(p.base, p.data, doc?.data ?? null);
          if (conflicts.length && this.lastWriterWins(p.path)) {
            merged = p.data === null ? null : { ...merged };
            if (merged) for (const k of conflicts) if (k in p.data) merged[k] = clone(p.data[k]); else delete merged[k];
            conflicts = [];
          }
          if (conflicts.length) {
            const c = { path: p.path, base: p.base, mine: p.data, theirs: doc?.data ?? null, theirsSha: curSha, merged, fields: conflicts, labels: p.labels, ts: Date.now() };
            this.conflicts.set(p.path, c); await this.store.put('conflicts', p.path, c);
            this.pending.delete(p.path); await this.store.del('pending', p.path);
            continue;
          }
          data = merged;
          if (deepEqual(data, doc?.data ?? null)) { this.pending.delete(p.path); await this.store.del('pending', p.path); continue; }
        }
        plan.push({ p, data, content: data === null ? null : stableStringify(data) });
      }
      this.emit('change');
      if (!plan.length) return;
      const labels = [...new Set(plan.flatMap(x => x.p.labels || []))];
      const sig = this.signature ? `[${this.signature}] ` : '';
      const headline = sig + (plan.length === 1 ? labels.join(' ; ') || plan[0].p.path : `${plan.length} fichiers modifiés`);
      const body = labels.length > 1 ? labels.map(l => `- ${l}`).join('\n') : '';
      let res;
      try {
        res = await this.backend.commit({ changes: plan.map(x => ({ path: x.p.path, content: x.content, exists: this.docs.has(x.p.path) })), expectedHead: this.head, headline, body });
      } catch (e) {
        if (e instanceof StaleHeadError) { this.etag = null; continue; }
        throw e;
      }
      for (const x of plan) {
        const path = x.p.path;
        let newDoc = null;
        if (x.content !== null) {
          const sha = await gitBlobSha(x.content);
          await this.store.put('blobs', sha, x.content);
          newDoc = { sha, data: clone(x.data) };
          this.docs.set(path, newDoc); await this.store.put('docs', path, newDoc);
        } else { this.docs.delete(path); await this.store.del('docs', path); }
        const cur = this.pending.get(path);
        if (cur && cur.ts === x.p.ts) { this.pending.delete(path); await this.store.del('pending', path); }
        else if (cur) {
          // modifié pendant l'envoi : rebaser sur la version tout juste publiée
          const upd = { ...cur, baseSha: newDoc?.sha ?? null, base: clone(newDoc?.data ?? null), labels: cur.labels };
          if (deepEqual(upd.data, upd.base)) { this.pending.delete(path); await this.store.del('pending', path); }
          else { this.pending.set(path, upd); await this.store.put('pending', path, upd); }
        }
      }
      // rebased : le commit ne descend pas directement de notre base (GitLab, fichiers d'autrui publiés entre-temps)
      this.head = res.rebased ? null : res.sha; this.etag = null;
      await this.store.put('kv', 'head', this.head);
      this.emit('change');
      if (this.pending.size) continue; // modifications arrivées pendant l'envoi
      return;
    }
    throw new Error('Synchronisation abandonnée après plusieurs tentatives (dépôt très sollicité)');
  }

  dispose() { clearTimeout(this.pushTimer); this.disposed = true; }

  // ---------- conflits ----------
  async resolve(path, choices) {
    const c = this.conflicts.get(path);
    if (!c) return;
    const data = resolveConflict(c.merged, c.mine, c.theirs, choices);
    this.conflicts.delete(path); await this.store.del('conflicts', path);
    const p = { path, baseSha: c.theirsSha, base: clone(c.theirs), data, labels: [...(c.labels || []), 'résolution de conflit'], ts: Date.now() };
    if (deepEqual(p.data, p.base)) { this.emit('change'); return; }
    this.pending.set(path, p); await this.store.put('pending', path, p);
    this.emit('change');
    this.schedulePush(500);
  }

  /** Repartir de zéro depuis le serveur (les modifications en attente sont conservées). */
  async resetCache() {
    await this.store.clear('docs'); this.docs.clear();
    this.head = null; this.etag = null; await this.store.del('kv', 'head');
    return this.sync();
  }
}
