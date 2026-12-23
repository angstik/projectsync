// Boîtes de dialogue métier : élément, acteur, comité, historique, import.
import { h, btn, field, select, dialog, toast } from './dom.js';
import {
  S, ws, saveItem, newItem, createPerson, savePerson, createCommittee, saveCommittee, projectName, canAdmin, canEdit, itemLabel,
  myInitials, setMyProfile, adoptProfile, myId, myAvatar, myIdentity, myColor, myTeams, fullName, EMAIL_RE, providerLabel, initialsTakenBy, focusItem, go,
  contactContext, mailtoLink, teamsLink, contactHtml, contactBody, contactSubject,
  myAccount, accountLinkMode, accountIdentity, profileForAccount, sameAccount, accountLabel, linkMyAccount, dismissLinkProposal, personAccount, gitlabMembers, roleName,
} from './state.js';
import { AVATAR_GROUPS, photoToAvatar, isPhotoData, COLOR_PALETTE, isColor, needsDarkText } from './avatars.js';
import { Z } from './zones.js';
import { blockDef, statusDef, themeLabel, hasField, LEVELS, PROB_LEVELS, RISK_RULES, FIELD_LABELS, paths, riskScore, riskLevel, personLabel, suggestInitials, contributor, initialsFor, INITIALS_RE } from './model.js';
import { renderMarkdown } from './markdown.js';
import { frDate, frDateTime, todayISO, escapeHtml } from './util.js';
import { parseLegacy, planLegacyImport, buildImportWrites } from './legacy.js';


// ---------- choix d'un responsable : utilisateurs connus seulement (annuaire et contributeurs) ----------
const PICK_MAX = 5; // la liste n'apparaît que sous 6 possibilités
const fold = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Personnes proposables : membres et acteurs de l'annuaire, puis contributeurs sans fiche d'annuaire. */
export function knownOwners() {
  const people = S.model.people.filter(p => !p.deleted);
  const linked = new Set(people.map(p => String(p.contributorId || '').toLowerCase()).filter(Boolean));
  return [
    ...people.map(p => ({ key: p.id, personId: p.id, name: p.name, initials: (p.initials || suggestInitials(p.name)).toUpperCase(), avatar: p.avatar === undefined && p.kind === 'external' ? DEFAULT_PERSON_AVATAR : p.avatar, color: p.color,
      sub: p.kind === 'external' ? `Acteur externe${p.org ? ' · ' + p.org : ''}` : 'Membre' })),
    ...S.model.contributors.filter(c => !c.deleted && !linked.has(String(c.id).toLowerCase())).map(c => ({
      key: 'c:' + c.id, contributor: c, name: fullName(c) || c.initials, initials: String(c.initials || '').toUpperCase(), avatar: c.avatar, color: c.color, sub: 'Contributeur' })),
  ];
}

/**
 * Champ « responsable » : saisie des initiales (ou du début d'un nom) ; les correspondances ne sont listées
 * qu'en dessous de 6 possibilités. Seuls les utilisateurs connus sont proposés (les nouveaux s'ajoutent dans
 * l'Annuaire). value() renvoie l'identifiant de fiche d'annuaire (créée pour un contributeur qui n'en a pas).
 */
export function ownerPicker(currentId, { onChange, placeholder = 'Initiales ou début du nom', compact = false, only = null } = {}) {
  const all = knownOwners().filter(o => !only || only.has(o.personId));
  let chosen = currentId ? (all.find(o => o.personId === currentId) || { key: currentId, personId: currentId, name: personLabel(S.model, currentId), initials: '', sub: '' }) : null;
  const input = h('input', { class: 'field owner-q', autocomplete: 'off', spellcheck: 'false', placeholder, 'aria-label': 'Responsable' });
  const list = h('div', { class: 'owner-list', role: 'listbox' });
  const chip = h('div', { class: 'owner-chip' });
  const badge = o => paint(h('span', { class: 'ini' + (o.avatar ? ' has-av' : '') }, avatarEl(o.avatar), h('b', {}, o.initials || '··')), o.color);
  // initiales (« CD »), début d'un mot du nom (« dur »), initiale du prénom + début du nom (« CDur ») ou
  // plusieurs débuts de mots (« ch du »)
  const matches = q => {
    const f = fold(q).trim(); if (!f) return [];
    const toks = f.split(/\s+/);
    return all.filter(o => {
      const words = fold(o.name).split(/[\s'-]+/).filter(Boolean);
      if (toks.length > 1) return toks.every(t => words.some(w => w.startsWith(t)));
      return fold(o.initials).startsWith(f) || words.some(w => w.startsWith(f))
        || (words.length > 1 && (words[0][0] + words.slice(1).join('')).startsWith(f)) || (f.length >= 3 && words.join(' ').includes(f));
    });
  };
  const pick = o => { chosen = o; input.value = ''; draw(); onChange?.(o); };
  const draw = () => {
    chip.replaceChildren(...(chosen ? [badge(chosen), ' ', h('span', {}, chosen.name), chosen.sub ? h('small', { class: 'muted' }, ` · ${chosen.sub}`) : null,
      h('button', { type: 'button', class: 'owner-clear', title: 'Retirer le responsable', 'aria-label': 'Retirer le responsable', onclick: () => { chosen = null; draw(); onChange?.(null); input.focus(); } }, '✕')] : []));
    chip.hidden = !chosen; input.hidden = !!chosen && compact;
    const q = input.value;
    const m = matches(q);
    list.replaceChildren(...(!q.trim() ? []
      : !m.length ? [h('p', { class: 'muted small' }, 'Aucun utilisateur connu ne correspond. ',
        canEdit() && !only ? h('button', { type: 'button', class: 'linklike', onclick: async () => {
          const q = input.value.trim();
          const p = await personDialog(null, { kind: canAdmin() ? 'member' : 'external', name: q.length > 3 ? q : '' });
          if (p?.id) { const o = knownOwners().find(x => x.personId === p.id); if (o) { all.push(o); pick(o); } }
        } }, '+ Ajouter à l’Annuaire') : 'Ajoutez-le dans l’Annuaire.')]
        : m.length > PICK_MAX ? [h('p', { class: 'muted small' }, `${m.length} correspondances : précisez (initiales puis début du nom, ex. « CDur »).`)]
          : m.map((o, k) => h('button', { type: 'button', class: 'owner-opt', role: 'option', 'data-k': k, onclick: () => pick(o) }, badge(o), ' ', h('span', {}, o.name), h('small', { class: 'muted' }, ` · ${o.sub}`)))));
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { const m = matches(input.value); if (m.length && m.length <= PICK_MAX) { e.preventDefault(); pick(m[0]); } else if (input.value.trim()) e.preventDefault(); }
  });
  draw();
  const el = h('div', { class: 'owner-picker' + (compact ? ' compact' : '') }, chip, input, list);
  return {
    el,
    /** Identifiant de fiche d'annuaire ('' si aucun) ; crée la fiche d'un contributeur qui n'en a pas encore. */
    async value() {
      if (!chosen) return '';
      if (chosen.personId) return chosen.personId;
      const c = chosen.contributor;
      const p = await createPerson({ name: chosen.name, kind: 'member', contributorId: c.id, email: c.email || '', initials: chosen.initials, avatar: c.avatar || '', color: c.color || '' });
      chosen = { ...chosen, personId: p.id };
      return p.id;
    },
    get chosen() { return chosen; },
  };
}

/** Sélecteur multiple avec recherche (liens entre éléments). */
function multiPicker(options, selected, placeholder) {
  const sel = new Set(selected);
  const q = h('input', { class: 'field', type: 'search', placeholder });
  const list = h('div', { class: 'picker' });
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    list.replaceChildren(...options.filter(o => !t || o.label.toLowerCase().includes(t) || sel.has(o.value)).slice(0, 200).map(o =>
      h('label', { class: 'pick' + (sel.has(o.value) ? ' on' : '') },
        h('input', { type: 'checkbox', checked: sel.has(o.value), onchange: e => { e.target.checked ? sel.add(o.value) : sel.delete(o.value); draw(); } }),
        h('span', {}, o.label), o.sub ? h('small', {}, o.sub) : null)));
    if (!list.children.length) list.append(h('div', { class: 'muted' }, 'Aucun résultat'));
  };
  q.addEventListener('input', draw);
  draw();
  return { el: h('div', {}, q, list), values: () => [...sel] };
}

