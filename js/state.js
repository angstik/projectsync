// État global de l'application, connexion au dépôt de données et opérations métier.
import { IDBStore } from './store.js';
import { SyncEngine } from './sync.js';
import { GitHubBackend } from './backends/github.js';
import { GitLabBackend } from './backends/gitlab.js';
import { refreshGitLabToken } from './oauth.js';
import {
  buildModel, paths, blockDef, statusDef, defaultWorkspace, nextDecisionRef, newPersonId, newCommitteeId, newProjectId, newItemId, INITIALS_RE, contributor,
} from './model.js';
import { rankBetween, compareRank, clone, ulid } from './util.js';

const CFG_KEY = 'projectsync:config';
const TOKEN_SESSION_KEY = 'projectsync:token';
const OAUTH_SESSION_KEY = 'projectsync:oauth';

export const S = {
  cfg: null, backend: null, engine: null, store: null,
  user: null, perms: { pull: true, push: false, admin: false },
  model: buildModel(new Map()),
  view: { name: 'overview', id: null },
  settingsTab: 'profil',
  filters: { q: '', theme: '', owner: '', contributor: '', status: '', critical: false, mine: false, overdue: false, hideDone: false, showDeleted: false },
  showArchived: false,
  highlight: null,
  render: () => {},
  installPrompt: null,
};

// ---------- configuration locale ----------
export function loadConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
    if (!c) return null;
    if (c.provider === 'demo') { // ancien mode démo (v1.0/v1.1), retiré : nettoyage
      localStorage.removeItem(CFG_KEY);
      try { indexedDB.deleteDatabase('projectsync:demo'); indexedDB.deleteDatabase('projectsync:demo-repo'); } catch { /* sans effet */ }
      return null;
    }
    if (!c.token) c.token = sessionStorage.getItem(TOKEN_SESSION_KEY) || '';
    if (c.auth === 'oauth' && !c.oauth) { try { c.oauth = JSON.parse(sessionStorage.getItem(OAUTH_SESSION_KEY) || 'null'); } catch { c.oauth = null; } }
    return c;
  } catch { return null; }
}

export function saveConfig(cfg) {
  const { token, oauth, remember, ...rest } = cfg;
  localStorage.setItem(CFG_KEY, JSON.stringify(remember ? { ...rest, remember, token, oauth } : { ...rest, remember: false }));
  if (remember) { sessionStorage.removeItem(TOKEN_SESSION_KEY); sessionStorage.removeItem(OAUTH_SESSION_KEY); }
  else { sessionStorage.setItem(TOKEN_SESSION_KEY, token || ''); if (oauth) sessionStorage.setItem(OAUTH_SESSION_KEY, JSON.stringify(oauth)); }
}

export function clearConfig() {
  localStorage.removeItem(CFG_KEY);
  sessionStorage.removeItem(TOKEN_SESSION_KEY);
}

export const dbName = cfg => (cfg.provider === 'gitlab'
  ? `projectsync:gitlab:${hostOf(cfg.host)}/${cfg.owner}/${cfg.repo}`
  : `projectsync:${cfg.provider}:${cfg.owner}/${cfg.repo}`).toLowerCase();
export const hostOf = h => { try { return new URL(h || 'https://gitlab.com').host; } catch { return String(h || ''); } };

export function makeBackend(cfg) {
  if (cfg.provider === 'github') return new GitHubBackend({ owner: cfg.owner, repo: cfg.repo, token: cfg.token, branch: 'main' });
  if (cfg.provider === 'gitlab') {
    return new GitLabBackend({ host: cfg.host || 'https://gitlab.com', project: `${cfg.owner}/${cfg.repo}`, branch: 'main',
      ...(cfg.auth === 'oauth' ? { auth: oauthSession(cfg) } : { token: cfg.token }) });
  }
  throw new Error(`Fournisseur non pris en charge : ${cfg.provider}`);
}

/**
 * Session OAuth GitLab : jeton d'accès renouvelé une minute avant expiration ou sur refus (401). Un seul
 * renouvellement à la fois, y compris entre onglets (verrou Web Locks), le jeton de renouvellement étant à
 * usage unique ; un onglet qui arrive après un renouvellement reprend les jetons enregistrés.
 */
