// Registre local des programmes : liens et accès de chaque programme connu sur cet appareil, choix de garder
// ou non ses données hors ligne, éviction du cache quand la place réservée est dépassée.
//
// Cloisonnement : chaque programme a sa propre base locale (IndexedDB nommée par dbName), son profil de
// contributeur et ses accès ; une bascule recharge l'application, rien ne reste en mémoire de l'un à l'autre.
import { IDBStore } from './store.js';
import { normDir, normBranch, DEFAULT_BRANCH } from './backends/prefix.js';

const REG_KEY = 'projectsync:programs';
const CUR_KEY = 'projectsync:current';
const LIMIT_KEY = 'projectsync:cacheLimitMB';
const LEGACY_CFG_KEY = 'projectsync:config';
const LEGACY_TOKEN_KEY = 'projectsync:token';
const LEGACY_OAUTH_KEY = 'projectsync:oauth';
export const CACHE_LIMITS_MB = [25, 50, 100, 250, 500];
export const DEFAULT_LIMIT_MB = 100;

export const hostOf = h => { try { return new URL(h || 'https://gitlab.com').host; } catch { return String(h || ''); } };
/** Clé d'un programme (et nom de sa base locale) : fournisseur + instance + dépôt. */
export const dbName = cfg => ((cfg.provider === 'gitlab'
  ? `projectsync:gitlab:${hostOf(cfg.host)}/${cfg.owner}/${cfg.repo}`
  : `projectsync:${cfg.provider}:${cfg.owner}/${cfg.repo}`)
  + (normBranch(cfg.branch) !== DEFAULT_BRANCH ? `@${normBranch(cfg.branch)}` : '')
  + (normDir(cfg.dir) ? `#${normDir(cfg.dir)}` : '')).toLowerCase();
const sessKey = (kind, key) => `projectsync:${kind}:${key}`;

function readReg() {
  try { const r = JSON.parse(localStorage.getItem(REG_KEY) || '[]'); return Array.isArray(r) ? r : []; } catch { return []; }
}
function writeReg(list) { localStorage.setItem(REG_KEY, JSON.stringify(list)); }

/** Reprise de la configuration unique des versions précédentes (un seul programme). */
export function migrateLegacy() {
  const old = localStorage.getItem(LEGACY_CFG_KEY);
  if (!old) return;
  try {
    const c = JSON.parse(old);
    if (c && c.provider && c.provider !== 'demo' && !readReg().length) {
      if (!c.remember) {
        const t = sessionStorage.getItem(LEGACY_TOKEN_KEY); if (t) c.token = t;
        try { const o = JSON.parse(sessionStorage.getItem(LEGACY_OAUTH_KEY) || 'null'); if (o) c.oauth = o; } catch { /* rien */ }
      }
      saveProgram({ cache: true, ...c }, { makeCurrent: true });
    }
  } catch { /* configuration illisible : ignorée */ }
  localStorage.removeItem(LEGACY_CFG_KEY); sessionStorage.removeItem(LEGACY_TOKEN_KEY); sessionStorage.removeItem(LEGACY_OAUTH_KEY);
}

/** Programmes connus, du plus récemment utilisé au plus ancien. */
export const listPrograms = () => readReg().sort((a, b) => (b.lastUsed || '').localeCompare(a.lastUsed || ''));
export const currentKey = () => localStorage.getItem(CUR_KEY) || '';
export const getProgram = key => readReg().find(e => e.key === key) || null;

/** Configuration complète (accès compris) d'un programme ; les accès non mémorisés vivent le temps de l'onglet. */
export function programConfig(key) {
  const e = getProgram(key);
  if (!e) return null;
  const c = { ...e.cfg };
  if (!c.remember) {
    c.token = sessionStorage.getItem(sessKey('token', key)) || '';
    try { c.oauth = JSON.parse(sessionStorage.getItem(sessKey('oauth', key)) || 'null'); } catch { c.oauth = null; }
  }
  return c;
}

