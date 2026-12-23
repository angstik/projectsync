// Modèle de données d'un programme (= un dépôt de données) et chemins des fichiers.
import { compareRank, slugify, shortId, ulid, todayISO } from './util.js';

export const SCHEMA_VERSION = 1;

export const CATEGORIES = {
  todo: 'À traiter', active: 'En cours', done: 'Clos', blocked: 'Bloqué', critical: 'Critique',
};

export const FIELD_LABELS = {
  owner: 'Responsable', due: 'Échéance', decisionDate: 'Date de décision', risk: 'Cotation impact × probabilité',
};

/** Occurrence (probabilité) : libellés imposés. */
export const PROB_LEVELS = [
  { v: 1, label: '1 · Improbable (< 10 %)', short: 'Improbable', pct: '< 10 %' },
  { v: 2, label: '2 · Peu probable (< 40 %)', short: 'Peu probable', pct: '< 40 %' },
  { v: 3, label: '3 · Probable (< 80 %)', short: 'Probable', pct: '< 80 %' },
  { v: 4, label: '4 · Certain (> 80 %)', short: 'Certain', pct: '> 80 %' },
];

/** Règles de traitement par niveau de criticité (aide risques). */
export const RISK_RULES = {
  low: { icon: '🟢', label: 'Faible', rule: 'Acceptation, simple surveillance (revue périodique du registre).' },
  medium: { icon: '🟡', label: 'Moyen', rule: 'Plan de mitigation léger, responsable désigné, suivi mensuel.' },
  high: { icon: '🔴', label: 'Élevé', rule: 'Action de réduction planifiée, suivi hebdomadaire, escalade au sponsor.' },
  critical: { icon: '🔴', label: 'Critique', rule: 'Traitement immédiat (évitement ou transfert), escalade direction, plan de contingence obligatoire.' },
};

export const LEVELS = [
  { v: 1, label: '1 · Faible' }, { v: 2, label: '2 · Modéré' }, { v: 3, label: '3 · Fort' }, { v: 4, label: '4 · Majeur' },
];

/** Gabarit par défaut : 4 blocs (précisions, décisions, actions, risques), modifiables par les administrateurs. */
export function defaultWorkspace({ title = 'Nouveau programme', subtitle = '', admins = [] } = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    title, subtitle,
    footer: '',
    admins,
    blocks: [
      { key: 'precision', label: 'Précisions', description: 'Éléments clés de fonctionnement du projet', fields: [], statuses: [] },
      { key: 'decision', label: 'Décisions', description: 'Arbitrages et décisions effectivement pris', fields: ['decisionDate'], statuses: [] },
      {
        key: 'action', label: 'Actions', description: 'Actions prévues et état d’avancement', fields: ['owner', 'due'],
        statuses: [
          { key: 'a-faire', label: 'À faire', category: 'todo' },
          { key: 'en-cours', label: 'En cours', category: 'active' },
          { key: 'termine', label: 'Terminé', category: 'done' },
          { key: 'bloque', label: 'Bloqué', category: 'blocked' },
        ],
      },
      {
        key: 'risque', label: 'Risques / points de vigilance', description: 'Questions ouvertes, alertes et risques à qualifier', fields: ['owner', 'due', 'risk'], wide: true,
        statuses: [
          { key: 'a-qualifier', label: 'À qualifier', category: 'todo' },
          { key: 'en-traitement', label: 'En traitement', category: 'active' },
          { key: 'maitrise', label: 'Maîtrisé', category: 'done' },
          { key: 'critique', label: 'Critique', category: 'critical' },
        ],
      },
    ],
    themes: [],
  };
}

// ---------- Chemins ----------
export const paths = {
  workspace: () => 'workspace.json',
  project: pid => `projects/${pid}/project.json`,
  item: (pid, id) => `projects/${pid}/items/${id}.json`,
  person: id => `people/${id}.json`,
  committee: id => `committees/${id}.json`,
  contributor: id => `contributors/${String(id).toLowerCase()}.json`,
};

export function classifyPath(p) {
  let m;
  if (p === 'workspace.json') return { kind: 'workspace' };
  if ((m = /^projects\/([^/]+)\/project\.json$/.exec(p))) return { kind: 'project', pid: m[1] };
  if ((m = /^projects\/([^/]+)\/items\/([^/]+)\.json$/.exec(p))) return { kind: 'item', pid: m[1], id: m[2] };
  if ((m = /^people\/([^/]+)\.json$/.exec(p))) return { kind: 'person', id: m[1] };
  if ((m = /^committees\/([^/]+)\.json$/.exec(p))) return { kind: 'committee', id: m[1] };
  if ((m = /^contributors\/([^/]+)\.json$/.exec(p))) return { kind: 'contributor', id: m[1] };
  return null;
}

export const isDataPath = p => classifyPath(p) !== null;