function oauthSession(cfg) {
  let inflight = null;
  const latest = () => { const c = loadConfig(); return c?.auth === 'oauth' && c.oauth?.access ? c.oauth : null; };
  const refresh = () => (inflight ||= (async () => {
    const run = async () => {
      const l = latest();
      if (l && l.refresh !== cfg.oauth?.refresh && l.expiresAt > Date.now() + 60000) { cfg.oauth = l; return; } // déjà renouvelé ailleurs
      cfg.oauth = await refreshGitLabToken({ ...cfg, oauth: l || cfg.oauth });
      saveConfig(cfg);
    };
    if (navigator.locks?.request) await navigator.locks.request('projectsync-gitlab-oauth', run); else await run();
  })().finally(() => { inflight = null; }));
  return {
    async token() {
      const l = latest(); if (l && l.expiresAt > (cfg.oauth?.expiresAt || 0)) cfg.oauth = l;
      if (!cfg.oauth?.access || cfg.oauth.expiresAt < Date.now() + 60000) await refresh();
      return cfg.oauth.access;
    },
    refresh,
  };
}

/** Vérifie l'accès au dépôt et renvoie {user, perms}. */
export async function probe(backend) {
  const user = await backend.whoami();
  let perms;
  try { perms = (await backend.repoInfo()).permissions; }
  catch (e) {
    if (e.status === 404) throw new Error(backend.kind === 'gitlab' ? 'Projet introuvable ou inaccessible avec ce token (vérifiez le chemin, le rôle et la portée « api »)' : 'Dépôt introuvable ou inaccessible avec ce token (vérifiez le nom et les droits « Contents »)');
    throw e;
  }
  return { user, perms };
}

export async function connect(cfg, { probed } = {}) {
  S.engine?.dispose();
  const backend = makeBackend(cfg);
  const store = new IDBStore(dbName(cfg));
  const engine = new SyncEngine({ backend, store, lastWriterWins: p => p.startsWith('contributors/') });
  await engine.load();
  Object.assign(S, { cfg, backend, store, engine });
  const cached = await store.get('kv', 'identity');
  if (probed) { S.user = probed.user; S.perms = probed.perms; await store.put('kv', 'identity', probed); }
  else if (cached) { S.user = cached.user; S.perms = cached.perms; }
  engine.signature = myInitials();
  engine.addEventListener('change', () => { if (S.engine !== engine) return; S.model = buildModel(engine.files()); (S.onData || S.render)(); });
  engine.addEventListener('status', () => { if (S.engine === engine) S.renderStatus?.(); });
  S.model = buildModel(engine.files());
  if (!probed) {
    probe(backend).then(async p => { S.user = p.user; S.perms = p.perms; engine.signature = myInitials(); await store.put('kv', 'identity', p); S.render(); })
      .catch(e => engine.handleError(e));
  }
  engine.sync().catch(() => {});
}

export async function disconnect({ wipe = false } = {}) {
  S.engine?.dispose();
  if (wipe && S.store) await S.store.destroy();
  clearConfig();
  Object.assign(S, { cfg: null, backend: null, store: null, engine: null, user: null, model: buildModel(new Map()), view: { name: 'overview', id: null } });
}

// ---------- droits ----------
export const canEdit = () => !!S.perms?.push && !(accountLinkMode() === 'required' && !myAccount());