/** Enregistre (ou met à jour) un programme ; makeCurrent : il devient le programme ouvert. */
export function saveProgram(cfg, { makeCurrent = true, title } = {}) {
  const key = dbName(cfg);
  const { token, oauth, ...rest } = cfg;
  const list = readReg();
  const now = new Date().toISOString();
  let e = list.find(x => x.key === key);
  if (!e) { e = { key, addedAt: now, size: 0 }; list.push(e); }
  e.cfg = cfg.remember ? { ...rest, token, oauth } : { ...rest };
  if (cfg.cache === undefined) e.cfg.cache = e.cfg.cache ?? true;
  if (title) e.title = title;
  if (makeCurrent) e.lastUsed = now;
  writeReg(list);
  if (!cfg.remember) {
    if (token) sessionStorage.setItem(sessKey('token', key), token); else sessionStorage.removeItem(sessKey('token', key));
    if (oauth) sessionStorage.setItem(sessKey('oauth', key), JSON.stringify(oauth)); else sessionStorage.removeItem(sessKey('oauth', key));
  } else { sessionStorage.removeItem(sessKey('token', key)); sessionStorage.removeItem(sessKey('oauth', key)); }
  if (makeCurrent) localStorage.setItem(CUR_KEY, key);
  return key;
}

export function patchProgram(key, patch) {
  const list = readReg(); const e = list.find(x => x.key === key);
  if (!e) return null;
  Object.assign(e, patch); writeReg(list); return e;
}
export function touchProgram(key) { return patchProgram(key, { lastUsed: new Date().toISOString() }); }
export function setCurrent(key) { localStorage.setItem(CUR_KEY, key); touchProgram(key); }

/** Retire un programme de l'appareil : accès, préférence et base locale. */
export async function forgetProgram(key) {
  writeReg(readReg().filter(e => e.key !== key));
  sessionStorage.removeItem(sessKey('token', key)); sessionStorage.removeItem(sessKey('oauth', key));
  if (currentKey() === key) localStorage.removeItem(CUR_KEY);
  await destroyData(key);
}

async function destroyData(key) { try { await new IDBStore(key).destroy(); } catch { /* base absente */ } }
async function pendingCount(key) {
  try { const st = new IDBStore(key); const n = (await st.all('pending')).length; (await st.open()).close(); st.dbp = null; return n; }
  catch { return 0; }
}

/**
 * Efface les données locales d'un programme, sauf modifications pas encore envoyées (jamais perdues :
 * elles partiront à la prochaine ouverture du programme). Renvoie vrai si effacé.
 */
export async function purgeProgramData(key) {
  if (await pendingCount(key)) return false;
  await destroyData(key);
  patchProgram(key, { size: 0, purgedAt: new Date().toISOString() });
  return true;
}

export const cacheLimitMB = () => { const v = Number(localStorage.getItem(LIMIT_KEY)); return CACHE_LIMITS_MB.includes(v) ? v : DEFAULT_LIMIT_MB; };
export const setCacheLimitMB = mb => localStorage.setItem(LIMIT_KEY, String(mb));

/**
 * Place occupée au-delà de la limite : les données des programmes gardés hors ligne sont effacées en commençant
 * par celui dont la dernière utilisation est la plus ancienne ; le programme ouvert n'est jamais effacé.
 * @returns {Promise<string[]>} clés des programmes vidés
 */
export async function enforceCacheLimit() {
  const limit = cacheLimitMB() * 1024 * 1024;
  const cur = currentKey();
  const kept = readReg().filter(e => e.size > 0);
  let total = kept.reduce((s, e) => s + (e.size || 0), 0);
  const evicted = [];
  for (const e of kept.filter(x => x.key !== cur).sort((a, b) => (a.lastUsed || '').localeCompare(b.lastUsed || ''))) {
    if (total <= limit) break;
    if (await purgeProgramData(e.key)) { total -= e.size; evicted.push(e.key); }
  }
  return evicted;
}

/** Au démarrage : les programmes non gardés hors ligne (sauf celui ouvert) sont vidés. */
export async function purgeUncached() {
  const cur = currentKey();
  for (const e of readReg()) if (e.key !== cur && e.cfg?.cache === false && e.size !== 0) await purgeProgramData(e.key);
}

export const programLabel = e => (e?.cfg ? `${e.cfg.provider === 'gitlab' ? `GitLab · ${hostOf(e.cfg.host)}` : 'GitHub'} · ${e.cfg.owner}/${e.cfg.repo}${normBranch(e.cfg.branch) !== DEFAULT_BRANCH ? ` @ ${normBranch(e.cfg.branch)}` : ''}${normDir(e.cfg.dir) ? ` › ${normDir(e.cfg.dir)}` : ''}` : '');
