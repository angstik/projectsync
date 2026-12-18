// Cartographie des risques : matrice probabilité (occurrence) × impact, 4 × 4.
import { h } from './dom.js';
import { riskScore, riskLevel, statusCategory, PROB_LEVELS, LEVELS } from './model.js';
import { renderMarkdown } from './markdown.js';

const LEVEL_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
export const LEVEL_LABEL = { critical: 'Critique', high: 'Élevé', medium: 'Moyen', low: 'Faible' };

/** Risques ouverts (statut non clos), triés : couleur décroissante, puis occurrence décroissante, puis impact. */
export function sortRisks(ws, risks) {
  const lvl = r => LEVEL_RANK[riskLevel(riskScore(r))] || 0;
  return [...risks].sort((a, b) => lvl(b) - lvl(a) || (b.probability || 0) - (a.probability || 0) || (b.impact || 0) - (a.impact || 0)
    || String(a.title).localeCompare(String(b.title), 'fr'));
}

export const openRisks = (ws, items, isRisk) => items.filter(i => !i.deleted && isRisk(i) && statusCategory(ws, i) !== 'done');

/**
 * @param {object[]} sorted risques déjà triés (la position donne le numéro R1, R2…)
 * @param {{onPick:(it)=>void, prefix?:(it)=>string, onMove?:(it, impact, probability)=>void, info?:(it)=>object}} o
 *   onMove : active le glisser-déposer (nouvelle cotation) ; info : données de l'étiquette flottante pendant le déplacement
 */
export function riskMatrix(sorted, { onPick, prefix = () => '', onMove = null, info = r => r } = {}) {
  const num = new Map(sorted.map((r, i) => [r.id, i + 1]));
  const rated = sorted.filter(r => riskScore(r));
  const impLabel = v => (LEVELS.find(l => l.v === v)?.label || String(v)).replace(/^\d+\s*·\s*/, '');
  const cells = [];
  for (let imp = 4; imp >= 1; imp--) {
    cells.push(h('div', { class: 'rm-ylab', title: impLabel(imp) }, h('b', {}, String(imp)), h('small', {}, impLabel(imp))));
    for (let pro = 1; pro <= 4; pro++) {
      const here = rated.filter(r => r.impact === imp && r.probability === pro);
      cells.push(h('div', { class: 'rm-cell lvl-' + riskLevel(imp * pro), dataset: { imp: String(imp), pro: String(pro) }, title: `Impact ${imp} × occurrence ${pro} = ${imp * pro}` },
        here.map(r => chip(r, `${prefix(r)}R${num.get(r.id)}`, { onPick, onMove, info }))));
    }
  }
  cells.push(h('div', { class: 'rm-corner' }), ...PROB_LEVELS.map(p => h('div', { class: 'rm-xlab', title: p.label }, h('b', {}, p.short), h('small', {}, p.pct))));
  const unrated = sorted.length - rated.length;
  return h('div', { class: 'rmatrix' + (onMove ? ' draggable' : '') },
    h('div', { class: 'rm-axis-y' }, 'Impact ↑'),
    h('div', { class: 'rm-grid' }, cells),
    h('div', { class: 'rm-axis-x' }, 'Occurrence →'),
    h('div', { class: 'rm-legend' }, ['critical', 'high', 'medium', 'low'].map(l => h('span', { class: 'rm-leg lvl-' + l }, LEVEL_LABEL[l])),
      unrated ? h('span', { class: 'muted' }, ` · ${unrated} non coté(s)`) : null),
    onMove ? h('div', { class: 'rm-out', title: 'Déposer ici un risque pour retirer sa cotation' }, '⤓ Déposer ici pour sortir un risque de la cartographie (non coté)') : null);
}

/** Puce d'un risque dans la matrice. */
function chip(r, text, opts) {
  const el = h('button', { type: 'button', class: 'rm-chip', title: r.title }, text);
  return makeRiskDraggable(el, r, { ...opts, label: text, touchAnywhere: true });
}

/**
 * Rend un élément déplaçable vers une case de la matrice (clic = fiche, glisser = nouvelle cotation).
 * touchAnywhere : au doigt, tout l'élément sert de poignée (puces) ; sinon seule la poignée .rgrip
 * (lignes de liste : le reste de la ligne laisse défiler la page).
 * @param {{onPick?, onMove?, info?, label?:string, touchAnywhere?:boolean}} o
 */