// ---------- liaison du profil au compte GitLab ----------
/** Réglage du programme (GitLab) : 'proposed' (défaut) ou 'required' ; sans objet pour GitHub. */
export const accountLinkMode = () => (S.cfg?.provider === 'gitlab' ? (S.model.workspace?.accountLink === 'required' ? 'required' : 'proposed') : 'off');
/** Compte nominatif connecté (session OAuth ou jeton personnel GitLab) ; null pour GitHub ou un jeton partagé. */
export function myAccount() {
  if (S.cfg?.provider !== 'gitlab' || !S.user?.personal || S.user.id === undefined || S.user.id === null) return null;
  return { provider: 'gitlab', host: hostOf(S.cfg.host), id: S.user.id, username: S.user.login || '' };
}
export const sameAccount = (a, b) => !!a && !!b && a.provider === b.provider && String(a.host).toLowerCase() === String(b.host).toLowerCase() && String(a.id) === String(b.id);
export const profileForAccount = acc => (acc ? S.model.contributors.find(c => !c.deleted && sameAccount(c.account, acc)) : undefined);
export const accountLabel = a => (a ? `@${a.username || a.id}` : '');
export function myProfileLinked() { const acc = myAccount(); return !!acc && sameAccount(mine()?.account, acc); }
/** Lie le profil de cet appareil au compte connecté (un compte = un seul profil). */
export async function linkMyAccount() {
  const acc = myAccount();
  if (!acc) throw new Error('Aucun compte GitLab nominatif connecté');
  const owner = profileForAccount(acc);
  if (owner && owner.id !== myId()) throw new Error(`Ce compte est déjà lié au profil ${owner.initials}`);
  return setMyProfile({ initials: myInitials(), account: acc });
}
// proposition de liaison écartée (« Plus tard » ou case décochée) : mémorisée par appareil, compte et profil
const DISMISS_KEY = 'projectsync:link-dismissed';
const dismissKey = (acc, cid) => `${acc.host}#${acc.id}#${cid}`;
function readDismissed() { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]'); } catch { return []; } }
export const linkProposalDismissed = (acc, cid) => readDismissed().includes(dismissKey(acc, cid));
export function dismissLinkProposal(acc, cid) {
  const l = readDismissed(); if (!l.includes(dismissKey(acc, cid))) l.push(dismissKey(acc, cid));
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify(l)); } catch { /* sans effet */ }
}
/** Identité du compte, pour préremplir un profil (prénom = premier mot du nom). */
export function accountIdentity() {
  if (!myAccount()) return null;
  const parts = String(S.user.name || '').trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' '), email: S.user.email || '' };
}
/**
 * Administrateurs = contributeurs désignés dans workspace.json (identifiants de contributeur, pas de compte GitHub :
 * le token peut être commun à tous). Tant qu'aucun n'est désigné, les droits du dépôt font foi (amorçage).
 */
export const canAdmin = () => {
  if (!canEdit()) return false;
  const known = new Set(S.model.contributors.map(c => c.id.toLowerCase()));
  const mine = myId()?.toLowerCase();
  const admins = (S.model.workspace?.admins || []).map(a => String(a).toLowerCase()).filter(a => known.has(a) || a === mine);
  if (admins.length) return !!mine && admins.includes(mine);
  return !!S.perms?.admin;
};

// ---------- accès au modèle ----------
export const ws = () => S.model.workspace;
export const project = id => S.model.projects.find(p => p.id === id);
export const projectName = id => project(id)?.name || id;
/** Fiche d'annuaire liée au contributeur de cet appareil (filtre « Mes éléments »). */
export const me = () => {
  const id = myId()?.toLowerCase();
  return id ? S.model.people.find(p => !p.deleted && String(p.contributorId || '').toLowerCase() === id) : undefined;
};
const stamp = () => ({ updatedAt: new Date().toISOString(), updatedBy: myId() || '', updatedByInitials: myInitials() });

// ---------- profil de contributeur (propre à l'appareil, indépendant du compte GitHub/GitLab) ----------
// Le token peut être partagé par tous : l'identité de contribution est un identifiant créé à la première
// installation sur l'appareil, mémorisé localement pour ce programme et publié dans contributors/<id>.json.
const PROFILES_KEY = 'projectsync:profiles'; // { [programme]: {id, initials, avatar, firstName, lastName, email} }
function readProfiles() { try { return JSON.parse(localStorage.getItem(PROFILES_KEY) || '{}'); } catch { return {}; } }
const progKey = () => (S.cfg ? dbName(S.cfg) : '');
function localProfile() { return readProfiles()[progKey()] || null; }
function saveLocalProfile(p) {
  const all = readProfiles(); all[progKey()] = p;
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(all)); } catch { /* quota (photo) : la copie partagée suffit */ }
}

export const newContributorId = () => 'c-' + ulid().toLowerCase();

/** Identifiant de contributeur de cet appareil (null tant que le profil n'est pas créé). */
export function myId() { return localProfile()?.id || null; }

/** Crée l'identifiant local s'il n'existe pas encore (ex. initialisation du programme avant le profil). */
export function ensureMyId() {
  const p = localProfile();
  if (p?.id) return p.id;
  const id = newContributorId();
  saveLocalProfile({ ...(p || {}), id });
  return id;
}

