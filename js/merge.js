// Fusion à trois voies au niveau des champs d'un document JSON.
import { deepEqual, clone } from './util.js';
import { mergeLines } from './diff3.js';

/** Champs techniques : jamais en conflit, le dernier qui écrit l'emporte. */
export const META_FIELDS = new Set(['updatedAt', 'updatedBy', 'updatedByInitials']);

const isPrimitiveArray = v => Array.isArray(v) && v.every(x => x === null || ['string', 'number', 'boolean'].includes(typeof x));

/** Fusion ensembliste : ajouts des deux côtés conservés, retraits des deux côtés appliqués. */
function mergeSet(base = [], mine = [], theirs = []) {
  const b = new Set(base), m = new Set(mine), t = new Set(theirs);
  const removed = new Set([...b].filter(x => !m.has(x) || !t.has(x)));
  const result = [];
  for (const x of [...base, ...theirs, ...mine]) if (!removed.has(x) && !result.includes(x)) result.push(x);
  return result;
}

/**
 * @param {object|null} base   version lue avant modification locale
 * @param {object|null} mine   version locale (null = supprimée physiquement)
 * @param {object|null} theirs version actuelle du serveur
 * @returns {{merged: object|null, conflicts: string[]}}
 */
export function merge3(base, mine, theirs) {
  if (theirs === null || theirs === undefined) return { merged: clone(mine), conflicts: [] };
  if (mine === null || mine === undefined) {
    // suppression physique locale contre modification distante
    return deepEqual(base, theirs) ? { merged: null, conflicts: [] } : { merged: clone(theirs), conflicts: ['__deleted__'] };
  }
  base = base || {};
  const merged = {}, conflicts = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
  for (const k of keys) {
    const b = base[k], m = mine[k], t = theirs[k];
    if (META_FIELDS.has(k)) { merged[k] = m !== undefined ? m : t; continue; }
    if (deepEqual(m, t)) { merged[k] = clone(m); continue; }
    if (deepEqual(m, b)) { merged[k] = clone(t); continue; }
    if (deepEqual(t, b)) { merged[k] = clone(m); continue; }
    if ((isPrimitiveArray(m) || m === undefined) && (isPrimitiveArray(t) || t === undefined) && (isPrimitiveArray(b) || b === undefined)) {
      merged[k] = mergeSet(b, m, t); continue;
    }
    const isText = v => v === undefined || v === null || typeof v === 'string';
    if (isText(m) && isText(t) && isText(b) && [m, t, b].some(v => typeof v === 'string' && v.includes('\n'))) {
      const txt = mergeLines(b ?? '', m ?? '', t ?? '');
      if (txt !== null) { merged[k] = txt; continue; }
    }
    conflicts.push(k);
    merged[k] = clone(t); // valeur provisoire : celle du serveur
  }
  // Suppression logique d'un côté, modification de fond de l'autre : à arbitrer.
  if (!conflicts.includes('deleted') && merged.deleted && !(base.deleted)) {
    const changedBy = side => Object.keys({ ...base, ...side }).some(k => k !== 'deleted' && !META_FIELDS.has(k) && !deepEqual(base[k], side[k]));
    const delMine = mine.deleted && !theirs.deleted, delTheirs = theirs.deleted && !mine.deleted;
    if ((delMine && changedBy(theirs)) || (delTheirs && changedBy(mine))) conflicts.push('deleted');
  }
  for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
  return { merged, conflicts };
}

/** Applique des choix de résolution {champ: 'mine'|'theirs'|{value}} sur une fusion. */
export function resolveConflict(merged, mine, theirs, choices) {
  const out = clone(merged || theirs || mine);
  for (const [k, c] of Object.entries(choices)) {
    if (k === '__deleted__') return c === 'mine' ? null : clone(theirs);
    if (c === 'mine') out[k] = clone(mine?.[k]);
    else if (c === 'theirs') out[k] = clone(theirs?.[k]);
    else if (c && typeof c === 'object' && 'value' in c) out[k] = c.value;
    if (out[k] === undefined) delete out[k];
  }
  return out;
}