export const newProjectId = name => `${slugify(name)}-${shortId(4)}`;
export const newPersonId = name => `${slugify(name)}-${shortId(4)}`;
export const newItemId = () => ulid();
export const newCommitteeId = (date, title) => `${date || todayISO()}-${slugify(title).slice(0, 24)}-${shortId(3)}`;

// ---------- Construction du modèle à partir des fichiers ----------
/** @param {Map<string, object>} files chemin -> données */
export function buildModel(files) {
  const model = {
    workspace: null, projects: [], items: [], people: [], committees: [], contributors: [], contributorById: new Map(),
    byId: new Map(), problems: [],
  };
  for (const [path, data] of files) {
    const c = classifyPath(path);
    if (!c || !data || typeof data !== 'object') continue;
    if (c.kind === 'workspace') model.workspace = data;
    else if (c.kind === 'project') model.projects.push({ ...data, id: c.pid, _path: path });
    else if (c.kind === 'item') model.items.push({ ...data, id: c.id, projectId: c.pid, _path: path });
    else if (c.kind === 'person') model.people.push({ ...data, id: c.id, _path: path });
    else if (c.kind === 'committee') model.committees.push({ ...data, id: c.id, _path: path });
    else if (c.kind === 'contributor') model.contributors.push({ ...data, id: c.id, _path: path }); // id = nom du fichier
  }
  model.projects.sort(compareRank);
  model.items.sort(compareRank);
  model.people.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr'));
  model.committees.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  for (const x of [...model.items, ...model.people, ...model.committees]) model.byId.set(x.id, x);
  model.contributors.sort((a, b) => (a.initials || '').localeCompare(b.initials || ''));
  for (const c of model.contributors) model.contributorById.set(c.id.toLowerCase(), c);
  if (model.workspace) {
    const keys = new Set(model.workspace.blocks.map(b => b.key));
    for (const it of model.items) if (!keys.has(it.block)) model.problems.push(`Bloc inconnu « ${it.block} » (${it.title})`);
  }
  return model;
}

export const blockDef = (ws, key) => ws?.blocks?.find(b => b.key === key);
export const statusDef = (ws, blockKey, statusKey) => blockDef(ws, blockKey)?.statuses?.find(s => s.key === statusKey);
export const statusCategory = (ws, it) => statusDef(ws, it.block, it.status)?.category || (blockDef(ws, it.block)?.statuses?.length ? 'unknown' : null);
export const themeLabel = (ws, key) => ws?.themes?.find(t => t.key === key)?.label || key || '';
export const hasField = (ws, blockKey, f) => !!blockDef(ws, blockKey)?.fields?.includes(f);

export function isOverdue(ws, it, today = todayISO()) {
  if (!it.due || it.deleted) return false;
  const cat = statusCategory(ws, it);
  return it.due < today && cat !== 'done';
}

export function riskScore(it) {
  return it.impact && it.probability ? it.impact * it.probability : null;
}

export function riskLevel(score) {
  if (!score) return null;
  if (score >= 12) return 'critical';
  if (score >= 6) return 'high';
  if (score >= 3) return 'medium';
  return 'low';
}

export function personLabel(model, id) {
  if (!id) return '';
  const p = model.people.find(x => x.id === id);
  return p ? p.name + (p.kind === 'external' ? ' (ext.)' : '') : id;
}

// ---------- Contributeurs (comptes ayant écrit dans le dépôt) ----------
export const INITIALS_RE = /^[A-Z]{2,3}$/;

export function suggestInitials(name, fallback = '') {
  const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s._-]+/).filter(w => /[a-z]/i.test(w));
  let s = words.length >= 2 ? words.slice(0, 3).map(w => w[0]).join('') : (words[0] || fallback || 'XX').slice(0, 2);
  s = s.toUpperCase().replace(/[^A-Z]/g, '');
  return (s + 'XX').slice(0, Math.max(2, Math.min(3, s.length)));
}

/** Contributeur par identifiant (les anciennes versions utilisaient l'identifiant du compte : toujours résolu). */
export function contributor(model, id) {
  return id ? model.contributorById.get(String(id).toLowerCase()) || null : null;
}

/** Initiales à afficher pour une contribution : celles enregistrées avec la contribution, sinon celles du compte. */
export function initialsFor(model, id, stamped) {
  if (stamped) return stamped;
  const c = contributor(model, id);
  if (c?.initials) return c.initials;
  return '?';
}

/** Validation minimale d'un workspace.json */
export function validateWorkspace(ws) {
  const errs = [];
  if (!ws || typeof ws !== 'object') return ['workspace.json absent ou illisible'];
  if (!Array.isArray(ws.blocks) || !ws.blocks.length) errs.push('Aucun bloc défini');
  const keys = new Set();
  for (const b of ws.blocks || []) {
    if (!b.key || keys.has(b.key)) errs.push(`Clé de bloc invalide ou dupliquée : ${b.key}`);
    keys.add(b.key);
    const sk = new Set();
    for (const s of b.statuses || []) {
      if (!s.key || sk.has(s.key)) errs.push(`Statut invalide ou dupliqué dans ${b.key} : ${s.key}`);
      if (!CATEGORIES[s.category]) errs.push(`Catégorie inconnue pour ${b.key}/${s.key}`);
      sk.add(s.key);
    }
  }
  if (ws.schemaVersion > SCHEMA_VERSION) errs.push(`Schéma v${ws.schemaVersion} plus récent que l’application (v${SCHEMA_VERSION}) : mettez l’application à jour`);
  return errs;
}