const mine = () => contributor(S.model, myId());
export function myInitials() { return localProfile()?.initials || mine()?.initials || ''; }
export function myAvatar() { return mine()?.avatar ?? localProfile()?.avatar ?? null; }
export function myIdentity() {
  const c = mine(), l = localProfile() || {};
  return { firstName: c?.firstName ?? l.firstName ?? '', lastName: c?.lastName ?? l.lastName ?? '', email: c?.email ?? l.email ?? '' };
}
export const fullName = c => `${c?.firstName || ''} ${c?.lastName || ''}`.trim();
export function myColor() { return mine()?.color ?? localProfile()?.color ?? ''; }
export function myTeams() { return mine()?.teams ?? localProfile()?.teams ?? ''; }

// ---------- liens profonds vers l'application et prise de contact ----------
const appBase = () => `${location.origin}${location.pathname}`;
export const itemLink = it => `${appBase()}#item=${encodeURIComponent(it.id)}`;
export const appLink = () => appBase();
/** Contexte de contact : l'objet dont on vient (élément) ou, à défaut, le programme. */
export function contactContext(it) {
  if (it?.id && it.title && it.projectId) {
    return { label: it.title, where: projectName(it.projectId), kind: blockDef(S.model.workspace, it.block)?.label || '', detail: it.detail || '', url: itemLink(it) };
  }
  return { label: S.model.workspace?.title || 'Programme', where: '', kind: '', detail: '', url: appLink() };
}
const progName = () => S.model.workspace?.title || 'Programme';
const excerpt = (t, n = 300) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
/** Corps en texte brut (courriel, paramètre Teams) : ni markdown ni italique possibles, d'où les guillemets. */
export function contactBody(ctx) {
  const lines = ['Bonjour,', ''];
  if (ctx.kind) {
    lines.push(`À propos de cet élément du programme « ${progName()} » (${ctx.where}) :`);
    lines.push(`Type : ${ctx.kind}`);
    lines.push(`Titre : « ${ctx.label} »`);
    if (ctx.detail) lines.push(`Libellé : « ${excerpt(ctx.detail)} »`);
  } else lines.push(`À propos du programme « ${progName()} ».`);
  lines.push('', `Lien : ${ctx.url}`, '');
  return lines.join('\n');
}