/**
 * Création / modification d'un élément.
 * @param {object|null} item élément existant ou null
 * @param {{projectId?:string, block?:string, committeeId?:string}} ctx
 */
export async function itemDialog(item, ctx = {}) {
  const W = ws();
  const isNew = !item;
  let it = item ? { ...item } : newItem(ctx.projectId || S.model.projects.find(p => !p.archived)?.id, ctx.block || W.blocks[0].key, {
    ...(ctx.committeeId ? { committees: [ctx.committeeId] } : {}),
    ...(ctx.links ? { links: ctx.links } : {}),
    ...(ctx.theme ? { theme: ctx.theme } : {}),
    ...(ctx.title ? { title: ctx.title } : {}),
  });
  let follow = null; // bloc de l'élément lié à créer juste après l'enregistrement

  const projSel = select(S.model.projects.filter(p => !p.archived || p.id === it.projectId).map(p => ({ value: p.id, label: p.name })), it.projectId, { disabled: !isNew });
  const blockSel = select(W.blocks.map(b => ({ value: b.key, label: b.label })), it.block);
  const title = h('input', { class: 'field', required: true, value: it.title, maxlength: 300 });
  const theme = select([{ value: '', label: '— Aucun —' }, ...(W.themes || []).map(t => ({ value: t.key, label: t.label }))], it.theme || '');
  const detail = h('textarea', { class: 'field area', value: it.detail || '', rows: 5 });
  const statusWrap = h('div');
  const owner = ownerPicker(it.ownerId || '');
  const due = h('input', { class: 'field', type: 'date', value: it.due || '' });
  const decisionDate = h('input', { class: 'field', type: 'date', value: it.decisionDate || '' });
  const lv = (v, levels) => select([{ value: '', label: '—' }, ...levels.map(l => ({ value: String(l.v), label: l.label }))], v ? String(v) : '');
  const impact = lv(it.impact, LEVELS), probability = lv(it.probability, PROB_LEVELS);
  const score = h('span', { class: 'score' });
  const drawScore = () => {
    const s = riskScore({ impact: +impact.value, probability: +probability.value });
    score.className = 'score lvl-' + (riskLevel(s) || 'none');
    score.textContent = s ? `Score ${s} / 16` : 'Non coté';
  };
  impact.addEventListener('change', drawScore); probability.addEventListener('change', drawScore); drawScore();

  const others = S.model.items.filter(x => !x.deleted && x.id !== it.id).map(x => ({
    value: x.id, label: x.title, sub: `${projectName(x.projectId)} · ${blockDef(W, x.block)?.label || x.block}`,
  }));
  const links = multiPicker(others, it.links || [], 'Rechercher un élément à lier…');
  const comms = multiPicker(S.model.committees.filter(c => !c.deleted).map(c => ({ value: c.id, label: c.title, sub: c.date })), it.committees || [], 'Rechercher un comité…');

  const dynamic = h('div');
  const drawStatus = () => {
    const def = blockDef(W, blockSel.value);
    if (def?.statuses?.length) {
      const cur = def.statuses.some(s => s.key === it.status) ? it.status : def.statuses[0].key;
      const s = select(def.statuses.map(x => ({ value: x.key, label: x.label })), cur, { id: 'status-sel' });
      statusWrap.replaceChildren(field('Statut', s));
    } else statusWrap.replaceChildren();
    const b = blockSel.value;
    dynamic.replaceChildren(...[
      hasField(W, b, 'owner') ? field(FIELD_LABELS.owner, owner.el, 'Saisissez les initiales : la liste s’affiche dès qu’il reste moins de 6 possibilités. Seuls les utilisateurs connus (annuaire, contributeurs) sont proposés ; ajoutez les autres dans l’Annuaire.') : null,
      hasField(W, b, 'due') ? field(FIELD_LABELS.due, due) : null,
      hasField(W, b, 'decisionDate') ? field(FIELD_LABELS.decisionDate, decisionDate) : null,
      hasField(W, b, 'risk') ? field(FIELD_LABELS.risk, h('div', { class: 'row3' }, h('label', { class: 'inl' }, 'Impact', impact), h('label', { class: 'inl' }, 'Occurrence', probability), score,
        btn('ⓘ Aide risques', () => riskHelpDialog(riskLevel(riskScore({ impact: +impact.value, probability: +probability.value }))), 'small ghost'))) : null,
      followUpBox(W, b, kind => { follow = kind; dynamic.closest('form').requestSubmit(); }, 'Enregistrer puis créer, lié à cet élément :'),
    ].filter(Boolean));
  };
  blockSel.addEventListener('change', drawStatus);
  drawStatus();

  const body = [
    isNew ? h('div', { class: 'row2' }, field('Projet', projSel), field('Type', blockSel)) : field('Type (changer convertit l’élément)', blockSel),
    field('Intitulé', title),
    h('div', { class: 'row2' }, field('Thème de regroupement', theme, canAdmin() ? 'Les thèmes se gèrent dans Réglages › Thèmes.' : null), statusWrap),
    field('Description', detail, 'Markdown simple : **gras**, *italique*, listes « - », liens [texte](https://…)'),
    dynamic,
    h('details', { class: 'more', open: !!(it.links?.length || it.committees?.length || ctx.committeeId) },
      h('summary', {}, `Liens et comités (${(it.links?.length || 0) + (it.committees?.length || 0)})`),
      field('Éléments liés', links.el, 'Ex. : un risque traité par une action, clos par une décision.'),
      field('Comités / instances', comms.el)),
  ];

  const res = await dialog({
    title: isNew ? 'Nouvel élément' : 'Modifier l’élément', zone: Z.dlItem,
    body, wide: true,
    actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      const t = title.value.trim();
      if (!t) throw new Error('L’intitulé est obligatoire');
      const b = blockSel.value;
      const def = blockDef(W, b);
      const ownerId = hasField(W, b, 'owner') ? await owner.value() : (it.ownerId || '');
      const statusEl = statusWrap.querySelector('select');
      const next = {
        ...it,
        projectId: isNew ? projSel.value : it.projectId,
        block: b, title: t, detail: detail.value.replace(/\s+$/, ''), theme: theme.value,
        status: def?.statuses?.length ? statusEl.value : '',
        ownerId: hasField(W, b, 'owner') ? ownerId : (it.ownerId || ''),
        due: hasField(W, b, 'due') ? due.value : (it.due || ''),
        decisionDate: hasField(W, b, 'decisionDate') ? decisionDate.value : (it.decisionDate || ''),
        impact: hasField(W, b, 'risk') ? (+impact.value || null) : (it.impact ?? null),
        probability: hasField(W, b, 'risk') ? (+probability.value || null) : (it.probability ?? null),
        links: links.values(), committees: comms.values(),
      };
      if (!next.projectId) throw new Error('Aucun projet : créez d’abord un projet dans Réglages › Projets');
      if (isNew && next.block !== it.block) {
        // rang en fin du bloc choisi
        const fresh = newItem(next.projectId, next.block);
        next.rank = fresh.rank;
      }
      await saveItem(next, isNew ? 'création' : (item.block !== b ? `converti en ${def.label}` : 'modification'));
      return next;
    },
  });
  if (res && typeof res === 'object' && follow) await createLinked(res, follow);
  else follow = null;
  return res;
}

