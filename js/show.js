// Vue comité : une diapositive par projet (points d'attention / faits marquants), précisions repliées,
// annexe des décisions numérotées. Adaptée au PC et au smartphone en paysage ; impression une page par diapositive.
import { h, btn, field, dialog, toast } from './dom.js';
import { S, ws, go, canEdit, saveItem, newItem } from './state.js';
import {
  blockDef, statusDef, statusCategory, themeLabel, projectCodes, decisionRefs, decisionDay, riskScore, riskLevel, isOverdue,
} from './model.js';
import { renderMarkdown } from './markdown.js';
import { frDate, todayISO, compareRank } from './util.js';
import { itemView } from './dialogs.js';
import { Z, zone } from './zones.js';
import { riskMatrix, sortRisks, openRisks, LEVEL_LABEL, makeRiskDraggable } from './riskmatrix.js';

const ANNEX_ROWS = 10;
const day = s => String(s || '').slice(0, 10);
const isRisk = (W, it) => it.block === 'risque' || !!blockDef(W, it.block)?.fields?.includes('risk');

/** Date par défaut : dernier comité enregistré avant aujourd'hui, sinon il y a 30 jours. */
export function defaultSince() {
  const today = todayISO();
  const past = S.model.committees.filter(c => !c.deleted && c.date && c.date < today).map(c => c.date).sort();
  if (past.length) return past[past.length - 1];
  const d = new Date(Date.now() - 30 * 864e5);
  return d.toISOString().slice(0, 10);
}

/** Élément « embarqué » : créé, modifié ou décidé depuis la date du dernier comité. */
const touchedSince = (it, since) => day(it.createdAt) >= since || day(it.updatedAt) >= since || (it.decisionDate || '') >= since;

export function startShow(since) {
  S.show = { since: since || defaultSince(), started: false, slide: 0, withOpen: false, open: new Set() };
  go('show');
}

function buildSlides(st) {
  const W = ws();
  const projects = S.model.projects.filter(p => !p.archived);
  const codes = projectCodes(S.model.projects);
  const refs = decisionRefs(S.model);
  const live = S.model.items.filter(i => !i.deleted);
  const byTheme = (a, b) => themeLabel(W, a.theme).localeCompare(themeLabel(W, b.theme), 'fr') || compareRank(a, b);
  const slides = projects.flatMap((p, idx) => {
    const items = live.filter(i => i.projectId === p.id);
    const attention = items.filter(i => isRisk(W, i) && (touchedSince(i, st.since) || (st.withOpen && statusCategory(W, i) !== 'done'))).sort(byTheme);
    // décisions : seule la date de décision compte (une simple correction ultérieure ne les ré-embarque pas)
    const decisions = items.filter(i => i.block === 'decision' && decisionDay(i) >= st.since)
      .sort((a, b) => decisionDay(b).localeCompare(decisionDay(a)));
    const actions = items.filter(i => i.block === 'action' && touchedSince(i, st.since)).sort(byTheme);
    const precisions = items.filter(i => i.block === 'precision').sort(compareRank);
    const projSlide = { kind: 'project', p, n: idx + 1, code: codes.get(p.id), attention, facts: [...decisions, ...actions], precisions };
    const risks = sortRisks(W, openRisks(W, items, i => isRisk(W, i)));
    return risks.length ? [projSlide, { kind: 'risks', p, n: idx + 1, code: codes.get(p.id), risks }] : [projSlide];
  });
  const nProjSlides = slides.length;
  const allDecisions = live.filter(i => i.block === 'decision')
    .sort((a, b) => decisionDay(b).localeCompare(decisionDay(a)) || (refs.get(b.id)?.ref || '').localeCompare(refs.get(a.id)?.ref || ''));
  const pages = Math.max(1, Math.ceil(allDecisions.length / ANNEX_ROWS));
  const fresh = allDecisions.filter(d => decisionDay(d) >= st.since).length;
  st.annexIndex = new Map(allDecisions.map((d, k) => [d.id, nProjSlides + Math.floor(k / ANNEX_ROWS)]));
  for (let k = 0; k < pages; k++) slides.push({ kind: 'annex', rows: allDecisions.slice(k * ANNEX_ROWS, (k + 1) * ANNEX_ROWS), page: k + 1, pages, total: allDecisions.length, fresh, since: st.since });
  return { slides, refs, codes };
}