// ---------- Codes projet / thème et références des décisions (ex. KM-ARCH-03) ----------
const plain = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Codes courts des projets : code saisi, sinon initiales des mots à majuscule (BF, KM, RAG) ; collisions départagées. */
export function projectCodes(projects) {
  const out = new Map();
  const words = p => plain(p.name).split(/[\s&/,+]+/).filter(w => /[A-Za-z0-9]/.test(w));
  const base = p => {
    const caps = words(p).filter(w => /^[A-Z]/.test(w)).map(w => w[0]).join('');
    return (caps.length >= 2 ? caps : plain(p.name).replace(/[^A-Za-z0-9]/g, '').slice(0, 3)).toUpperCase() || 'PRJ';
  };
  const manual = new Set();
  for (const p of projects) if (p.code) { const c = String(p.code).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c) { out.set(p.id, c); manual.add(c); } }
  const auto = projects.filter(p => !out.has(p.id)).map(p => ({ p, code: base(p) }));
  const bases = auto.map(a => a.code);
  const count = c => bases.filter(x => x === c).length + (manual.has(c) ? 1 : 0);
  for (const a of auto) {
    if (count(a.code) > 1) {
      const extra = words(a.p).filter(w => !/^[A-Z]/.test(w)).map(w => w[0].toUpperCase()).join('');
      if (extra) a.code = a.code + extra[0];
    }
  }
  const seen = new Map();
  for (const a of auto) {
    let c = a.code;
    if (manual.has(c) || seen.has(c)) { let k = 2; while (manual.has(c + k) || seen.has(c + k)) k++; c = c + k; }
    seen.set(c, true); out.set(a.p.id, c);
  }
  return out;
}

/** Code de thème sur 4 lettres : code saisi, sinon dérivé de la clé (architecture -> ARCH, equipe-technique -> EQTE). */
export function themeCode(ws, key) {
  if (!key) return 'GENE';
  const t = ws?.themes?.find(x => x.key === key);
  if (t?.code) return String(t.code).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) || 'GENE';
  const parts = plain(key).toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const c = parts.length >= 2 ? (parts[0].slice(0, 2) + parts[1].slice(0, 2)) : (parts[0] || 'GENE');
  return (c + 'XXXX').slice(0, 4);
}

const decisionDay = d => d.decisionDate || (d.createdAt || '').slice(0, 10) || '';

/**
 * Références des décisions. Une référence enregistrée (champ ref) est définitive ; les décisions qui n'en ont
 * pas encore reçoivent une référence provisoire, à la suite, dans l'ordre chronologique.
 * @returns {Map<string, {ref:string, provisional:boolean}>}
 */
export function decisionRefs(model) {
  const codes = projectCodes(model.projects);
  const out = new Map();
  const max = new Map();
  const decisions = model.items.filter(i => i.block === 'decision' && !i.deleted);
  for (const d of decisions) if (d.ref) {
    out.set(d.id, { ref: d.ref, provisional: false });
    const m = /^(.*)-(\d+)$/.exec(d.ref);
    if (m) max.set(m[1], Math.max(max.get(m[1]) || 0, +m[2]));
  }
  const pending = decisions.filter(d => !d.ref).sort((a, b) => decisionDay(a).localeCompare(decisionDay(b)) || String(a.id).localeCompare(String(b.id)));
  for (const d of pending) {
    const prefix = `${codes.get(d.projectId) || 'PRJ'}-${themeCode(model.workspace, d.theme)}`;
    const n = (max.get(prefix) || 0) + 1;
    max.set(prefix, n);
    out.set(d.id, { ref: `${prefix}-${String(n).padStart(2, '0')}`, provisional: true });
  }
  return out;
}

/** Prochaine référence pour une décision (attribuée à son premier enregistrement). */
export function nextDecisionRef(model, projectId, theme, ownId) {
  const prefix = `${projectCodes(model.projects).get(projectId) || 'PRJ'}-${themeCode(model.workspace, theme)}`;
  let max = 0;
  for (const d of model.items) {
    if (d.block !== 'decision' || d.id === ownId || !d.ref) continue;
    const m = /^(.*)-(\d+)$/.exec(d.ref);
    if (m && m[1] === prefix) max = Math.max(max, +m[2]);
  }
  return `${prefix}-${String(max + 1).padStart(2, '0')}`;
}

export { decisionDay };