// ---------- Éléments liés (risque -> actions / précisions, action -> décisions) ----------
const isRiskBlock = (W, key) => key === 'risque' || !!blockDef(W, key)?.fields?.includes('risk');

/** Blocs proposés à la création depuis un élément du bloc donné. */
export function followUpsFor(W, blockKey) {
  const exists = k => W.blocks.some(b => b.key === k);
  let targets = [];
  if (isRiskBlock(W, blockKey)) targets = ['action', 'precision', 'decision'];
  else if (blockKey === 'action') targets = ['decision'];
  return targets.filter(exists).map(k => ({ block: k, label: (blockDef(W, k)?.label || k).replace(/s(\s|$)/, '$1').trim() }));
}

function followUpBox(W, blockKey, onPick, text) {
  if (!canEdit()) return null;
  const f = followUpsFor(W, blockKey);
  if (!f.length) return null;
  return h('div', { class: 'followups' }, h('span', { class: 'muted' }, text),
    f.map(x => btn(`+ ${x.label}`, () => onPick(x.block), 'small')));
}

/** Ouvre la création d'un élément lié à « source » (même projet, même thème, lien réciproque visible). */
export function createLinked(source, block) {
  return itemDialog(null, { projectId: source.projectId, block, links: [source.id], theme: source.theme || '' });
}

/** Lecture seule d'un élément ; balayage latéral pour fermer. */
export async function itemView(it) {
  const W = ws(), def = blockDef(W, it.block), st = statusDef(W, it.block, it.status);
  const backlinks = S.model.items.filter(x => !x.deleted && x.links?.includes(it.id));
  const linkRow = (x, dir) => x && !x.deleted ? h('li', {}, h('button', { class: 'jump', type: 'button', onclick: () => { document.querySelector('dialog[open] .x')?.click(); focusItem(x.id); } },
    `${dir} ${blockDef(W, x.block)?.label?.split(' ')[0] || ''} : ${x.title}`), h('span', { class: 'muted' }, ` — ${projectName(x.projectId)}`)) : null;
  const overdue = it.due && it.due < new Date().toISOString().slice(0, 10) && st?.category !== 'done';
  let follow = null;
  const body = [
    h('div', { class: 'view-badges' },
      h('span', { class: 'chip' }, def?.label || it.block),
      st ? h('span', { class: 'stchip', dataset: { cat: st.category } }, st.label) : null,
      it.due ? h('span', { class: 'due' + (overdue ? ' late' : '') }, `→ ${frDate(it.due)}`) : null,
      it.theme ? h('span', { class: 'chip theme' }, themeLabel(W, it.theme)) : null,
      riskBadge(it)),
    h('h3', { class: 'view-title' }, it.title),
    it.detail ? h('div', { class: 'md view-detail', html: renderMarkdown(it.detail) }) : h('p', { class: 'muted' }, 'Pas de description.'),
    riskScore(it) ? (() => { const k = riskLevel(riskScore(it)); const r = RISK_RULES[k]; return h('div', { class: 'rhelp-row lvl-' + k },
      h('b', {}, `${r.icon} ${r.label} (${riskScore(it)}/16)`), h('span', {}, r.rule), btn('ⓘ', () => riskHelpDialog(k), 'small ghost', { title: 'Aide risques' })); })() : null,
    h('dl', { class: 'kv' },
      h('dt', {}, 'Projet'), h('dd', {}, projectName(it.projectId)),
      it.ownerId ? [h('dt', {}, 'Responsable'), h('dd', {}, personBadge(it.ownerId, contactContext(it)), ' ', personLabel(S.model, it.ownerId))] : null,
      it.decisionDate ? [h('dt', {}, 'Décision du'), h('dd', {}, frDate(it.decisionDate))] : null,
      it.committees?.length ? [h('dt', {}, 'Comités'), h('dd', {}, it.committees.map(c => S.model.byId.get(c)?.title).filter(Boolean).join(', '))] : null,
      h('dt', {}, 'Contributions'), h('dd', { class: 'authors-dd' },
        it.createdBy ? [initialsBadge(it.createdBy, it.createdByInitials, { title: 'Création', context: contactContext(it) }), ` créé le ${frDateTime(it.createdAt)}`] : null,
        it.updatedAt && it.updatedAt !== it.createdAt ? [h('br'), initialsBadge(it.updatedBy, it.updatedByInitials, { title: 'Dernière modification', context: contactContext(it) }), ` modifié le ${frDateTime(it.updatedAt)}`] : null)),
    (it.links?.length || backlinks.length) ? [h('h4', {}, 'Éléments liés'), h('ul', { class: 'xlist' },
      (it.links || []).map(id => linkRow(S.model.byId.get(id), '→')), backlinks.map(x => linkRow(x, '←')))] : null,
    !it.deleted ? followUpBox(W, it.block, kind => { follow = kind; document.querySelector('dialog[open] .x')?.click(); }, 'Créer, lié à cet élément :') : null,
    h('p', { class: 'hint swipe-hint' }, 'Balayez latéralement pour fermer.'),
  ];
  const actions = [{ label: 'Fermer', value: null }];
  if (S.backend && it._path && S.engine?.docs.has(it._path)) actions.push({ label: 'Historique', value: 'history' });
  if (canEdit() && !it.deleted) actions.push({ label: 'Modifier', value: 'edit', cls: 'primary' });
  const v = await dialog({ title: 'Fiche', zone: Z.dlView, wide: true, swipeClose: true, body, actions });
  if (follow) return createLinked(it, follow);
  if (v === 'edit') return itemDialog(it);
  if (v === 'history') return historyDialog(it);
  return v;
}

/** Liste d'éléments (tuiles d'indicateurs de la vue d'ensemble). */
export function itemsListDialog(title, items) {
  const W = ws();
  return dialog({
    title: `${title} (${items.length})`, zone: Z.dlList, wide: true, swipeClose: true,
    body: items.length ? h('ul', { class: 'xlist' }, items.slice(0, 300).map(i => {
      const st = statusDef(W, i.block, i.status);
      return h('li', {}, h('button', { class: 'jump', type: 'button', onclick: () => { document.querySelector('dialog[open] .x')?.click(); focusItem(i.id); } }, i.title),
        h('span', { class: 'muted' }, ` — ${projectName(i.projectId)} · ${blockDef(W, i.block)?.label || i.block}${st ? ' · ' + st.label : ''}${i.due ? ' · → ' + frDate(i.due) : ''}`));
    })) : h('p', { class: 'muted' }, 'Aucun élément.'),
  });
}

