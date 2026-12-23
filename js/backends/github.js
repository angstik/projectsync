// Adaptateur GitHub (API REST + GraphQL), utilisable directement depuis le navigateur avec un token.
import { utf8ToBase64, base64ToUtf8 } from '../util.js';

import { StaleHeadError, AuthError, RateLimitError, NetworkError } from './errors.js';

export { StaleHeadError, AuthError, RateLimitError, NetworkError }; // compatibilité

export class GitHubBackend {
  /** @param {{owner:string, repo:string, token:string, branch?:string, apiBase?:string}} cfg */
  constructor(cfg) {
    this.owner = cfg.owner; this.repo = cfg.repo; this.token = cfg.token;
    this.branch = cfg.branch || 'main';
    this.api = (cfg.apiBase || 'https://api.github.com').replace(/\/$/, '');
    this.kind = 'github';
  }

  get label() { return `GitHub · ${this.owner}/${this.repo}`; }
  webUrl(path) { return `https://github.com/${this.owner}/${this.repo}${path ? `/blob/${this.branch}/${path}` : ''}`; }
  commitUrl(sha) { return `https://github.com/${this.owner}/${this.repo}/commit/${sha}`; }

  async req(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
    let res;
    try {
      res = await fetch(path.startsWith('http') ? path : this.api + path, {
        method, cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new NetworkError(); }
    if (raw) return res;
    if (res.status === 401) throw new AuthError('Token invalide ou expiré');
    if ((res.status === 403 || res.status === 429) && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after'))) {
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 || Date.now() + 1000 * Number(res.headers.get('retry-after') || 60);
      throw new RateLimitError(undefined, reset);
    }
    if (!res.ok) {
      let msg = `${res.status}`;
      try { const j = await res.json(); msg += ` ${j.message || ''}`; } catch { /* rien */ }
      const err = new Error(`GitHub : ${msg}`); err.status = res.status; throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  async whoami() {
    const u = await this.req('/user');
    return { login: u.login, name: u.name || u.login };
  }

  async repoInfo() {
    const r = await this.req(`/repos/${this.owner}/${this.repo}`);
    return { permissions: r.permissions || {}, private: r.private, defaultBranch: r.default_branch };
  }

  /** Tête de branche. Renvoie {sha:null} si le dépôt est vide ou la branche absente. */
  /** Branche protégée (règle de protection ou ruleset) ? */
  async branchProtected() {
    const j = await this.req(`/repos/${this.owner}/${this.repo}/branches/${this.branch}`);
    return !!j.protected;
  }

  async getHead(etag) {
    const res = await this.req(`/repos/${this.owner}/${this.repo}/git/ref/heads/${this.branch}`, { raw: true, headers: etag ? { 'If-None-Match': etag } : {} })
      .catch(e => { throw e; });
    if (res.status === 304) return { notModified: true, etag };
    if (res.status === 404 || res.status === 409) return { sha: null, etag: null };
    if (res.status === 401) throw new AuthError('Token invalide ou expiré');
    if (!res.ok) {
      if ((res.status === 403 || res.status === 429)) throw new RateLimitError(undefined, Number(res.headers.get('x-ratelimit-reset')) * 1000 || Date.now() + 60000);
      throw new Error(`GitHub : ${res.status} lecture de la branche ${this.branch}`);
    }
    const j = await res.json();
    return { sha: j.object.sha, etag: res.headers.get('etag') };
  }

  /** Liste récursive des fichiers d'un commit : [{path, sha}] */
  async getTree(commitSha) {
    const c = await this.req(`/repos/${this.owner}/${this.repo}/git/commits/${commitSha}`);
    const t = await this.req(`/repos/${this.owner}/${this.repo}/git/trees/${c.tree.sha}?recursive=1`);
    if (t.truncated) console.warn('Arbre tronqué par GitHub : dépôt trop volumineux');
    return t.tree.filter(e => e.type === 'blob').map(e => ({ path: e.path, sha: e.sha }));
  }

  async getBlob(sha) {
    const b = await this.req(`/repos/${this.owner}/${this.repo}/git/blobs/${sha}`);
    return b.encoding === 'base64' ? base64ToUtf8(b.content) : b.content;
  }

  /**
   * Commit atomique multi-fichiers sur la branche, uniquement si la tête vaut expectedHead.
   * @param {{changes:{path:string, content:string|null}[], expectedHead:string|null, headline:string, body?:string}} p
   */
  async commit({ changes, expectedHead, headline, body = '' }) {
    if (!expectedHead) return this.commitOnEmpty({ changes, headline, body });
    const additions = changes.filter(c => c.content !== null).map(c => ({ path: c.path, contents: utf8ToBase64(c.content) }));
    const deletions = changes.filter(c => c.content === null).map(c => ({ path: c.path }));
    const query = `mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`;
    const input = {
      branch: { repositoryNameWithOwner: `${this.owner}/${this.repo}`, branchName: this.branch },
      message: { headline: headline.slice(0, 250), body },
      expectedHeadOid: expectedHead,
      fileChanges: { additions, deletions },
    };
    const j = await this.req('/graphql', { method: 'POST', body: { query, variables: { input } } });
    if (j.errors?.length) {
      const msg = j.errors.map(e => e.message).join(' ; ');
      if (/expected|head|point to|stale/i.test(msg)) throw new StaleHeadError(msg);
      if (/resource not accessible|permission|forbidden/i.test(msg)) throw new AuthError(`Droits insuffisants : ${msg}`);
      throw new Error(`GitHub GraphQL : ${msg}`);
    }
    return { sha: j.data.createCommitOnBranch.commit.oid };
  }

  /** Dépôt vide : le premier fichier passe par l'API contents (crée la branche), le reste en commit groupé. */
  async commitOnEmpty({ changes, headline, body }) {
    const adds = changes.filter(c => c.content !== null);
    if (!adds.length) return { sha: null };
    const [first, ...rest] = adds;
    const r = await this.req(`/repos/${this.owner}/${this.repo}/contents/${first.path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'PUT', body: { message: headline, content: utf8ToBase64(first.content), branch: this.branch },
    });
    let sha = r.commit.sha;
    if (rest.length) sha = (await this.commit({ changes: rest, expectedHead: sha, headline, body })).sha;
    return { sha };
  }

  async history(path, limit = 30) {
    const list = await this.req(`/repos/${this.owner}/${this.repo}/commits?sha=${this.branch}&path=${encodeURIComponent(path)}&per_page=${limit}`);
    return list.map(c => ({
      sha: c.sha, message: c.commit.message, date: c.commit.author?.date,
      author: c.author?.login || c.commit.author?.name || '', url: c.html_url,
    }));
  }

  /** Version d'un fichier à un commit donné (pour l'historique). */
  async fileAt(path, sha) {
    const r = await this.req(`/repos/${this.owner}/${this.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`);
    return base64ToUtf8(r.content);
  }
}