// ---------- précisions et décisions liées ----------
/** Éléments liés à « it », dans un sens ou dans l'autre. */
function related(it, block) {
  return S.model.items.filter(x => !x.deleted && x.block === block && x.id !== it.id && (it.links?.includes(x.id) || x.links?.includes(it.id)));
}

function relatedButtons(it, refs, st) {
  const pr = related(it, 'precision'), de = related(it, 'decision');
  if (!pr.length && !de.length) return null;
  // chaque bouton n'ouvre que ce qu'il compte
  const openP = e => { e.stopPropagation(); relatedPopup(`Précisions liées à « ${it.title} »`, pr, [], refs, st); };
  const openD = e => { e.stopPropagation(); relatedPopup(`Décisions liées à « ${it.title} »`, [], de, refs, st); };
  return h('div', { class: 'relbtns' },
    pr.length ? h('button', { type: 'button', class: 'relbtn p', title: `${pr.length} précision(s) liée(s)`, onclick: openP }, `${pr.length}P`) : null,
    de.length ? h('button', { type: 'button', class: 'relbtn d', title: `${de.length} décision(s) liée(s)`, onclick: openD }, `${de.length}D`) : null);
}

/** Fenêtre : précisions et/ou décisions, détails dépliables sur place ; fermeture par ✕, Échap, clic hors du cadre ou balayage. */
function relatedPopup(title, precisions, decisions, refs, st) {
  const entry = (x, isDecision) => {
    const r = isDecision ? refs.get(x.id) : null;
    const isNew = isDecision && decisionDay(x) >= st.since;
    const body = h('div', { class: 'rel-detail', hidden: true },
      x.detail ? h('div', { class: 'md', html: renderMarkdown(x.detail) }) : h('p', { class: 'muted' }, 'Pas de détail.'),
      isDecision && x.decisionDate ? h('div', { class: 'muted' }, `Décidé le ${frDate(x.decisionDate)}`) : null,
      isDecision && st.annexIndex?.has(x.id) ? h('button', { type: 'button', class: 'btn small', onclick: () => {
        document.querySelector('dialog[open] .x')?.click();
        st.slide = st.annexIndex.get(x.id); st.hl = x.id; S.render();
        setTimeout(() => document.querySelector(`.slide:not(.off) tr[data-id="${x.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
      } }, '↗ Voir dans le relevé de décisions') : null);
    const head = h('button', { type: 'button', class: 'rel-head', 'aria-expanded': 'false', onclick: () => {
      body.hidden = !body.hidden; head.setAttribute('aria-expanded', String(!body.hidden)); head.classList.toggle('on', !body.hidden);
    } },
    h('span', { class: 'caret', 'aria-hidden': 'true' }, '▸'),
    r ? h('span', { class: 'sref' + (r.provisional ? ' prov' : '') }, r.ref) : null,
    isNew ? h('span', { class: 'snew' }, 'Nouvelle') : null,
    h('span', {}, x.title));
    return h('li', { class: 'rel-item' }, head, body);
  };
  const all = [...precisions, ...decisions];
  const single = all.length === 1;
  const content = [
    precisions.length ? [h('h4', {}, `Précisions (${precisions.length})`), h('ul', { class: 'rel-list' }, precisions.map(x => entry(x, false)))] : null,
    decisions.length ? [h('h4', {}, `Décisions (${decisions.length})`), h('ul', { class: 'rel-list' }, decisions.map(x => entry(x, true)))] : null,
    h('p', { class: 'hint' }, 'Touchez un intitulé pour le déplier. Fermez (✕, Échap, clic à côté ou balayage) pour revenir à la diapositive.'),
  ];
  const p = dialog({ title, zone: Z.coShowRelated, wide: true, swipeClose: true, backdropClose: true, body: content, actions: [{ label: '← Retour à la diapositive', value: null, cls: 'primary' }] });
  if (single) setTimeout(() => document.querySelector('dialog[open] .rel-head')?.click(), 0); // un seul élément : déjà déplié
  return p;
}

// ---------- rendu ----------
function statusBadge(W, it) {
  if (it.block === 'decision') return h('span', { class: 'sbadge done' }, 'Décidé');
  const st = statusDef(W, it.block, it.status);
  if (!st) return h('span', { class: 'sbadge' }, '—');
  return h('span', { class: 'sbadge ' + st.category }, st.label);
}

function row(W, it, refs, st, withRelated) {
  const ref = it.block === 'decision' ? refs.get(it.id) : null;
  const overdue = isOverdue(W, it);
  const linked = (it.links || []).map(id => S.model.byId.get(id)).filter(x => x && !x.deleted && x.block === 'decision');
  return h('tr', { class: 'srow', tabindex: '0', title: 'Ouvrir la fiche', onclick: () => itemView(it), onkeydown: e => { if (e.key === 'Enter') itemView(it); } },
    h('td', { class: 'c-theme' }, themeLabel(W, it.theme) || '—'),
    h('td', { class: 'c-desc' },
      ref ? h('span', { class: 'sref' + (ref.provisional ? ' prov' : '') }, ref.ref) : null,
      it.block === 'action' ? h('span', { class: 'skind' }, 'Action') : null,
      h('div', {}, it.title)),
    h('td', { class: 'c-com' },
      it.detail ? h('div', { class: 'md', html: renderMarkdown(it.detail) }) : null,
      linked.map(d => h('div', { class: 'sarrow' }, `→ ${refs.get(d.id)?.ref || ''} ${d.title}`)),
      riskScore(it) ? h('div', { class: 'smeta' }, `Cotation ${riskScore(it)} / 16`) : null),
    h('td', { class: 'c-stat' }, statusBadge(W, it),
      withRelated && it.block !== 'decision' ? relatedButtons(it, refs, st) : null,
      it.due ? h('div', { class: 'sdue' + (overdue ? ' late' : '') }, `→ ${frDate(it.due)}`) : null,
      it.decisionDate ? h('div', { class: 'sdue' }, frDate(it.decisionDate)) : null));
}

function table(W, label, cls, items, refs, empty, st, withRelated = false) {
  return h('div', { class: 'sgroup' },
    h('div', { class: 'slabel ' + cls }, label),
    h('div', { class: 'stablewrap' }, items.length ? h('table', { class: 'stable' },
      h('thead', {}, h('tr', {}, ['Thème', 'Description', 'Commentaire / Décision', 'Statut'].map(t => h('th', {}, t)))),
      h('tbody', {}, items.map(it => row(W, it, refs, st, withRelated)))) : h('p', { class: 'sempty' }, empty)));
}

function projectSlide(W, s, st, refs, i, count) {
  return h('section', { class: 'slide zoned', id: 'slide-' + i },
    zone(`TE${(i % 9) + 1}`),
    h('div', { class: 'stop' }, h('span', {}, `Chantier #${s.n} – ${s.p.name}`), h('span', { class: 'scode' }, s.code)),
    h('h2', { class: 'stitle' }, h('span', { class: 'sname' }, s.p.name), s.p.subtitle ? [' : ', h('span', {}, s.p.subtitle)] : null),
    h('div', { class: 'sprec' },
      h('button', { type: 'button', class: 'precbtn', disabled: !s.precisions.length,
        onclick: () => relatedPopup(`Précisions · ${s.p.name}`, s.precisions, [], refs, st) },
      `Précisions (${s.precisions.length})`)),
    table(W, 'Points d’attention', 'red', s.attention, refs, `Aucun point d’attention depuis le ${frDate(st.since)}.`, st, true),
    table(W, 'Faits marquants', 'green', s.facts, refs, `Aucune décision ni action depuis le ${frDate(st.since)}.`, st, true),
    h('div', { class: 'sfoot' }, h('span', {}, `Depuis le ${frDate(st.since)}`), h('span', {}, `${i + 1} / ${count}`)));
}

/** Diapositive risques : cartographie à gauche ; à droite les risques ouverts (couleur puis occurrence décroissantes). */
function risksSlide(W, s, st, i, count) {
  const list = s.risks;
  const linkedN = (r, block) => S.model.items.filter(x => !x.deleted && x.block === block && x.id !== r.id && (r.links?.includes(x.id) || x.links?.includes(r.id))).length;
  const dragOpts = {
    onPick: r => itemView(r),
    onMove: canEdit() ? (r, impact, probability) => rateInCommittee(r, impact, probability) : null,
    info: r => ({ ...r, nActions: linkedN(r, 'action'), nDecisions: linkedN(r, 'decision') }),
  };
  return h('section', { class: 'slide risks zoned', id: 'slide-' + i },
    zone(`TU${(s.n - 1) % 9 + 1}`),
    h('div', { class: 'stop' }, h('span', {}, `Chantier #${s.n} – ${s.p.name}`), h('span', { class: 'scode' }, s.code)),
    h('h2', { class: 'stitle' }, h('span', { class: 'sname' }, 'Risques'), ` : ${list.length} ouvert(s)`),
    h('div', { class: 'rslide' },
      h('div', { class: 'rs-left' }, riskMatrix(list, dragOpts)),
      h('ol', { class: 'rs-list' }, list.map((r, k) => {
        const lvl = riskLevel(riskScore(r));
        return makeRiskDraggable(h('li', { class: 'rs-item' + (dragOpts.onMove ? ' can-drag' : ''), tabindex: '0', title: dragOpts.onMove ? 'Clic : fiche · Glisser vers une case : coter' : 'Ouvrir la fiche', onkeydown: e => { if (e.key === 'Enter') itemView(r); } },
          dragOpts.onMove ? h('span', { class: 'rgrip', 'aria-hidden': 'true' }, '⠿') : null,
          h('span', { class: 'rnum lvl-' + (lvl || 'none'), title: lvl ? `${LEVEL_LABEL[lvl]} · impact ${r.impact} × occurrence ${r.probability}` : 'Non coté' }, `R${k + 1}`),
          h('div', { class: 'rs-main' },
            h('div', { class: 'rs-title' }, r.title, r.theme ? h('small', { class: 'rs-theme' }, ` · ${themeLabel(W, r.theme)}`) : null),
            r.detail ? h('div', { class: 'rs-detail md', html: renderMarkdown(r.detail) }) : null),
          h('div', { class: 'rs-stat' }, statusBadge(W, r), r.due ? h('div', { class: 'sdue' + (isOverdue(W, r) ? ' late' : '') }, `→ ${frDate(r.due)}`) : null)), r, { ...dragOpts, label: `R${k + 1}` });
      }))),
    h('div', { class: 'sfoot' }, h('span', {}, 'Risques ouverts · tri : criticité puis occurrence décroissantes'), h('span', {}, `${i + 1} / ${count}`)));
}

// ---------- cotations faites en comité : une décision groupée par projet et par jour ----------
const cot = (i, p) => (i && p ? `${i}×${p} (${LEVEL_LABEL[riskLevel(i * p)]})` : 'non coté');

async function rateInCommittee(r, impact, probability) {
  await saveItem({ ...r, impact, probability }, impact ? `cotation en comité → impact ${impact} × occurrence ${probability}` : 'cotation retirée en comité');
  const day = todayISO();
  const prev = S.model.items.find(i => !i.deleted && i.block === 'decision' && i.projectId === r.projectId && i.committeeRating === day);
  const entries = (prev?.ratings || []).map(e => ({ ...e }));
  let e = entries.find(x => x.riskId === r.id);
  if (!e) { e = { riskId: r.id, title: r.title, from: [r.impact ?? null, r.probability ?? null] }; entries.push(e); }
  e.to = [impact, probability]; e.title = r.title;
  const kept = entries.filter(x => String(x.from) !== String(x.to)); // retour à la cotation d'origine : ligne retirée
  const detail = kept.map(x => `- « ${x.title} » : ${cot(...x.from)} → **${cot(...x.to)}**`).join('\n');
  const links = [...new Set([...(prev?.links || []).filter(id => kept.some(x => x.riskId === id)), ...kept.map(x => x.riskId)])];
  const base = prev || newItem(r.projectId, 'decision', { committeeRating: day });
  const title = `Cotation des risques en comité (${kept.length} risque${kept.length > 1 ? 's' : ''})`;
  if (!kept.length) { if (prev) await saveItem({ ...prev, ratings: [], links: [], deleted: true }, 'cotations en comité annulées'); return; }
  await saveItem({ ...base, title, detail, decisionDate: day, ratings: kept, links, deleted: false }, `cotations en comité du ${frDate(day)}`);
}

function annexSlide(W, s, refs, codes, i, count, st) {
  const projectName = id => S.model.projects.find(p => p.id === id)?.name || id;
  return h('section', { class: 'slide annex zoned', id: 'slide-' + i },
    zone(`TI${((s.page - 1) % 9) + 1}`),
    h('div', { class: 'stop' }, h('span', {}, 'Annexe'), h('span', {}, s.pages > 1 ? `${s.page} / ${s.pages}` : '')),
    h('h2', { class: 'stitle' }, h('span', { class: 'sname' }, 'Relevé de décisions'), ` (${s.fresh} nouvelle${s.fresh > 1 ? 's' : ''} / ${s.total})`),
    h('p', { class: 'ssub' }, `De la plus récente à la plus ancienne · nouvelles = décidées depuis le ${frDate(s.since)}`),
    s.rows.length ? h('div', { class: 'stablewrap' }, h('table', { class: 'stable annex-t' },
      h('thead', {}, h('tr', {}, ['Réf.', 'Projet', 'Thème', 'Décision', 'Commentaire', 'Date'].map(t => h('th', {}, t)))),
      h('tbody', {}, s.rows.map(d => {
        const r = refs.get(d.id);
        const isNew = decisionDay(d) >= s.since;
        return h('tr', { class: 'srow' + (isNew ? ' new' : '') + (st.hl === d.id ? ' hl' : ''), 'data-id': d.id, tabindex: '0', onclick: () => itemView(d), onkeydown: e => { if (e.key === 'Enter') itemView(d); } },
          h('td', { class: 'c-ref' }, h('span', { class: 'sref' + (r?.provisional ? ' prov' : '') }, r?.ref || ''), isNew ? h('span', { class: 'snew' }, 'Nouvelle') : null),
          h('td', {}, `${codes.get(d.projectId) || ''} · ${projectName(d.projectId)}`),
          h('td', {}, themeLabel(W, d.theme) || '—'),
          h('td', { class: 'c-desc' }, d.title),
          h('td', { class: 'c-com' }, d.detail ? h('div', { class: 'md', html: renderMarkdown(d.detail) }) : ''),
          h('td', { class: 'c-date' }, frDate(decisionDay(d))));
      })))) : h('p', { class: 'sempty' }, 'Aucune décision enregistrée.'),
    s.rows.some(d => refs.get(d.id)?.provisional) ? h('p', { class: 'sfootnote' }, 'Références en italique : provisoires, définitives au prochain enregistrement de la décision.') : null,
    h('div', { class: 'sfoot' }, h('span', {}, 'Annexe : relevé de toutes les décisions'), h('span', {}, `${i + 1} / ${count}`)));
}

function setup(st) {
  const since = h('input', { type: 'date', class: 'field', value: st.since, required: true });
  const withOpen = h('input', { type: 'checkbox', checked: st.withOpen });
  const last = defaultSince();
  return h('div', { class: 'shell narrow' }, h('form', { class: 'card zoned', onsubmit: e => {
    e.preventDefault();
    st.since = since.value || last; st.withOpen = withOpen.checked; st.started = true; st.slide = 0;
    S.render();
  } },
  zone(Z.coShowSetup),
  h('h2', {}, 'Vue comité'),
  h('p', {}, 'Une diapositive par projet (points d’attention et faits marquants), puis une annexe avec toutes les décisions, numérotées par projet et par thème.'),
  field('Date du dernier comité', since, `N’embarque que les décisions prises depuis cette date, et les risques et actions créés ou modifiés depuis. Proposé : ${frDate(last)}.`),
  h('label', { class: 'check' }, withOpen, ' Ajouter les points d’attention encore ouverts, même sans changement'),
  h('div', { class: 'controls' }, btn('Annuler', () => go('committees')), h('button', { type: 'submit', class: 'btn primary' }, '▶ Démarrer'))));
}

export function viewShow() {
  const st = S.show || (S.show = { since: defaultSince(), started: false, slide: 0, withOpen: false, open: new Set() });
  if (!ws()) return h('div', { class: 'shell' }, h('p', {}, 'Programme non chargé.'));
  if (!st.started) return setup(st);
  const W = ws();
  const { slides, refs, codes } = buildSlides(st);
  st.slide = Math.max(0, Math.min(st.slide, slides.length - 1));
  const goTo = k => { st.slide = Math.max(0, Math.min(k, slides.length - 1)); S.render(); };
  const bar = h('div', { class: 'showbar zoned noprint' }, zone(Z.coShowBar),
    btn('✕', () => go('committees'), 'small ghost', { title: 'Quitter la vue comité' }),
    btn('◀', () => goTo(st.slide - 1), 'small', { disabled: st.slide === 0, title: 'Précédente (←)' }),
    h('select', { class: 'select', 'aria-label': 'Aller à la diapositive', onchange: e => goTo(+e.target.value), value: String(st.slide) },
      slides.map((s, i) => h('option', { value: String(i) }, `${i + 1}. ${s.kind === 'project' ? s.p.name : s.kind === 'risks' ? `${s.p.name} · risques` : `Relevé de décisions${s.pages > 1 ? ' ' + s.page + '/' + s.pages : ''}`}`))),
    btn('▶', () => goTo(st.slide + 1), 'small', { disabled: st.slide === slides.length - 1, title: 'Suivante (→)' }),
    h('span', { class: 'spacer' }),
    btn(`Depuis le ${frDate(st.since)}`, () => { st.started = false; S.render(); }, 'small', { title: 'Changer la date du dernier comité' }),
    document.fullscreenEnabled ? btn('⛶', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}), 'small', { title: 'Plein écran' }) : null,
    btn('🖨', () => printDeck(deck), 'small', { title: 'Imprimer / PDF (une page par diapositive)' }));
  const deck = h('div', { class: 'deck' }, slides.map((s, i) => {
    const el = s.kind === 'project' ? projectSlide(W, s, st, refs, i, slides.length)
      : s.kind === 'risks' ? risksSlide(W, s, st, i, slides.length) : annexSlide(W, s, refs, codes, i, slides.length, st);
    if (i !== st.slide) el.classList.add('off');
    return el;
  }));
  // balayage latéral : diapositive suivante / précédente
  let x0 = null, y0 = 0;
  deck.addEventListener('touchstart', e => {
    // geste sur un risque (puce, poignée) : réservé au glisser-déposer, pas de changement de diapositive
    if (e.touches.length !== 1 || e.target.closest?.('.rm-chip, .rgrip, .rm-out') || document.body.classList.contains('rm-dragging')) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  deck.addEventListener('touchend', e => {
    if (x0 === null || document.body.classList.contains('rm-dragging')) { x0 = null; return; }
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) goTo(st.slide + (dx < 0 ? 1 : -1));
  }, { passive: true });
  return h('div', { class: 'cshow' }, bar, h('div', { class: 'portrait-hint noprint' }, '↻ Tournez le téléphone en paysage pour une meilleure lecture.'), deck);
}

// ---------- impression ----------
/** iOS, application installée (écran d'accueil) : window.print() n'y fait rien (limite d'Apple). */
const iosStandalone = () => /iPad|iPhone|iPod/.test(navigator.userAgent) && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1 && navigator.standalone === true);

function printDeck(deck) {
  if (!iosStandalone()) { window.print(); return; }
  // repli : copie autonome du support (styles inclus), à ouvrir dans l'aperçu iOS puis Partager › Imprimer
  const choice = dialog({ title: 'Imprimer le support', body: h('div', {},
    h('p', {}, 'Dans l’application installée sur l’écran d’accueil, iOS ne permet pas d’imprimer directement.'),
    h('p', {}, 'Le support (une diapositive par page) est enregistré dans un fichier : ouvrez-le, puis touchez ', h('b', {}, 'Partager › Imprimer'), ' (ou « Enregistrer en PDF » via Imprimer).')),
    actions: [{ label: 'Annuler', value: false }, { label: 'Créer le fichier', value: true, cls: 'primary' }] });
  choice.then(async ok => {
    if (!ok) return;
    try {
      const css = await (await fetch('css/app.css')).text();
      const clone = deck.cloneNode(true);
      clone.querySelectorAll('.off').forEach(s => s.classList.remove('off'));
      clone.querySelectorAll('.noprint, .zone, .rm-out, .rgrip').forEach(n => n.remove());
      const name = `Comite-${(S.show?.since || '').replace(/[^0-9-]/g, '') || 'support'}.html`;
      const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name.replace('.html', '')}</title>
<style>${css}
body{background:#fff}.cshow{position:static;display:block;min-height:0;background:#fff}.deck{display:block;padding:8px}
.deck>.slide{margin:0 auto 16px}.deck>.slide:last-child{break-after:auto;page-break-after:auto}</style>
</head><body><div class="cshow">${clone.outerHTML}</div></body></html>`;
      const file = new File([html], name, { type: 'text/html' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
      const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove();
    } catch (e) { if (e?.name !== 'AbortError') toast(`Impression impossible : ${e.message}`, 'bad'); }
  });
}

// navigation au clavier
if (typeof document !== 'undefined') document.addEventListener('keydown', e => {
  if (S.view?.name !== 'show' || !S.show?.started || document.querySelector('dialog[open]')) return;
  if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); S.show.slide++; S.render(); }
  else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); S.show.slide = Math.max(0, S.show.slide - 1); S.render(); }
  else if (e.key === 'Escape' && !document.fullscreenElement) go('committees');
});

export { canEdit };