export async function personDialog(person, { kind, name: initialName = '' } = {}) {
  const isNew = !person;
  const p = person ? { ...person } : { name: initialName, kind: kind || 'external', contributorId: '', email: '', org: '' };
  const admin = canAdmin();
  const name = h('input', { class: 'field', required: true, value: p.name });
  const kindSel = select([{ value: 'member', label: 'Membre de l’annuaire' }, { value: 'external', label: 'Acteur externe' }], p.kind, { disabled: !admin });
  const cOpts = S.model.contributors.filter(c => !c.deleted).map(c => ({ value: c.id, label: `${c.avatar?.kind === 'emoji' ? c.avatar.value + ' ' : ''}${c.initials || '?'}${fullName(c) ? ' · ' + fullName(c) : ''}` }));
  if (p.contributorId && !cOpts.some(o => o.value.toLowerCase() === p.contributorId.toLowerCase())) cOpts.push({ value: p.contributorId, label: 'Lien existant (contributeur introuvable)' });
  const login = select([{ value: '', label: '— Non lié —' }, ...cOpts], p.contributorId || '');
  const email = h('input', { class: 'field', type: 'email', value: p.email || '' });
  const teams = h('input', { class: 'field', type: 'email', value: p.teams || '', placeholder: 'si différent du courriel' });
  const org = h('input', { class: 'field', value: p.org || '' });
  // initiales, avatar et couleur (par défaut : flèche vers la droite et une couleur encore inutilisée)
  const ini = h('input', { class: 'field initials-input', maxlength: 3, value: p.initials || suggestInitials(p.name || ''), autocomplete: 'off', autocapitalize: 'characters' });
  let iniTouched = !!p.initials;
  ini.addEventListener('input', () => { iniTouched = true; ini.value = ini.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); prev(); });
  name.addEventListener('input', () => { if (!iniTouched) ini.value = suggestInitials(name.value); prev(); });
  const avp = avatarPicker(p.avatar === undefined ? DEFAULT_PERSON_AVATAR : p.avatar, () => prev());
  const colp = colorPicker(p.color || (isNew ? unusedColor() : ''), () => prev());
  const preview = h('div', { class: 'profile-preview' });
  const prev = () => preview.replaceChildren(paint(h('span', { class: 'ini big' }, avatarEl(avp.get(), 'big'), h('b', {}, ini.value || '··')), colp.get()),
    h('span', { class: 'muted' }, name.value || 'Nouvel acteur'));
  prev();
  return dialog({
    title: isNew ? 'Nouvel acteur' : 'Modifier l’acteur', zone: Z.dlPerson, wide: true,
    body: [preview, h('div', { class: 'row2' }, field('Nom', name), field('Initiales (2 ou 3 lettres)', ini)),
      field('Statut', kindSel, admin ? null : 'Seul un administrateur peut créer ou promouvoir un membre.'),
      h('div', { class: 'row2' }, field('Contributeur lié', login, 'Associe cette fiche à un contributeur (initiales) : sert au filtre « Mes éléments ».'), field('Organisation', org)),
      h('div', { class: 'row2' }, field('Courriel', email), field('Teams', teams, 'Par défaut, le courriel.')),
      field('Couleur', colp.el), field('Avatar', avp.el)],
    actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      const data = { name: name.value.trim(), kind: admin ? kindSel.value : (isNew ? 'external' : p.kind), contributorId: login.value, email: email.value.trim(), org: org.value.trim(),
        teams: teams.value.trim(), initials: ini.value, avatar: avp.get(), color: colp.get() };
      if (!data.name) throw new Error('Le nom est obligatoire');
      if (data.initials && !INITIALS_RE.test(data.initials)) throw new Error('Initiales : 2 ou 3 lettres');
      if (data.email && !EMAIL_RE.test(data.email)) throw new Error('Courriel invalide');
      if (isNew) return createPerson(data);
      await savePerson({ ...p, ...data }, 'modification');
      return true;
    },
  });
}

export const DEFAULT_PERSON_AVATAR = { kind: 'emoji', value: '➡️' };

/** Couleur standard pas encore utilisée par un contributeur ou un acteur (sinon une teinte aléatoire). */
export function unusedColor() {
  const used = new Set([...S.model.contributors, ...S.model.people].map(x => (x.color || '').toLowerCase()).filter(Boolean));
  used.add('#2f6db3'); // bleu des pastilles sans couleur : déjà « présent » à l'écran
  const free = COLOR_PALETTE.find(c => !used.has(c.toLowerCase()));
  if (free) return free;
  for (let k = 0; k < 50; k++) {
    const hue = Math.floor(Math.random() * 360), l = 0.42, s = 0.6;
    const f = n => { const kk = (n + hue / 30) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(kk - 3, 9 - kk, 1)))).toString(16).padStart(2, '0'); };
    const c = `#${f(0)}${f(8)}${f(4)}`;
    if (!used.has(c)) return c;
  }
  return '#607d8b';
}

/** Sélecteur d'avatar (catalogue + photo). */
export function avatarPicker(initial, onChange = () => {}) {
  let avatar = initial || null, group = 0;
  const tabs = h('div', { class: 'av-tabs', role: 'tablist' }), grid = h('div', { class: 'av-grid' });
  const draw = () => {
    tabs.replaceChildren(...AVATAR_GROUPS.map((g, i) => h('button', { type: 'button', class: 'av-tab' + (i === group ? ' on' : ''), onclick: () => { group = i; draw(); } }, g.label)),
      h('button', { type: 'button', class: 'av-tab' + (group === -1 ? ' on' : ''), onclick: () => { group = -1; draw(); } }, '📷 Photo'));
    if (group === -1) {
      const file = h('input', { type: 'file', accept: 'image/*', class: 'field' });
      file.addEventListener('change', async () => { try { avatar = { kind: 'photo', value: await photoToAvatar(file.files[0]) }; onChange(avatar); } catch (e) { toast(e.message, 'err'); } });
      grid.replaceChildren(h('div', { class: 'av-photo' }, file));
      return;
    }
    grid.replaceChildren(...['➡️', ...AVATAR_GROUPS[group].items].filter((e, i) => group === 0 || i > 0).map(e => h('button', {
      type: 'button', class: 'av-pick' + (avatar?.kind === 'emoji' && avatar.value === e ? ' on' : ''), 'aria-label': `Avatar ${e}`,
      onclick: () => { avatar = { kind: 'emoji', value: e }; draw(); onChange(avatar); } }, e)));
  };
  draw();
  return { el: h('div', {}, tabs, grid, h('div', { class: 'controls left' }, btn('Sans avatar', () => { avatar = null; draw(); onChange(avatar); }, 'small ghost'))), get: () => avatar };
}

/** Sélecteur de couleur : palette standard + sélecteur natif à façon. */
export function colorPicker(initial, onChange = () => {}) {
  let color = initial || '';
  const native = h('input', { type: 'color', class: 'color-native', value: isColor(color) ? color : '#2f6db3', 'aria-label': 'Couleur à façon' });
  const box = h('div', { class: 'swatches' });
  const draw = () => box.replaceChildren(
    ...COLOR_PALETTE.map(c => { const b = h('button', { type: 'button', class: 'swatch' + (c === color ? ' on' : ''), 'aria-label': `Couleur ${c}`, title: c, onclick: () => { color = c; native.value = c; draw(); onChange(color); } }); b.style.setProperty('--sw', c); return b; }),
    h('label', { class: 'swatch custom' + (color && !COLOR_PALETTE.includes(color) ? ' on' : ''), title: 'Couleur à façon' }, native, '🎨'));
  native.addEventListener('input', () => { color = native.value; draw(); onChange(color); });
  draw();
  return { el: box, get: () => color };
}

