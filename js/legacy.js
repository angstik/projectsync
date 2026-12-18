// Import d'un tableau de pilotage HTML autonome (données dans script#seed) ou de son export JSON.
import { slugify, rankBetween, clone } from './util.js';
import { paths, newItemId, newProjectId, newPersonId } from './model.js';

const LEGACY_BLOCKS = { precisions: 'precision', decisions: 'decision', actions: 'action', risques: 'risque' };
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Extrait le tableau de projets d'un fichier HTML (script#seed) ou JSON. */
export function parseLegacy(text) {
  let data;
  const t = String(text || '').trim();
  if (t.startsWith('<') || /<script[^>]+id=["']seed["']/i.test(t)) {
    let json = null;
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(t, 'text/html');
      json = doc.getElementById('seed')?.textContent ?? null;
    } else {
      const m = /<script[^>]*id=["']seed["'][^>]*>([\s\S]*?)<\/script>/i.exec(t);
      json = m ? m[1] : null;
    }
    if (!json) throw new Error('Aucun bloc de données (script#seed) trouvé dans ce HTML');
    data = JSON.parse(json);
  } else {
    const j = JSON.parse(t);
    data = Array.isArray(j) ? j : j.data;
  }
  if (!Array.isArray(data) || !data.every(p => p && typeof p.name === 'string' && p.blocks && typeof p.blocks === 'object')) {
    throw new Error('Format non reconnu : un tableau de projets {name, blocks} est attendu');
  }
  return data;
}

function mapStatus(blockDef, legacyStatus) {
  const sts = blockDef?.statuses || [];
  if (!sts.length) return '';
  const n = norm(legacyStatus);
  return (sts.find(s => norm(s.label) === n) || sts.find(s => s.key === slugify(legacyStatus)) || sts[0]).key;
}

/**
 * Prépare l'import : thème proposé = titre des risques (Architecture, Stratégie…), titre conservé.
 * @returns {{projects, themes, themeMap, items, newPeople}}
 */
export function planLegacyImport(legacy, ws, existing = { people: [], projects: [] }) {
  const blockKeys = ws.blocks.map(b => b.key);
  const resolveBlock = lk => {
    const k = LEGACY_BLOCKS[lk] || lk;
    if (blockKeys.includes(k)) return k;
    const idx = Object.keys(LEGACY_BLOCKS).indexOf(lk);
    return blockKeys[idx] || blockKeys[0];
  };
  const projects = legacy.map(p => {
    const ex = existing.projects.find(x => norm(x.name) === norm(p.name));
    return { legacyName: p.name, id: ex ? ex.id : newProjectId(p.name), name: p.name, isNew: !ex };
  });
  const themes = [];
  const themeMap = {};
  const addTheme = label => {
    const key = slugify(label);
    const known = ws.themes?.find(t => t.key === key || norm(t.label) === norm(label));
    if (known) { themeMap[label] = known.key; return known.key; }
    if (!themes.find(t => t.key === key)) themes.push({ key, label, isNew: true });
    themeMap[label] = key;
    return key;
  };
  const people = [...existing.people];
  const newPeople = [];
  const personFor = name => {
    if (!name || !String(name).trim()) return '';
    const p = people.find(x => norm(x.name) === norm(name));
    if (p) return p.id;
    const np = { id: newPersonId(name), name: String(name).trim(), kind: 'external' };
    people.push(np); newPeople.push(np);
    return np.id;
  };
  const items = [];
  legacy.forEach((p, pi) => {
    for (const [lk, list] of Object.entries(p.blocks || {})) {
      if (!Array.isArray(list)) continue;
      const block = resolveBlock(lk);
      const def = ws.blocks.find(b => b.key === block);
      let rank = '';
      for (const r of list) {
        rank = rankBetween(rank, null);
        const isRisk = lk === 'risques';
        items.push({
          legacyId: r.id, projectId: projects[pi].id, block,
          title: String(r.title || '').trim() || '(sans titre)',
          detail: String(r.detail || ''),
          theme: isRisk && r.title ? addTheme(String(r.title).trim()) : '',
          status: mapStatus(def, r.status),
          ownerId: personFor(r.owner),
          due: r.due || '', decisionDate: r.decisionDate || '',
          rank,
        });
      }
    }
  });
  return { projects, themes, themeMap, items, newPeople };
}

/** Transforme un plan (éventuellement corrigé par l'utilisateur) en écritures de fichiers. */
export function buildImportWrites(plan, ws, { contributorId = '', initials = '', now = new Date().toISOString(), existingProjects = [] }) {
  const writes = [];
  const newWs = clone(ws);
  newWs.themes = [...(newWs.themes || [])];
  for (const t of plan.themes) if (!newWs.themes.find(x => x.key === t.key)) newWs.themes.push({ key: t.key, label: t.label });
  writes.push({ path: paths.workspace(), data: newWs, label: `Import : ${plan.themes.length} thème(s)` });
  let last = existingProjects.length ? existingProjects[existingProjects.length - 1].rank : '';
  for (const p of plan.projects) {
    if (!p.isNew) continue;
    last = rankBetween(last || '', null);
    writes.push({ path: paths.project(p.id), data: { name: p.name, rank: last, archived: false, createdAt: now, createdBy: contributorId }, label: `Import : projet « ${p.name} »` });
  }
  for (const pe of plan.newPeople) {
    writes.push({ path: paths.person(pe.id), data: { name: pe.name, kind: 'external', contributorId: '', email: '', org: '', createdAt: now, createdBy: contributorId }, label: `Import : acteur « ${pe.name} »` });
  }
  for (const it of plan.items) {
    const id = newItemId();
    const data = {
      block: it.block, title: it.title, detail: it.detail, theme: plan.themeMap?.[it.title] && it.block === 'risque' ? plan.themeMap[it.title] : it.theme,
      status: it.status, ownerId: it.ownerId, due: it.due, decisionDate: it.decisionDate,
      impact: null, probability: null, links: [], committees: [],
      rank: it.rank, deleted: false, legacyId: it.legacyId || '',
      createdAt: now, createdBy: contributorId, createdByInitials: initials, updatedAt: now, updatedBy: contributorId, updatedByInitials: initials,
    };
    writes.push({ path: paths.item(it.projectId, id), data, label: `Import : ${it.title}` });
  }
  return writes;
}
