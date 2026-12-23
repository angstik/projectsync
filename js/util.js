// Utilitaires sans dépendance (navigateur et Node >= 20).

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID : 10 caractères d'horodatage + 16 aléatoires, triable dans le temps. */
export function ulid(now = Date.now()) {
  let t = now, time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  const rnd = new Uint8Array(16);
  crypto.getRandomValues(rnd);
  let r = '';
  for (const b of rnd) r += CROCKFORD[b % 32];
  return time + r;
}

export function slugify(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'x';
}

export function shortId(n = 4) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map(b => CROCKFORD[b % 32]).join('').toLowerCase();
}

// ---------- Rangs fractionnaires (ordre sans réécrire les voisins) ----------
const DIG = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const B = DIG.length;
const di = c => DIG.indexOf(c);

/** Renvoie une clé strictement comprise entre a et b (a peut être '' ou null, b peut être null). */
export function rankBetween(a, b) {
  a = a || '';
  if (b !== null && b !== undefined && b !== '' && !(a < b)) throw new Error(`rankBetween: ${a} >= ${b}`);
  let hi = (b === undefined || b === '') ? null : b;
  let res = '';
  for (let i = 0; ; i++) {
    const da = i < a.length ? di(a[i]) : 0;
    const db = hi !== null ? (i < hi.length ? di(hi[i]) : 0) : B;
    if (hi !== null && i >= hi.length && i >= a.length) {
      // ne devrait pas arriver si a < b
      throw new Error('rankBetween: bornes incohérentes');
    }
    if (da === db) { res += DIG[da]; continue; }
    if (db - da > 1) return res + DIG[Math.floor((da + db) / 2)];
    res += DIG[da];
    hi = null; // le préfixe est désormais strictement inférieur à b
  }
}

export function compareRank(x, y) {
  const a = x.rank || '', b = y.rank || '';
  if (a < b) return -1;
  if (a > b) return 1;
  return String(x.id).localeCompare(String(y.id));
}

// ---------- JSON stable (diffs Git lisibles) ----------
export function stableStringify(obj) {
  const sort = v => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = sort(v[k]);
      return o;
    }
    return v;
  };
  return JSON.stringify(sort(obj), null, 2) + '\n';
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => deepEqual(a[k], b[k]));
}

export const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---------- Encodages ----------
export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** SHA-1 d'un blob Git ("blob <taille>\0<contenu>"), identique à celui calculé par GitHub. */
export async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(header.length + body.length);
  all.set(header); all.set(body, header.length);
  const h = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Dates ----------
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function frDate(iso) {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function frDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}

/** Exécute des promesses avec un parallélisme borné. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}

/** « Réseaux sociaux & Avis Google » -> « R sociaux & AG » ; les initiales consécutives sont accolées. */
export function abbreviate(label) {
  const out = [];
  for (const w of String(label).split(/\s+/).filter(Boolean)) {
    const m = /^(\p{Lu})/u.exec(w);
    if (m) {
      const prev = out[out.length - 1];
      if (prev && prev.ini) prev.text += m[1]; else out.push({ text: m[1], ini: true });
    } else out.push({ text: w, ini: false });
  }
  return out.map(t => t.text).join(' ');
}