// ---------- prise de contact : appui long sur une pastille ----------
/** Déclenche fn après un appui prolongé (souris ou doigt) ; le clic qui suit est alors ignoré. */
export function onLongPress(el, fn, ms = 550) {
  let t = null, fired = false, x0 = 0, y0 = 0;
  const cancel = () => { clearTimeout(t); t = null; };
  el.addEventListener('pointerdown', e => { fired = false; x0 = e.clientX; y0 = e.clientY; cancel(); t = setTimeout(() => { fired = true; fn(e); }, ms); });
  el.addEventListener('pointermove', e => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) cancel(); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, cancel);
  el.addEventListener('contextmenu', e => { if (fired || t) e.preventDefault(); });
  el.addEventListener('click', e => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
  return el;
}

/** Petit menu flottant « Courriel / Teams » à côté de la pastille. */
export function contactMenu(anchor, who, ctx) {
  document.querySelectorAll('.cmenu').forEach(m => m.remove());
  const upn = who?.teams || who?.email;
  const r = anchor.getBoundingClientRect();
  const menu = h('div', { class: 'cmenu', role: 'menu' },
    h('div', { class: 'cmenu-title' }, `Contacter ${who?.label || ''}`.trim()),
    who?.email ? h('a', { class: 'cmenu-item', role: 'menuitem', href: mailtoLink(who.email, ctx) }, '✉ Courriel') : null,
    upn ? teamsAnchor(upn, ctx, '💬 Teams', 'cmenu-item', { role: 'menuitem' }) : null,
    !who?.email && !upn ? h('div', { class: 'cmenu-empty' }, 'Aucun courriel renseigné') : null);
  document.body.append(menu);
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 6, r.left))}px`;
  menu.style.top = `${r.bottom + mh + 8 > window.innerHeight ? Math.max(6, r.top - mh - 6) : r.bottom + 6}px`;
  const close = e => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', close, true); } };
  setTimeout(() => document.addEventListener('pointerdown', close, true), 0);
  menu.addEventListener('click', () => setTimeout(() => menu.remove(), 50));
}

/** Pastille d'un acteur de l'annuaire (responsable) : clic = fiche annuaire, appui long = courriel / Teams. */
export function personBadge(personId, context = null) {
  const p = S.model.people.find(x => x.id === personId);
  if (!p) return personId ? h('span', {}, personLabel(S.model, personId)) : null;
  const av = p.avatar === undefined ? DEFAULT_PERSON_AVATAR : p.avatar;
  const el = paint(h('button', { type: 'button', class: 'ini person' + (av ? ' has-av' : ''), title: `${p.name}${p.org ? ' · ' + p.org : ''} — appui long : contacter`,
    onclick: e => { e.stopPropagation(); personView(p, context); } }, avatarEl(av), h('b', {}, p.initials || suggestInitials(p.name))), p.color);
  return onLongPress(el, () => contactMenu(el, { email: p.email, teams: p.teams, label: p.name }, context || contactContext(null)));
}

/** Fiche annuaire en lecture : contact rattaché à l'élément d'origine. */
export async function personView(p, context = null) {
  const av = p.avatar === undefined ? DEFAULT_PERSON_AVATAR : p.avatar;
  const items = S.model.items.filter(i => !i.deleted && i.ownerId === p.id);
  const linked = p.contributorId ? contributor(S.model, p.contributorId) : null;
  const v = await dialog({
    title: p.name, zone: Z.dlPerson, wide: true, swipeClose: true, backdropClose: true,
    body: [
      h('div', { class: 'contrib-head' }, paint(h('span', { class: 'ini big' }, avatarEl(av, 'big'), h('b', {}, p.initials || suggestInitials(p.name))), p.color),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Statut'), h('dd', {}, p.kind === 'external' ? 'Acteur externe' : 'Membre de l’annuaire'),
          p.org ? [h('dt', {}, 'Organisation'), h('dd', {}, p.org)] : null,
          p.email ? [h('dt', {}, 'Courriel'), h('dd', {}, p.email)] : null,
          linked ? [h('dt', {}, 'Contributeur lié'), h('dd', {}, initialsBadge(linked.id, null, { context }))] : null,
          (() => {
            const acc = S.cfg?.provider === 'gitlab' ? personAccount(p) : null;
            if (!acc) return null;
            const dd = h('dd', {}, h('span', { class: 'muted' }, `@${acc.username || acc.id} …`));
            gitlabMembers().then(ms => {
              const m = ms?.find(x => String(x.id) === String(acc.id));
              dd.replaceChildren(...[`@${acc.username || acc.id} `, m ? h('span', { class: 'role-badge ' + (m.level >= 50 ? 'owner' : m.level >= 40 ? 'maint' : 'std') }, roleName(m.level))
                : h('span', { class: 'muted' }, ms ? '(non membre du projet)' : '(rôle non lisible)'),
                m && m.level >= 50 ? h('small', { class: 'muted' }, ' · administrateur d’office du programme') : null].filter(Boolean));
            });
            return [h('dt', {}, 'Compte GitLab'), dd];
          })(),
          h('dt', {}, 'Responsable de'), h('dd', {}, `${items.length} élément(s)`))),
      contactButtons({ email: p.email, teams: p.teams }, context),
      items.length ? [h('h4', {}, 'Éléments dont il/elle est responsable'), h('ul', { class: 'xlist' }, items.slice(0, 30).map(i => h('li', {},
        h('button', { class: 'jump', type: 'button', onclick: () => { document.querySelector('dialog[open] .x')?.click(); focusItem(i.id); } }, i.title),
        h('span', { class: 'muted' }, ` — ${projectName(i.projectId)}`))))] : null,
    ],
    actions: [{ label: 'Fermer', value: null }, ...(canEdit() && (canAdmin() || p.kind === 'external') ? [{ label: 'Modifier', value: 'edit', cls: 'primary' }] : [])],
  });
  if (v === 'edit') return personDialog(p);
  return v;
}

/** Aide risques : criticité et règles de traitement. */
export function riskHelpDialog(highlight = null) {
  const rows = ['low', 'medium', 'high', 'critical'].map(k => h('div', { class: 'rhelp-row lvl-' + k + (highlight === k ? ' on' : '') },
    h('b', {}, `${RISK_RULES[k].icon} ${RISK_RULES[k].label}`), h('span', {}, RISK_RULES[k].rule)));
  return dialog({
    title: 'Aide risques', zone: Z.dlRiskHelp, wide: true, swipeClose: true, backdropClose: true,
    body: [
      h('p', {}, h('b', {}, 'Criticité = Probabilité (occurrence) × Impact'), ', puis règles de traitement :'),
      h('div', { class: 'rhelp' }, rows),
      h('h4', {}, 'Échelle d’occurrence'),
      h('ul', { class: 'xlist' }, PROB_LEVELS.map(l => h('li', {}, l.label))),
      h('h4', {}, 'Seuils de criticité (score sur 16)'),
      h('p', { class: 'muted' }, 'Faible 1–2 · Moyen 3–5 · Élevé 6–11 · Critique 12–16'),
    ],
  });
}

export async function committeeDialog(c) {
  const isNew = !c;
  const title = h('input', { class: 'field', required: true, value: c?.title || '', placeholder: 'ex. Comité de pilotage' });
  const date = h('input', { class: 'field', type: 'date', required: true, value: c?.date || todayISO() });
  const notes = h('textarea', { class: 'field area', value: c?.notes || '', rows: 4 });
  return dialog({
    title: isNew ? 'Nouveau comité / instance' : 'Modifier le comité', zone: Z.dlCommittee,
    body: [h('div', { class: 'row2' }, field('Intitulé', title), field('Date', date)), field('Notes (ordre du jour, participants…)', notes, 'Markdown simple accepté.')],
    actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      if (!title.value.trim() || !date.value) throw new Error('Intitulé et date obligatoires');
      if (isNew) return createCommittee({ title: title.value.trim(), date: date.value, notes: notes.value });
      await saveCommittee({ ...c, title: title.value.trim(), date: date.value, notes: notes.value }, 'modification');
      return true;
    },
  });
}

export async function historyDialog(it) {
  const path = paths.item(it.projectId, it.id);
  const box = h('div', { class: 'history' }, h('div', { class: 'muted' }, 'Chargement de l’historique…'));
  const p = dialog({ title: `Historique · ${it.title}`, zone: Z.dlHistory, body: box, wide: true, swipeClose: true });
  try {
    const list = await S.backend.history(path);
    if (!list.length) box.replaceChildren(h('div', { class: 'muted' }, 'Aucun historique publié (élément pas encore synchronisé ?).'));
    else box.replaceChildren(h('ol', { class: 'hist' }, list.map(c => h('li', {},
      h('div', {}, h('b', {}, c.message.split('\n')[0])),
      h('div', { class: 'muted' }, `${frDateTime(c.date)} · ${(/^\[([A-Z]{2,3})\]/.exec(c.message) || [])[1] || '?'} · `, // initiales portées par le message (le compte du token peut être partagé)
        c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener' }, c.sha.slice(0, 7)) : c.sha.slice(0, 7),
        ' · ', h('a', { href: '#', onclick: async e => {
          e.preventDefault();
          const pre = e.target.closest('li').querySelector('pre') || e.target.closest('li').appendChild(h('pre', { class: 'json' }, '…'));
          try { pre.textContent = await S.backend.fileAt(path, c.sha) || '(fichier absent à ce commit)'; } catch (err) { pre.textContent = err.message; }
        } }, 'voir cette version'))))));
  } catch (e) { box.replaceChildren(h('div', { class: 'dlg-error' }, `Historique indisponible : ${e.message}`)); }
  return p;
}

/** Import du tableau de pilotage HTML existant (ou de son export JSON). */
export async function legacyImportDialog() {
  const input = h('input', { type: 'file', accept: '.html,.htm,.json,text/html,application/json', class: 'field' });
  const preview = h('div', { class: 'import-preview' });
  let plan = null;
  input.addEventListener('change', async () => {
    preview.replaceChildren();
    plan = null;
    const f = input.files[0];
    if (!f) return;
    try {
      const legacy = parseLegacy(await f.text());
      plan = planLegacyImport(legacy, ws(), { people: S.model.people, projects: S.model.projects });
      const themeInputs = plan.themes.map(t => {
        const inp = h('input', { class: 'field', value: t.label });
        inp.addEventListener('input', () => { t.label = inp.value.trim() || t.label; });
        return h('div', { class: 'row2' }, h('code', {}, t.key), inp);
      });
      preview.append(...[
        h('p', {}, `${plan.projects.length} projet(s) (${plan.projects.filter(p => p.isNew).length} nouveaux), ${plan.items.length} élément(s), ${plan.newPeople.length} acteur(s) externe(s) à créer.`),
        h('ul', {}, plan.projects.map(p => h('li', {}, `${p.name} — ${plan.items.filter(i => i.projectId === p.id).length} élément(s)${p.isNew ? '' : ' · projet existant, éléments ajoutés'}`))),
        plan.themes.length ? h('div', {}, h('h4', {}, 'Thèmes de regroupement proposés (issus des intitulés de risques)'),
          h('p', { class: 'hint' }, 'Les intitulés sont conservés tels quels ; chaque risque est rattaché au thème correspondant. Vous pouvez renommer les thèmes.'), themeInputs) : null,
      ].filter(Boolean));
    } catch (e) { preview.append(h('div', { class: 'dlg-error' }, `Lecture impossible : ${e.message}`)); }
  });
  return dialog({
    title: 'Importer un tableau de pilotage existant', zone: Z.dlImport,
    body: [h('p', {}, 'Sélectionnez le fichier HTML d’un tableau de pilotage autonome (ou son export JSON). Les données sont ajoutées au programme courant ; rien n’est supprimé.'), field('Fichier', input), preview],
    wide: true,
    actions: [{ label: 'Annuler', value: null }, { label: 'Importer', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      if (!plan) throw new Error('Choisissez d’abord un fichier valide');
      const writes = buildImportWrites(plan, ws(), { contributorId: myId() || '', initials: myInitials(), existingProjects: S.model.projects });
      await S.engine.writeMany(writes);
      toast(`${plan.items.length} élément(s) importé(s), synchronisation en cours…`, 'ok');
      return true;
    },
  });
}

// ---------- Profil (initiales + avatar) et contributeurs ----------

/** Rendu d'un avatar : photo, emoji, ou rien. */
export function avatarEl(avatar, cls = '') {
  if (avatar?.kind === 'photo' && isPhotoData(avatar.value)) return h('img', { class: 'av ' + cls, src: avatar.value, alt: '' });
  if (avatar?.kind === 'emoji' && avatar.value) return h('span', { class: 'av emo ' + cls, 'aria-hidden': 'true' }, avatar.value);
  return null;
}

/** Choix des initiales (par instance) et de l'avatar : emoji d'un catalogue varié ou photo. */
export async function profileDialog({ mandatory = false } = {}) {
  const me0 = contributor(S.model, myId());
  const acc = myAccount(), linkMode = accountLinkMode();
  const fromAcc = accountIdentity() || {};
  const id0 = myIdentity();
  // nouveau profil sur un programme GitLab : préremplissage depuis le compte connecté
  for (const k of ['firstName', 'lastName', 'email']) if (!id0[k] && fromAcc[k]) id0[k] = fromAcc[k];
  let avatar = myAvatar();
  const firstName = h('input', { class: 'field', value: id0.firstName || '', autocomplete: 'given-name', placeholder: 'Prénom' });
  const lastName = h('input', { class: 'field', value: id0.lastName || '', autocomplete: 'family-name', placeholder: 'Nom' });
  const email = h('input', { class: 'field', type: 'email', value: id0.email || '', autocomplete: 'email', placeholder: 'prenom.nom@exemple.fr' });
  const teams = h('input', { class: 'field', type: 'email', value: myTeams() || '', placeholder: 'si différent du courriel (adresse Teams / Microsoft 365)' });
  let color = myColor() || '';
  const native = h('input', { type: 'color', class: 'color-native', value: isColor(color) ? color : '#2f6db3', title: 'Couleur à façon', 'aria-label': 'Couleur à façon' });
  const swatches = h('div', { class: 'swatches' });
  const drawSwatches = () => swatches.replaceChildren(
    ...COLOR_PALETTE.map(c => { const b = h('button', { type: 'button', class: 'swatch' + (c === color ? ' on' : ''), 'aria-label': `Couleur ${c}`, title: c, onclick: () => { color = c; native.value = c; drawSwatches(); drawPreview(); } }); b.style.setProperty('--sw', c); return b; }),
    h('label', { class: 'swatch custom' + (color && !COLOR_PALETTE.includes(color) ? ' on' : ''), title: 'Couleur à façon' }, native, '🎨'),
    h('button', { type: 'button', class: 'btn small ghost', onclick: () => { color = ''; drawSwatches(); drawPreview(); } }, 'Par défaut'));
  native.addEventListener('input', () => { color = native.value; drawSwatches(); drawPreview(); });
  const input = h('input', { class: 'field initials-input', required: true, maxlength: 3, minlength: 2, value: myInitials() || me0?.initials || '', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  let initialsTouched = !!input.value;
  const warn = h('div', { class: 'dup-warn', hidden: true, role: 'alert' });
  const preview = h('div', { class: 'profile-preview' });
  let adopted = null; // profil existant repris (même personne, autre appareil)
  // liaison au compte GitLab : proposée (case cochée par défaut) ou imposée par le programme
  const accOwner = acc ? profileForAccount(acc) : null;
  const linkBox = acc && (!accOwner || accOwner.id === myId()) ? h('input', { type: 'checkbox', checked: true, disabled: linkMode === 'required' || sameAccount(me0?.account, acc) }) : null;
  const linkRow = linkBox ? h('label', { class: 'check' }, linkBox, ` Lier ce profil à mon compte GitLab ${accountLabel(acc)}`,
    h('small', { class: 'muted' }, linkMode === 'required' ? ' (exigé par ce programme)' : ' : repris automatiquement sur tout appareil où je me connecte avec ce compte')) : null;
  // un profil lié à un autre compte ne peut pas être repris
  const adoptable = c => !c.account || (acc && sameAccount(c.account, acc));
  const drawPreview = () => preview.replaceChildren(paint(h('span', { class: 'ini big' }, avatarEl(avatar, 'big'), h('b', {}, input.value || '··')), color),
    h('span', { class: 'muted' }, [`${firstName.value} ${lastName.value}`.trim(), avatar ? (avatar.kind === 'photo' ? 'photo' : 'avatar choisi') : 'sans avatar'].filter(Boolean).join(' · ')));
  const check = () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    const taken = INITIALS_RE.test(input.value) ? initialsTakenBy(input.value) : [];
    warn.hidden = !taken.length;
    if (taken.length) {
      warn.replaceChildren(
        h('b', {}, `⚠ Les initiales ${input.value} sont déjà utilisées.`),
        h('p', {}, 'Si c’est vous sur un autre appareil, reprenez votre profil. Sinon, choisissez d’autres initiales pour éviter toute confusion (vous pouvez tout de même continuer).'),
        h('div', { class: 'dup-list' }, taken.map(c => h('div', { class: 'dup-item' },
          h('span', { class: 'ini' + (c.avatar ? ' has-av' : '') }, avatarEl(c.avatar), h('b', {}, c.initials)),
          h('span', {}, fullName(c) || 'sans nom', c.email ? h('small', { class: 'muted' }, ` · ${c.email}`) : null),
          adoptable(c) ? btn('C’est mon profil (autre appareil)', () => { adopted = c; input.closest('form').requestSubmit(); }, 'small')
            : h('small', { class: 'muted' }, ` · lié au compte GitLab ${accountLabel(c.account)}`)))));
    }
    drawPreview();
  };
  input.addEventListener('input', () => { initialsTouched = true; check(); });
  const suggestFromName = () => {
    if (!initialsTouched) { const n = `${firstName.value} ${lastName.value}`.trim(); if (n) input.value = suggestInitials(n); }
    check();
  };
  firstName.addEventListener('input', suggestFromName); lastName.addEventListener('input', suggestFromName);
  // catalogue d'avatars
  let group = 0;
  const tabs = h('div', { class: 'av-tabs', role: 'tablist' });
  const grid = h('div', { class: 'av-grid' });
  const drawGrid = () => {
    tabs.replaceChildren(...AVATAR_GROUPS.map((g, i) => h('button', { type: 'button', class: 'av-tab' + (i === group ? ' on' : ''), onclick: () => { group = i; drawGrid(); } }, g.label)),
      h('button', { type: 'button', class: 'av-tab' + (group === -1 ? ' on' : ''), onclick: () => { group = -1; drawGrid(); } }, '📷 Photo'));
    if (group === -1) {
      const file = h('input', { type: 'file', accept: 'image/*', class: 'field' });
      file.addEventListener('change', async () => {
        try { avatar = { kind: 'photo', value: await photoToAvatar(file.files[0]) }; drawPreview(); }
        catch (e) { toast(e.message, 'err'); }
      });
      grid.replaceChildren(h('div', { class: 'av-photo' }, file, h('p', { class: 'hint' }, 'Recadrée en carré de 128 px et visible par les autres contributeurs du programme.')));
      return;
    }
    grid.replaceChildren(...AVATAR_GROUPS[group].items.map(e => h('button', {
      type: 'button', class: 'av-pick' + (avatar?.kind === 'emoji' && avatar.value === e ? ' on' : ''), 'aria-label': `Avatar ${e}`,
      onclick: () => { avatar = { kind: 'emoji', value: e }; drawGrid(); drawPreview(); },
    }, e)));
  };
  drawGrid(); drawSwatches(); suggestFromName();
  return dialog({
    title: mandatory ? 'Bienvenue sur cet appareil : votre profil de contributeur' : 'Votre profil de contributeur', zone: Z.dlProfile, wide: true,
    body: [
      h('p', {}, mandatory
        ? (linkBox ? 'Ce profil accompagne chacune de vos contributions et permet aux autres de vous retrouver d’un clic. Lié à votre compte GitLab, il vous suit sur tous vos appareils.'
          : 'Ce profil est propre à cet appareil (et indépendant du compte du dépôt, qui peut être partagé). Il accompagne chacune de vos contributions et permet aux autres de vous retrouver d’un clic.')
        : 'Votre profil accompagne chacune de vos contributions et permet aux autres de vous retrouver d’un clic.'),
      preview,
      h('div', { class: 'row2' }, field('Prénom', firstName), field('Nom', lastName)),
      h('div', { class: 'row2' }, field('Courriel', email, 'Visibles par les autres contributeurs du programme.'), field('Teams', teams, 'Pour le bouton « Discuter sur Teams » ; par défaut, le courriel.')),
      field('Initiales (2 ou 3 lettres)', input),
      warn,
      linkRow,
      field('Couleur', swatches, 'Couleur de vos pastilles : une des couleurs standard ou une couleur à façon (🎨).'),
      field('Avatar', h('div', {}, tabs, grid, h('div', { class: 'controls left' }, btn('Sans avatar', () => { avatar = null; drawGrid(); drawPreview(); }, 'small ghost')))),
    ],
    actions: mandatory ? [{ label: 'Valider', submit: true, cls: 'primary' }] : [{ label: 'Annuler', value: null }, { label: 'Valider', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      if (adopted) {
        const v = await adoptProfile(adopted);
        if (linkBox?.checked && !adopted.account) await linkMyAccount();
        S.render(); toast(`Profil ${v} repris sur cet appareil`, 'ok');
        return v;
      }
      check();
      if (!INITIALS_RE.test(input.value)) throw new Error('Saisissez 2 ou 3 lettres');
      if (email.value.trim() && !EMAIL_RE.test(email.value.trim())) throw new Error('Adresse de courriel invalide');
      if (teams.value.trim() && !EMAIL_RE.test(teams.value.trim())) throw new Error('Adresse Teams invalide (format courriel attendu)');
      const v = await setMyProfile({ initials: input.value, avatar, firstName: firstName.value, lastName: lastName.value, email: email.value, color, teams: teams.value,
        ...(linkBox && (linkBox.checked || linkMode === 'required') ? { account: acc } : {}) });
      if (linkBox && !linkBox.checked && linkMode !== 'required') dismissLinkProposal(acc, myId());
      S.render();
      toast(`Profil enregistré : ${v}${initialsTakenBy(v).length ? ' (initiales partagées avec un autre contributeur)' : ''}`, 'ok');
      return v;
    },
  });
}
export const initialsDialog = profileDialog;

/** Pastille cliquable : avatar + initiales ; l'infobulle donne aussi le nom. */
/** Applique la couleur du contributeur (CSSOM : compatible avec la politique de sécurité sans style en ligne). */
export function paint(el, color) {
  if (isColor(color)) { el.style.setProperty('--c', color); el.classList.add('colored'); if (needsDarkText(color)) el.classList.add('dark-text'); }
  return el;
}

export function initialsBadge(cid, stamped, { title, kind = '', context = null } = {}) {
  if (!cid && !stamped) return null;
  const ini = initialsFor(S.model, cid, stamped);
  const c = contributor(S.model, cid);
  const av = c?.avatar || (cid && cid === myId() ? myAvatar() : null);
  const name = fullName(c);
  const el = paint(h('button', {
    type: 'button', class: 'ini ' + kind + (av ? ' has-av' : ''), title: (title || (name ? `${ini} · ${name}` : ini)) + (c?.email ? ' — appui long : contacter' : ''),
    onclick: e => { e.stopPropagation(); if (cid) contributorDialog(cid, context); },
  }, avatarEl(av), h('b', {}, ini)), c?.color || (cid && cid === myId() ? myColor() : ''));
  return c ? onLongPress(el, () => contactMenu(el, { email: c.email, teams: c.teams, label: ini }, context || contactContext(null))) : el;
}

/** Fiche d'un contributeur : initiales, avatar, nom, courriel, contributions récentes. */
export async function contributorDialog(cid, context = null) {
  if (!cid) return null;
  const c = contributor(S.model, cid);
  const l = cid.toLowerCase();
  const isMe = l === myId()?.toLowerCase();
  const by = v => String(v || '').toLowerCase() === l;
  const items = S.model.items.filter(i => !i.deleted && (by(i.updatedBy) || by(i.createdBy)));
  const created = items.filter(i => by(i.createdBy)).length;
  const modified = items.filter(i => by(i.updatedBy)).length;
  const recent = [...items].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 20);
  const member = S.model.people.find(p => !p.deleted && String(p.contributorId || '').toLowerCase() === l);
  const ini = c?.initials || initialsFor(S.model, cid);
  const av = c?.avatar || (isMe ? myAvatar() : null);
  return dialog({
    title: `Contributeur ${ini}${isMe ? ' (vous)' : ''}`, zone: Z.dlContributor, swipeClose: true,
    wide: true,
    body: [
      h('div', { class: 'contrib-head' }, paint(h('span', { class: 'ini big' }, avatarEl(av, 'big'), h('b', {}, ini)), c?.color),
        h('dl', { class: 'kv' },
          fullName(c) ? [h('dt', {}, 'Nom'), h('dd', {}, fullName(c))] : null,
          c?.email ? [h('dt', {}, 'Courriel'), h('dd', {}, h('a', { href: `mailto:${c.email}` }, c.email))] : null,
          h('dt', {}, 'Annuaire'), h('dd', {}, member ? `${member.name}${member.org ? ' · ' + member.org : ''}` : 'non rattaché'),
          h('dt', {}, 'Contributions'), h('dd', {}, `${created} créé(s), ${modified} dernière(s) modification(s)`),
          c?.firstSeen ? [h('dt', {}, 'Contributeur depuis'), h('dd', {}, frDateTime(c.firstSeen))] : null)),
      contactButtons(c, context),
      isMe ? h('div', { class: 'controls left' }, btn('Modifier mon profil', () => { document.querySelector('dialog[open] .x')?.click(); profileDialog(); }, 'small')) : null,
      h('h4', {}, 'Contributions récentes'),
      recent.length ? h('ul', { class: 'xlist' }, recent.map(i => h('li', {},
        h('button', { class: 'jump', type: 'button', onclick: () => { document.querySelector('dialog[open] .x')?.click(); focusItem(i.id); } }, i.title),
        h('span', { class: 'muted' }, ` — ${projectName(i.projectId)} · ${blockDef(ws(), i.block)?.label || i.block} · ${by(i.updatedBy) ? 'modifié' : 'créé'} le ${frDateTime(by(i.updatedBy) ? i.updatedAt : i.createdAt)}`)))) : h('p', { class: 'muted' }, 'Aucun élément actif.'),
    ],
    actions: [
      { label: 'Fermer', value: null },
      { label: 'Filtrer ses contributions', value: 'filter', cls: 'primary' },
    ],
  }).then(v => {
    if (v === 'filter') {
      S.filters.contributor = cid;
      const first = recent[0];
      if (first) go('project', first.projectId); else S.render();
    }
    return v;
  });
}

/**
 * Ouvre Teams après avoir copié le message enrichi (lien cliquable au format Teams, italiques) : le paramètre
 * « message » du lien Teams n'est pas toujours repris par le nouveau Teams, et il est en texte brut.
 */
export function teamsAnchor(upn, ctx, content = '💬 Teams', cls = 'btn small primary', extra = {}) {
  return h('a', { class: cls, href: teamsLink(upn, ctx), target: '_blank', rel: 'noopener', ...extra,
    onclick: () => {
      const html = contactHtml(ctx), text = `${contactSubject(ctx)}\n${contactBody(ctx)}`;
      const done = () => toast('Message copié avec le lien : collez-le dans la conversation Teams (Ctrl+V, ou appui long › Coller)', 'ok');
      try {
        if (window.ClipboardItem && navigator.clipboard?.write) {
          navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]).then(done, () => navigator.clipboard.writeText(text).then(done, () => {}));
        } else navigator.clipboard?.writeText(text).then(done, () => {});
      } catch { /* presse-papiers indisponible : le lien Teams suffit */ }
    } }, content);
}

/** Boutons de contact : objet = élément d'origine (ou programme), lien vers l'application dans le corps. */
export function contactButtons(c, context) {
  const upn = c?.teams || c?.email;
  if (!c?.email && !upn) return null;
  const ctx = context || contactContext(null);
  return h('div', { class: 'contact' },
    h('span', { class: 'muted' }, `Contacter à propos de : ${ctx.label}`),
    h('div', { class: 'controls left' },
      c.email ? h('a', { class: 'btn small', href: mailtoLink(c.email, ctx) }, '✉ Courriel') : null,
      upn ? teamsAnchor(upn, ctx, '💬 Discuter sur Teams') : null),
    upn ? h('div', { class: 'hint' }, 'Teams : le message (titre, libellé et lien cliquable) est copié ; collez-le dans la conversation.') : null);
}

export function riskBadge(it) {
  const s = riskScore(it);
  if (!s) return null;
  return h('span', { class: 'score lvl-' + riskLevel(s), title: `Impact ${it.impact} × probabilité ${it.probability}` }, `Score ${s}`);
}

export { personLabel, escapeHtml, itemLabel };
