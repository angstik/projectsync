// Adaptateur GitLab (API REST v4), gitlab.com ou instance auto-hébergée, utilisable directement depuis le
// navigateur avec un token (personnel, de projet ou de groupe ; portée « api »).
//
// Verrou optimiste : l'API de commit de GitLab ne sait pas exiger une tête de branche (pas d'équivalent de
// expectedHeadOid). Le contrat attendu par le moteur (« échouer si un des fichiers a changé depuis ma base »)
// est assuré ainsi :
//   1. relecture de la tête ; si elle a bougé, comparaison base → tête : un fichier commun = StaleHeadError
//      (le moteur relit, refusionne et retente) ; des fichiers différents = aucun conflit possible ;
//   2. commit avec last_commit_id = tête vérifiée sur chaque mise à jour / suppression : GitLab refuse si le
//      fichier a changé dans l'intervalle (fenêtre résiduelle de quelques millisecondes) ;
//   3. si le commit ne descend pas directement de la base, le moteur relit l'arbre (rebased: true).
import { utf8ToBase64 } from '../util.js';
import { StaleHeadError, AuthError, RateLimitError, NetworkError } from './errors.js';

const STALE_RE = /changed since you started editing|has been modified|already exists|does(?:n't| not) exist|could not update|could not be updated|not the latest|stale|outdated/i;

export class GitLabBackend {
  /**
   * @param {{host?:string, project:string, token?:string, auth?:{token:()=>Promise<string>, refresh:()=>Promise<void>}, branch?:string}} cfg
   *   project : chemin complet groupe/sous-groupe/projet ; token : jeton saisi ; auth : session OAuth (jeton renouvelable)
   */
  constructor(cfg) {
    this.auth = cfg.auth || null;
    this.host = String(cfg.host || 'https://gitlab.com').replace(/\/+$/, '');
    this.project = String(cfg.project).replace(/^\/+|\/+$/g, '');
    this.token = cfg.token;
    this.branch = cfg.branch || 'main';
    this.api = `${this.host}/api/v4`;
    this.p = `/projects/${encodeURIComponent(this.project)}`;
    this.kind = 'gitlab';
  }

  get label() { return `GitLab · ${this.project}`; }
  webUrl(path) { return `${this.host}/${this.project}${path ? `/-/blob/${this.branch}/${path}` : ''}`; }
  commitUrl(sha) { return `${this.host}/${this.project}/-/commit/${sha}`; }

  /** Appel brut ; session OAuth : un 401 déclenche un renouvellement du jeton puis une seule nouvelle tentative. */
  async send(path, { method = 'GET', body, headers = {} } = {}, retried = false) {
    const authH = this.auth ? { Authorization: `Bearer ${await this.auth.token()}` } : (this.token ? { 'PRIVATE-TOKEN': this.token } : {});
    let res;
    try {
      res = await fetch(path.startsWith('http') ? path : this.api + path, {
        method, cache: 'no-store',
        headers: { ...authH, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new NetworkError(); }
    if (res.status === 401 && this.auth && !retried) { await this.auth.refresh(); return this.send(path, { method, body, headers }, true); }
    return res;
  }

  async req(path, { method = 'GET', body, headers = {}, raw = false, text = false } = {}) {
    const res = await this.send(path, { method, body, headers });
    if (raw) return res;
    if (res.status === 401) throw new AuthError(this.auth ? 'Session GitLab expirée : reconnectez-vous avec GitLab' : 'Jeton GitLab invalide, expiré ou révoqué');
    if (res.status === 429) {
      const reset = Number(res.headers.get('ratelimit-reset')) * 1000 || Date.now() + 1000 * Number(res.headers.get('retry-after') || 60);
      throw new RateLimitError(undefined, reset);
    }
    if (!res.ok) {
      let msg = '';
      try { const j = await res.json(); msg = typeof j.message === 'string' ? j.message : JSON.stringify(j.message || j.error || ''); } catch { /* rien */ }
      if (res.status === 403) {
        if (/protected branch|not allowed to push|allowed to push/i.test(msg)) throw new AuthError(`Branche ${this.branch} protégée : le gestionnaire GitLab doit autoriser les Developers à y pousser (Paramètres › Dépôt › Branches protégées)`);
        if (/scope/i.test(msg)) throw new AuthError(`Portée du token insuffisante (« api » requise) : ${msg}`);
        throw new AuthError(`Droits insuffisants sur le projet GitLab${msg ? ` : ${msg}` : ''}`);
      }
      const err = new Error(`GitLab : ${res.status} ${msg}`.trim()); err.status = res.status; err.detail = msg; throw err;
    }
    if (text) return res.text();
    return res.status === 204 ? null : res.json();
  }

  /**
   * Identité du jeton. personal = compte nominatif (session OAuth ou jeton personnel) ; faux pour le compte
   * technique d'un jeton de projet ou de groupe (bot), commun à tous ceux qui l'utilisent.
   */
  async whoami() {
    const u = await this.req('/user');
    const bot = u.bot === true || /^(project|group)_\d+_bot/i.test(u.username || '');
    return { login: u.username, name: u.name || u.username, id: u.id, email: u.email || u.public_email || '', bot, personal: !!this.auth || !bot };
  }

  /** Droits : Reporter (20) lecture, Developer (30) écriture, Maintainer (40) administration. */
  async repoInfo() {
    const r = await this.req(this.p);
    const lvl = Math.max(r.permissions?.project_access?.access_level || 0, r.permissions?.group_access?.access_level || 0);
    // permissions absentes (ex. administrateur d'instance) : on n'en déduit rien de restrictif
    const known = !!r.permissions && (r.permissions.project_access || r.permissions.group_access);
    const push = known ? lvl >= 30 : true;
    return { permissions: { pull: true, push, maintain: known ? lvl >= 40 : true, admin: known ? lvl >= 40 : true, owner: known && lvl >= 50 }, private: r.visibility === 'private', defaultBranch: r.default_branch };
  }

  /** Tête de branche. {sha:null} si le projet est vide ou la branche absente. */
  async getHead(etag) {
    const res = await this.send(`${this.p}/repository/branches/${encodeURIComponent(this.branch)}`, { headers: etag ? { 'If-None-Match': etag } : {} });
    if (res.status === 304) return { notModified: true, etag };
    if (res.status === 404) return { sha: null, etag: null };
    if (res.status === 401) throw new AuthError(this.auth ? 'Session GitLab expirée : reconnectez-vous avec GitLab' : 'Jeton GitLab invalide, expiré ou révoqué');
    if (res.status === 403) throw new AuthError('Droits insuffisants sur le projet GitLab');
    if (res.status === 429) throw new RateLimitError(undefined, Number(res.headers.get('ratelimit-reset')) * 1000 || Date.now() + 60000);
    if (!res.ok) throw new Error(`GitLab : ${res.status} lecture de la branche ${this.branch}`);
    const j = await res.json();
    return { sha: j.commit?.id || null, etag: res.headers.get('etag') };
  }

  /** Liste récursive des fichiers d'un commit : [{path, sha}] (sha = SHA du blob Git, comme sur GitHub). */
  /** Membres du projet, y compris hérités des groupes : [{id, username, name, level}]. */
  async members() {
    const out = [];
    for (let page = 1; page < 50; page++) {
      const list = await this.req(`${this.p}/members/all?per_page=100&page=${page}`);
      out.push(...list.map(m => ({ id: m.id, username: m.username, name: m.name, level: m.access_level, bot: !!m.bot })));
      if (list.length < 100) break;
    }
    return out;
  }

  /** Branche protégée ? */
  async branchProtected() {
    const j = await this.req(`${this.p}/repository/branches/${encodeURIComponent(this.branch)}`);
    return !!j.protected;
  }

  async getTree(commitSha) {
    const out = [];
    for (let page = 1; page < 1000; page++) {
      const res = await this.send(`${this.p}/repository/tree?ref=${encodeURIComponent(commitSha)}&recursive=true&per_page=100&page=${page}`);
      if (res.status === 404) break; // projet vide
      if (!res.ok) { await this.req(`${this.p}/repository/tree?ref=${encodeURIComponent(commitSha)}&recursive=true&per_page=100&page=${page}`); break; } // erreur normalisée
      const list = await res.json();
      for (const e of list) if (e.type === 'blob') out.push({ path: e.path, sha: e.id });
      const next = res.headers.get('x-next-page');
      if (next === '' || list.length < 100) break;
      if (next && +next !== page + 1) page = +next - 1;
    }
    return out;
  }

  async getBlob(sha) {
    return this.req(`${this.p}/repository/blobs/${sha}/raw`, { text: true });
  }

  /** Chemins modifiés entre deux commits. */
  async changedPaths(from, to) {
    const j = await this.req(`${this.p}/repository/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&straight=true`);
    const s = new Set();
    for (const d of j.diffs || []) { if (d.old_path) s.add(d.old_path); if (d.new_path) s.add(d.new_path); }
    return { paths: s, complete: !j.compare_timeout && !(j.diffs || []).some(d => d.too_large) };
  }

  /**
   * Commit atomique multi-fichiers sur la branche, refusé si un des fichiers a changé depuis expectedHead.
   * @param {{changes:{path:string, content:string|null, exists?:boolean}[], expectedHead:string|null, headline:string, body?:string}} p
   */
  async commit({ changes, expectedHead, headline, body = '' }) {
    if (!changes.length) return { sha: expectedHead };
    let head = expectedHead;
    if (expectedHead) {
      const cur = await this.getHead();
      if (!cur.sha) throw new StaleHeadError('La branche a disparu');
      if (cur.sha !== expectedHead) {
        const { paths, complete } = await this.changedPaths(expectedHead, cur.sha);
        if (!complete || changes.some(c => paths.has(c.path))) throw new StaleHeadError('Fichiers modifiés entre-temps');
        head = cur.sha;
      }
    } else {
      const cur = await this.getHead();
      if (cur.sha) throw new StaleHeadError('Le projet n’est plus vide');
    }
    const actions = changes.map(c => {
      const exists = c.exists ?? true;
      if (c.content === null) return { action: 'delete', file_path: c.path, ...(head ? { last_commit_id: head } : {}) };
      return { action: exists && head ? 'update' : 'create', file_path: c.path, content: utf8ToBase64(c.content), encoding: 'base64', ...(exists && head ? { last_commit_id: head } : {}) };
    }).filter(a => !(a.action === 'delete' && !head));
    if (!actions.length) return { sha: expectedHead };
    let j;
    try {
      j = await this.req(`${this.p}/repository/commits`, {
        method: 'POST',
        body: { branch: this.branch, commit_message: body ? `${headline.slice(0, 250)}\n\n${body}` : headline.slice(0, 250), actions },
      });
    } catch (e) {
      if (e.status === 400 && STALE_RE.test(e.detail || e.message)) throw new StaleHeadError(e.detail || e.message);
      throw e;
    }
    // d'autres fichiers ont pu être publiés entre la base et ce commit : le moteur relira l'arbre
    const rebased = !!expectedHead && (j.parent_ids?.[0] !== expectedHead);
    return { sha: j.id, rebased };
  }

  async history(path, limit = 30) {
    const list = await this.req(`${this.p}/repository/commits?ref_name=${encodeURIComponent(this.branch)}&path=${encodeURIComponent(path)}&per_page=${limit}`);
    return list.map(c => ({ sha: c.id, message: c.message, date: c.authored_date || c.created_at, author: c.author_name || '', url: c.web_url }));
  }

  /** Version d'un fichier à un commit donné (pour l'historique). */
  async fileAt(path, sha) {
    return this.req(`${this.p}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(sha)}`, { text: true });
  }
}