export function makeRiskDraggable(el, r, { onPick, onMove, info = x => x, label = '', touchAnywhere = false } = {}) {
  let start = null, dragging = false, ghost = null, target = null, skipClick = false;
  // cible sous le pointeur : une case de la matrice ou la zone « retirer de la cartographie »
  const targetAt = (x, y) => document.elementFromPoint(x, y)?.closest?.('.rm-cell, .rm-out');
  const place = (x, y) => {
    const gw = ghost.offsetWidth, gh = ghost.offsetHeight;
    let left = x + 28, top = y - gh - 28; // hors du doigt / de la souris : au-dessus à droite
    if (left + gw > window.innerWidth - 6) left = x - gw - 28;
    if (top < 6) top = y + 34;
    ghost.style.left = `${Math.max(6, left)}px`; ghost.style.top = `${Math.max(6, Math.min(window.innerHeight - gh - 6, top))}px`;
  };
  const describe = t => {
    const d = info(r);
    const out = t?.classList.contains('rm-out');
    const imp = t && !out ? +t.dataset.imp : r.impact, pro = t && !out ? +t.dataset.pro : r.probability;
    const lvl = !out && imp && pro ? riskLevel(imp * pro) : null;
    ghost.replaceChildren(
      h('div', { class: 'rg-title' }, `${label ? label + ' · ' : ''}${d.title}`),
      d.detail ? h('div', { class: 'rg-detail md', html: renderMarkdown(d.detail) }) : null,
      h('div', { class: 'rg-links' }, `${d.nActions ?? 0} action(s) · ${d.nDecisions ?? 0} décision(s) liée(s)`),
      out ? h('div', { class: 'rg-target rg-out' }, r.impact || r.probability ? '→ Retirer de la cartographie (non coté)' : 'Ce risque n’est pas coté')
        : lvl ? h('div', { class: 'rg-target lvl-' + lvl }, `→ Impact ${imp} × ${PROB_LEVELS[pro - 1]?.short || pro} = ${imp * pro} (${LEVEL_LABEL[lvl]})`)
          : h('div', { class: 'rg-target' }, 'Déposez dans une case pour coter'));
  };
  const clearSel = () => { try { window.getSelection()?.removeAllRanges(); } catch { /* sans effet */ } };
  const mark = t => {
    if (t === target) return;
    document.querySelectorAll('.rm-cell.drop, .rm-out.drop').forEach(c => c.classList.remove('drop'));
    target = t; t?.classList.add('drop');
  };
  // écouteurs posés sur la fenêtre pendant le geste : un rafraîchissement de l'écran (synchronisation)
  // peut retirer l'élément du DOM en cours de route, sans laisser la fiche flottante à l'écran.
  const onWinMove = e => {
    if (!start || e.pointerId !== start.id) return;
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
    e.preventDefault();
    if (!dragging) {
      dragging = true;
      ghost = h('div', { class: 'rm-ghost', role: 'status' });
      document.body.append(ghost); document.body.classList.add('rm-dragging');
      if (e.pointerType !== 'mouse') try { navigator.vibrate?.(12); } catch { /* Android seulement ; sans effet sur iOS */ }
    }
    clearSel();
    mark(targetAt(e.clientX, e.clientY));
    describe(target); place(e.clientX, e.clientY);
  };
  const onWinUp = e => {
    if (!start || e.pointerId !== start.id) return;
    const wasDrag = dragging, t = target;
    end(); skipClick = true;
    setTimeout(() => { skipClick = false; }, 400);
    if (!wasDrag) { if (el.isConnected) onPick?.(r); return; }
    if (!t) return;
    if (t.classList.contains('rm-out')) { if (r.impact || r.probability) onMove(r, null, null); return; }
    const imp = +t.dataset.imp, pro = +t.dataset.pro;
    if (imp !== r.impact || pro !== r.probability) onMove(r, imp, pro);
  };
  const onWinCancel = e => { if (start && e.pointerId === start.id) end(); };
  const onKey = e => { if (e.key === 'Escape') end(); };
  const end = () => {
    window.removeEventListener('pointermove', onWinMove);
    window.removeEventListener('pointerup', onWinUp);
    window.removeEventListener('pointercancel', onWinCancel);
    window.removeEventListener('blur', end);
    window.removeEventListener('keydown', onKey);
    ghost?.remove(); ghost = null; dragging = false; start = null; target = null;
    document.querySelectorAll('.rm-ghost').forEach(g => g.remove()); // filet de sécurité
    document.querySelectorAll('.rm-cell.drop, .rm-out.drop').forEach(c => c.classList.remove('drop'));
    document.body.classList.remove('rm-dragging');
    clearSel();
  };
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch' && !touchAnywhere && !e.target.closest('.rgrip')) return; // ligne : seule la poignée déplace
    if (start) end();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId }; dragging = false; target = null;
    if (onMove) {
      e.preventDefault(); // pas de sélection de texte / de cases (iOS)
      window.addEventListener('pointermove', onWinMove, { passive: false });
      window.addEventListener('pointercancel', onWinCancel);
      window.addEventListener('blur', end);
      window.addEventListener('keydown', onKey);
    }
    window.addEventListener('pointerup', onWinUp);
    try { el.releasePointerCapture?.(e.pointerId); } catch { /* sans effet */ } // iOS capture implicitement au toucher
  });
  // iOS : empêcher la loupe / la sélection / le défilement au toucher sur la poignée
  el.addEventListener('touchstart', e => { if (onMove && (touchAnywhere || e.target.closest('.rgrip'))) e.preventDefault(); }, { passive: false });
  el.addEventListener('touchmove', e => { if (start && onMove) e.preventDefault(); }, { passive: false });
  el.addEventListener('selectstart', e => e.preventDefault());
  el.addEventListener('click', e => { e.stopPropagation(); if (skipClick) { skipClick = false; return; } onPick?.(r); }); // clavier
  return el;
}