const escHtml = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Version riche (presse-papiers) : titre et libellé en italique, lien cliquable portant le titre (format lien Teams). */
export function contactHtml(ctx) {
  const parts = ['<p>Bonjour,</p>'];
  if (ctx.kind) {
    parts.push(`<p>À propos de cet élément du programme « ${escHtml(progName())} » (${escHtml(ctx.where)}) :<br>Type : ${escHtml(ctx.kind)}<br>`
      + `Titre : <i>${escHtml(ctx.label)}</i>${ctx.detail ? `<br>Libellé : <i>${escHtml(excerpt(ctx.detail))}</i>` : ''}</p>`);
  } else parts.push(`<p>À propos du programme « ${escHtml(progName())} ».</p>`);
  parts.push(`<p>🔗 <a href="${escHtml(ctx.url)}">${escHtml(ctx.kind ? ctx.label : progName())}</a></p>`);
  return parts.join('');
}
export const contactSubject = ctx => `[Prog: ${progName()}] ${ctx.kind ? ctx.label + (ctx.where ? ' · ' + ctx.where : '') : 'Programme'}`;
export function mailtoLink(email, ctx) {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(contactSubject(ctx))}&body=${encodeURIComponent(contactBody(ctx))}`;
}
/** Conversation Teams (lien officiel ; ouvre l'application si installée, sinon Teams web). */
export function teamsLink(upn, ctx) {
  const msg = `${contactSubject(ctx)}\n${contactBody(ctx)}`;
  return `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(upn)}&message=${encodeURIComponent(msg)}`;
}

export const providerLabel = p => ({ github: 'GitHub', gitlab: 'GitLab' }[p] || p || '');
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Enregistre le profil de cet appareil et le publie.
 * @param {{initials:string, avatar?:object|null, firstName?:string, lastName?:string, email?:string, adoptId?:string}} p
 *   adoptId : reprendre un profil existant (la même personne sur un autre appareil)
 */
export async function setMyProfile({ initials, avatar, firstName, lastName, email, color, teams, adoptId, account }) {
  const v = String(initials || '').trim().toUpperCase();
  if (!INITIALS_RE.test(v)) throw new Error('2 ou 3 lettres, sans accent ni chiffre');
  const em = email === undefined ? undefined : String(email || '').trim();
  if (em && !EMAIL_RE.test(em)) throw new Error('Adresse de courriel invalide');
  const prevLocal = localProfile() || {};
  const id = adoptId || prevLocal.id || newContributorId();
  const prev = contributor(S.model, id);
  const next = {
    id, initials: v,
    avatar: avatar !== undefined ? (avatar || null) : (prev?.avatar ?? prevLocal.avatar ?? null),
    firstName: firstName !== undefined ? String(firstName || '').trim() : (prev?.firstName ?? prevLocal.firstName ?? ''),
    lastName: lastName !== undefined ? String(lastName || '').trim() : (prev?.lastName ?? prevLocal.lastName ?? ''),
    email: em !== undefined ? em : (prev?.email ?? prevLocal.email ?? ''),
    color: color !== undefined ? (color || '') : (prev?.color ?? prevLocal.color ?? ''),
    teams: teams !== undefined ? String(teams || '').trim() : (prev?.teams ?? prevLocal.teams ?? ''),
    account: account !== undefined ? (account || null) : (prev?.account ?? null),
  };
  if (next.account) {
    const owner = S.model.contributors.find(c => !c.deleted && c.id !== id && sameAccount(c.account, next.account));
    if (owner) throw new Error(`Ce compte GitLab est déjà lié au profil ${owner.initials}`);
  }
  saveLocalProfile(next);
  if (S.engine) S.engine.signature = v;
  if (canEdit() && S.engine) {
    const now = new Date().toISOString();
    await S.engine.write(paths.contributor(id), {
      ...next, firstSeen: prev?.firstSeen || now, updatedAt: now, updatedBy: id, updatedByInitials: v,
    }, `Profil ${v} mis à jour`);
  }
  return v;
}

/** Reprend sur cet appareil un profil existant (même personne, autre appareil). */
export async function adoptProfile(c) {
  saveLocalProfile({ id: c.id, initials: c.initials, avatar: c.avatar || null, firstName: c.firstName || '', lastName: c.lastName || '', email: c.email || '', color: c.color || '', teams: c.teams || '' });
  if (S.engine) S.engine.signature = c.initials || '';
  return c.initials;
}

export const setMyInitials = initials => setMyProfile({ initials });
/** Oublie le profil de cet appareil pour ce programme (appareil partagé : autre compte connecté). */
export function forgetLocalProfile() { saveLocalProfile(null); if (S.engine) S.engine.signature = ''; }

// ---------- fusion de profils (erreur d'un utilisateur : deux profils pour une même personne) ----------
/**
 * Prépare la fusion : contributions de « fromId » réattribuées à « toId », sur une période optionnelle
 * (bornes incluses, dates AAAA-MM-JJ ; sans date = sans limite). Sans période, le profil source est clos.
 * @returns {{writes:{path,data,label}[], created:number, updated:number, files:number, full:boolean}}
 */
export function planMerge({ fromId, toId, start = '', end = '' }) {
  // source « ini:XY » : initiales orphelines, sans profil actif (anciennes versions, import, profil effacé)
  const orphan = String(fromId || '').startsWith('ini:');
  const from = orphan ? { id: '', initials: String(fromId).slice(4).toUpperCase(), orphan: true } : contributor(S.model, fromId);
  const to = contributor(S.model, toId);
  if (!from || !to || (orphan && !from.initials)) throw new Error('Profil introuvable');
  if (!orphan && from.id === to.id) throw new Error('Choisissez deux profils différents');
  const inRange = iso => { const d = String(iso || '').slice(0, 10); return !!d && (!start || d >= start) && (!end || d <= end); };
  const full = !start && !end && !orphan;
  const label = `Fusion de profils ${from.initials || from.id} → ${to.initials || to.id}${full ? '' : ` (${start || '…'} – ${end || '…'})`}`;
  const same = v => !orphan && String(v || '').toLowerCase() === from.id.toLowerCase();
  // initiales historiques : signature enregistrée sans identifiant de profil, ou avec un identifiant qui ne
  // correspond à aucun autre profil actif (anciennes versions, import, profil effacé)
  const fromIni = String(from.initials || '').toUpperCase();
  const otherLive = v => { const c = v && contributor(S.model, v); return !!c && !c.deleted && !same(c.id); };
  const histo = (id, ini) => !!fromIni && String(ini || '').toUpperCase() === fromIni && !otherLive(id) && !same(id);
  const writes = []; let created = 0, updated = 0, historic = 0;
  for (const [path, data] of S.engine.files()) {
    if (!data || typeof data !== 'object' || path.startsWith('contributors/')) continue;
    let d = null;
    for (const k of ['created', 'updated']) {
      const id = data[k + 'By'], ini = data[k + 'ByInitials'];
      if (!inRange(data[k + 'At'])) continue;
      const byId = same(id), byIni = !byId && histo(id, ini);
      if (!byId && !byIni) continue;
      d = d || { ...data }; d[k + 'By'] = to.id; d[k + 'ByInitials'] = to.initials;
      if (byIni) historic++; else if (k === 'created') created++; else updated++;
    }
    if (full && path.startsWith('people/') && same(data.contributorId)) { d = d || { ...data }; d.contributorId = to.id; }
    if (full && path === 'workspace.json' && (data.admins || []).some(same)) {
      d = d || { ...data }; d.admins = [...new Set((data.admins || []).map(a => (same(a) ? to.id : a)))];
    }
    if (d) writes.push({ path, data: d, label });
  }
  if (full && from.account && !to.account) { // le compte lié suit la personne
    const { _path, ...rest } = to;
    writes.push({ path: paths.contributor(to.id), data: { ...rest, account: from.account }, label });
  }
  if (full) {
    const { id, _path, ...rest } = from;
    writes.push({ path: paths.contributor(from.id), data: { ...rest, account: null, deleted: true, mergedInto: to.id, mergedAt: new Date().toISOString() }, label });
  }
  return { writes, created, updated, historic, files: writes.length, full };
}

/** Signatures portant ces initiales sans profil actif correspondant (initiales orphelines). */
export function orphanSignatures(initials) {
  const v = String(initials || '').toUpperCase();
  if (!v) return 0;
  let n = 0;
  for (const [path, data] of S.engine?.files?.() || []) {
    if (!data || typeof data !== 'object' || path.startsWith('contributors/')) continue;
    for (const k of ['created', 'updated']) {
      if (String(data[k + 'ByInitials'] || '').toUpperCase() !== v) continue;
      const c = data[k + 'By'] && contributor(S.model, data[k + 'By']);
      if (!c || c.deleted) n++;
    }
  }
  return n;
}

export async function mergeContributors(opts) {
  const plan = planMerge(opts);
  if (plan.writes.length) await S.engine.writeMany(plan.writes); // un seul commit
  return plan;
}

/** Autres contributeurs utilisant déjà ces initiales (simple avertissement, pas de blocage). */
export function initialsTakenBy(initials) {
  const v = String(initials || '').toUpperCase();
  const me_ = myId()?.toLowerCase();
  return S.model.contributors.filter(c => !c.deleted && c.initials === v && c.id.toLowerCase() !== me_);
}
const strip = o => { const { id, projectId, _path, ...rest } = o; return rest; };

export function itemLabel(it, what) {
  const b = blockDef(ws(), it.block);
  return `${projectName(it.projectId)} · ${b?.label || it.block} « ${String(it.title).slice(0, 60)} »${what ? ' : ' + what : ''}`;
}

// ---------- écritures ----------
export async function saveItem(it, what) {
  const data = { ...strip(it), ...stamp() };
  // référence définitive d'une décision (ex. KM-ARCH-03), attribuée à son premier enregistrement
  if (data.block === 'decision' && !data.ref && !data.deleted) data.ref = nextDecisionRef(S.model, it.projectId, data.theme, it.id);
  if (!data.createdAt) { data.createdAt = data.updatedAt; data.createdBy = data.updatedBy; data.createdByInitials = data.updatedByInitials; }
  await S.engine.write(paths.item(it.projectId, it.id), data, itemLabel(it, what));
}

export function newItem(projectId, block, extra = {}) {
  const def = blockDef(ws(), block);
  const siblings = S.model.items.filter(i => i.projectId === projectId && i.block === block).sort(compareRank);
  const last = siblings.length ? siblings[siblings.length - 1].rank : '';
  return {
    id: newItemId(), projectId, block, title: '', detail: '', theme: '', status: def?.statuses?.[0]?.key || '',
    ownerId: '', due: '', decisionDate: '', impact: null, probability: null, links: [], committees: [],
    rank: rankBetween(last || '', null), deleted: false, ...extra,
  };
}

export async function setStatus(it, status) {
  const st = statusDef(ws(), it.block, status);
  await saveItem({ ...it, status }, `statut → ${st?.label || status}`);
}

export async function moveItem(it, dir) {
  const list = S.model.items.filter(i => i.projectId === it.projectId && i.block === it.block && !i.deleted).sort(compareRank);
  const idx = list.findIndex(i => i.id === it.id);
  const j = idx + dir;
  if (j < 0 || j >= list.length) return;
  let lo, hi;
  if (dir < 0) { lo = j > 0 ? list[j - 1].rank : ''; hi = list[j].rank; }
  else { lo = list[j].rank; hi = j + 1 < list.length ? list[j + 1].rank : null; }
  let rank;
  try { rank = rankBetween(lo || '', hi); } catch { rank = rankBetween(lo || '', null); }
  await saveItem({ ...it, rank }, dir < 0 ? 'remonté' : 'descendu');
}

export async function softDelete(it, deleted = true) {
  await saveItem({ ...it, deleted }, deleted ? 'supprimé' : 'restauré');
}

export async function saveWorkspace(newWs, what) {
  await S.engine.write(paths.workspace(), { ...newWs, ...stamp() }, `Programme : ${what}`);
}

export async function saveProject(p, what) {
  await S.engine.write(paths.project(p.id), { ...strip(p), ...stamp() }, `Projet « ${p.name} » : ${what}`);
}

export async function createProject(name) {
  const last = S.model.projects.length ? S.model.projects[S.model.projects.length - 1].rank : '';
  const p = { id: newProjectId(name), name, rank: rankBetween(last || '', null), archived: false, createdAt: new Date().toISOString(), createdBy: myId() || '', createdByInitials: myInitials() };
  await saveProject(p, 'création');
  return p;
}

export async function moveProject(p, dir) {
  const list = S.model.projects;
  const idx = list.findIndex(x => x.id === p.id), j = idx + dir;
  if (j < 0 || j >= list.length) return;
  let lo, hi;
  if (dir < 0) { lo = j > 0 ? list[j - 1].rank : ''; hi = list[j].rank; } else { lo = list[j].rank; hi = j + 1 < list.length ? list[j + 1].rank : null; }
  let rank; try { rank = rankBetween(lo || '', hi); } catch { rank = rankBetween(lo || '', null); }
  await saveProject({ ...p, rank }, 'ordre');
}

export async function savePerson(p, what) {
  await S.engine.write(paths.person(p.id), { ...strip(p), ...stamp() }, `Annuaire « ${p.name} » : ${what}`);
}

export async function createPerson({ name, kind = 'external', contributorId = '', email = '', org = '', ...extra }) {
  const p = { id: newPersonId(name), ...extra, name: name.trim(), kind, contributorId, email, org, deleted: false, createdAt: new Date().toISOString(), createdBy: myId() || '', createdByInitials: myInitials() };
  await savePerson(p, 'création');
  return p;
}

export async function saveCommittee(c, what) {
  await S.engine.write(paths.committee(c.id), { ...strip(c), ...stamp() }, `Comité « ${c.title} » : ${what}`);
}

export async function createCommittee({ title, date, notes = '' }) {
  const c = { id: newCommitteeId(date, title), title, date, notes, deleted: false, createdAt: new Date().toISOString(), createdBy: myId() || '', createdByInitials: myInitials() };
  await saveCommittee(c, 'création');
  return c;
}

export async function initWorkspace({ title, subtitle }) {
  const w = defaultWorkspace({ title, subtitle, admins: [ensureMyId()] }); // l'initialiseur devient administrateur
  await saveWorkspace(w, 'initialisation');
  return w;
}

export function go(name, id = null) {
  S.view = { name, id };
  S.highlight = null;
  S.render();
  window.scrollTo({ top: 0 });
}

export function focusItem(id) {
  const it = S.model.byId.get(id);
  if (!it) return;
  S.view = { name: 'project', id: it.projectId };
  S.highlight = id;
  S.render();
  setTimeout(() => document.getElementById('it-' + id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
}

export { clone };
