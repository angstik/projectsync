// Vues principales.
import { h, btn, field, select, dialog, confirmDialog, toast } from './dom.js';
import {
  S, ws, go, focusItem, canEdit, canAdmin, adminEligible, createPerson, me, project, projectName, setStatus, moveItem, softDelete, saveItem,
  saveWorkspace, saveProject, createProject, moveProject, savePerson, saveCommittee, initWorkspace,
  connect, probe, makeBackend, saveConfig, loadConfig, disconnect, clone, myInitials, myAvatar, myIdentity, myId, myColor, fullName, providerLabel, contactContext, mailtoLink, teamsLink,
  planMerge, mergeContributors, orphanSignatures, hostOf, gitlabMembers, roleName, personAccount, GL_ROLES,
  myAccount, myProfileLinked, accountLabel, linkMyAccount, profileForAccount,
} from './state.js';
import { itemDialog, personDialog, committeeDialog, historyDialog, legacyImportDialog, riskBadge, initialsBadge, profileDialog, contributorDialog, avatarEl, itemView, itemsListDialog, paint, personBadge, personView, contactButtons, riskHelpDialog, teamsAnchor, ownerPicker } from './dialogs.js';
import { Z, zone, blockZone, releveZone } from './zones.js';
import { startShow } from './show.js';
import { riskMatrix, sortRisks, openRisks, makeRiskDraggable } from './riskmatrix.js';
import {
  blockDef, statusDef, statusCategory, themeLabel, isOverdue, riskScore, riskLevel, personLabel, CATEGORIES, FIELD_LABELS, validateWorkspace, contributor, initialsFor, projectCodes, themeCode,
  suggestInitials,
} from './model.js';
import { renderMarkdown } from './markdown.js';
import { frDate, frDateTime, todayISO, slugify, compareRank } from './util.js';
import { exportJson, exportCsv, exportHtmlSnapshot, download } from './export.js';
import { APP_VERSION } from './version.js';
import { startGitLabLogin, redirectUri } from './oauth.js';
import { normDir, DIR_RE, BRANCH_RE } from './backends/prefix.js';
import { listPrograms, currentKey, setCurrent, getProgram, programConfig, saveProgram, forgetProgram, purgeProgramData, programLabel, CACHE_LIMITS_MB, cacheLimitMB, setCacheLimitMB, enforceCacheLimit } from './programs.js';

const today = () => todayISO();
const CONFLICT_LABELS = {
  title: 'Intitulé', detail: 'Description', status: 'Statut', theme: 'Thème', ownerId: 'Responsable', due: 'Échéance',
  decisionDate: 'Date de décision', impact: 'Impact', probability: 'Probabilité', block: 'Type', rank: 'Ordre', name: 'Nom',
  notes: 'Notes', date: 'Date', kind: 'Statut annuaire', contributorId: 'Contributeur lié', email: 'Courriel', org: 'Organisation', initials: 'Initiales', avatar: 'Avatar', firstName: 'Prénom', lastName: 'Nom',
  archived: 'Archivage', subtitle: 'Sous-titre', footer: 'Pied de page', blocks: 'Blocs', themes: 'Thèmes', admins: 'Administrateurs',
};
const visibleItems = pid => S.model.items.filter(i => i.projectId === pid);

// ===================== Connexion =====================
export function viewSetup() {
  const prev = loadConfig();
  const fromHash = parseInvite() || S.setupPrefill || (prev?.provider === 'github' || prev?.provider === 'gitlab' ? prev : null);
  const provider = select([
    { value: 'github', label: 'GitHub' },
    { value: 'gitlab', label: 'GitLab (gitlab.com ou auto-hébergé)' },
  ], fromHash?.provider || 'github');
  const isGl = fromHash?.provider === 'gitlab';
  // --- GitHub
  const repo = h('input', { class: 'field', placeholder: 'propriétaire/dépôt (ex. mon-organisation/programme-data)', value: fromHash && !isGl ? `${fromHash.owner}/${fromHash.repo}` : '' });
  const token = h('input', { class: 'field', type: 'password', autocomplete: 'off', placeholder: 'github_pat_…' });
  // --- GitLab
  const glHost = h('input', { class: 'field', type: 'url', inputmode: 'url', placeholder: 'https://gitlab.com', value: isGl ? (fromHash.host || 'https://gitlab.com') : 'https://gitlab.com' });
  const glProject = h('input', { class: 'field', placeholder: 'groupe/sous-groupe/projet ou adresse complète du projet', value: isGl ? `${fromHash.owner}/${fromHash.repo}` : '' });
  const glToken = h('input', { class: 'field', type: 'password', autocomplete: 'off', placeholder: 'glpat-…' });
  const glMode = select([
    { value: 'oauth', label: 'Compte GitLab (recommandé)' },
    { value: 'token', label: 'Jeton d’accès' },
  ], isGl && fromHash.auth === 'token' ? 'token' : (isGl && !fromHash.clientId && fromHash.auth !== 'oauth' && prev?.provider === 'gitlab' && prev?.auth !== 'oauth' ? 'token' : 'oauth'));
  const glClient = h('input', { class: 'field', autocomplete: 'off', spellcheck: 'false', placeholder: 'ID de l’application ProjectSync déclarée dans GitLab', value: isGl ? (fromHash.clientId || '') : '' });
  const glLink = h('a', { target: '_blank', rel: 'noopener' });
  const glHostShown = h('span', {});
  const refreshGl = () => {
    // adresse complète collée dans le champ projet : l'instance en est déduite
    const m = /^\s*(https?:\/\/[^/\s]+)\/(.+?)(?:\.git)?\/?\s*$/.exec(glProject.value);
    if (m && !/\/-\//.test(m[2])) { glHost.value = m[1]; glProject.value = m[2]; if (S.setupDraft) Object.assign(S.setupDraft, { glHost: m[1], glProject: m[2] }); }
    const base = (glHost.value.trim() || 'https://gitlab.com').replace(/\/+$/, '');
    glLink.href = `${base}/${glProject.value.trim() ? glProject.value.trim() + '/-/settings/access_tokens' : '-/user_settings/personal_access_tokens'}`;
    glLink.textContent = glProject.value.trim() ? 'Paramètres du projet › Jetons d’accès' : 'Préférences › Jetons d’accès personnels';
    glHostShown.textContent = (() => { try { return new URL(base).host; } catch { return base; } })();
  };
  glProject.addEventListener('change', refreshGl); glProject.addEventListener('input', refreshGl); glHost.addEventListener('input', refreshGl); refreshGl();
  const branchIn = h('input', { class: 'field', autocomplete: 'off', spellcheck: 'false', placeholder: 'main', value: fromHash?.branch && fromHash.branch !== 'main' ? fromHash.branch : '' });
  const dirIn = h('input', { class: 'field', autocomplete: 'off', spellcheck: 'false', placeholder: 'ex. programmes/transfo', value: fromHash?.dir || '' });
  const remember = h('input', { type: 'checkbox', checked: true });
  const keepData = h('input', { type: 'checkbox', checked: true });
  const adding = !!S.addingProgram || (!!S.engine && !!currentKey());
  const err = h('div', { class: 'dlg-error', hidden: true });
  // saisie conservée si l'écran est redessiné (fenêtre ouverte puis fermée, mise à jour…) ; jamais les jetons
  const draft = S.setupDraft || (S.setupDraft = {});
  const kept = { provider, repo, glHost, glProject, glMode, glClient, dirIn, branchIn };
  for (const [k, el] of Object.entries(kept)) {
    if (draft[k] !== undefined) el.value = draft[k];
    el.addEventListener('input', () => { draft[k] = el.value; }); el.addEventListener('change', () => { draft[k] = el.value; });
  }
  if (draft.remember !== undefined) remember.checked = draft.remember;
  remember.addEventListener('change', () => { draft.remember = remember.checked; });
  if (draft.keepData !== undefined) keepData.checked = draft.keepData;
  keepData.addEventListener('change', () => { draft.keepData = keepData.checked; });
  const ghFields = h('div', {},
    field('Dépôt de données du programme', repo, 'Dépôt privé (un ou plusieurs programmes, voir branche et répertoire ci-dessous).'),
    field('Jeton d’accès personnel (fine-grained)', token,
      h('span', {}, 'Créez-le sur ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'github.com › Settings › Personal access tokens'),
        ' : accès limité au seul dépôt de données, permission « Contents : Read and write ». Le jeton reste dans ce navigateur et n’est envoyé qu’à api.github.com.')));
  const glOauthFields = h('div', {},
    field('ID de l’application', glClient, h('span', {}, 'Fourni par le gestionnaire GitLab (application « ProjectSync », adresse de retour ', h('code', {}, redirectUri()), ', portée « api »). Prérempli par le lien d’invitation.')));
  const glTokenFields = h('div', {},
    field('Jeton d’accès', glToken,
      h('span', {}, 'Créez de préférence un jeton de projet : ', glLink,
        ', rôle « Developer » (« Maintainer » pour administrer), portée « api ». Un jeton personnel de portée « api » convient aussi et identifie la personne. Le jeton reste dans ce navigateur et n’est envoyé qu’à ', glHostShown, '.')));
  const glFields = h('div', {},
    field('Instance GitLab', glHost, 'gitlab.com ou l’adresse de votre instance auto-hébergée.'),
    field('Projet de données du programme', glProject, 'Projet privé (un ou plusieurs programmes, voir branche et répertoire ci-dessous).'),
    field('Connexion', glMode, 'Compte GitLab : chacun se connecte avec son propre compte, sans jeton à créer ; le profil de contributeur peut y être lié.'),
    glOauthFields, glTokenFields);
  const go_ = h('button', { class: 'btn primary', type: 'submit' }, 'Se connecter');
  const readBranch = () => {
    const b = branchIn.value.trim();
    if (b && !BRANCH_RE.test(b)) throw new Error('Branche : nom invalide (lettres, chiffres, « - », « _ », « . », « / » ; pas de « .. »)');
    return b && b !== 'main' ? b : undefined;
  };
  const readDir = () => {
    const d = normDir(dirIn.value);
    if (d && !DIR_RE.test(d)) throw new Error('Répertoire : lettres, chiffres, « . », « - », « _ » et « / » entre les niveaux');
    return d || undefined;
  };
  const oauthMode = () => provider.value === 'gitlab' && glMode.value === 'oauth';
  const goLabel = () => (oauthMode() ? 'Se connecter avec GitLab' : 'Se connecter');
  const sync = () => {
    ghFields.hidden = provider.value !== 'github'; glFields.hidden = provider.value !== 'gitlab';
    glOauthFields.hidden = glMode.value !== 'oauth'; glTokenFields.hidden = glMode.value !== 'token';
    go_.textContent = goLabel();
  };
  provider.addEventListener('change', sync); glMode.addEventListener('change', sync); sync();
  const form = h('form', { class: 'card setup zoned', onsubmit: async e => {
    e.preventDefault();
    err.hidden = true; go_.disabled = true; go_.textContent = 'Vérification…';
    try {
      let cfg;
      if (provider.value === 'gitlab') {
        refreshGl();
        let host;
        try { const u = new URL(glHost.value.trim() || 'https://gitlab.com'); if (u.protocol !== 'https:') throw new Error(); host = u.origin; }
        catch { throw new Error('Instance : adresse https attendue (ex. https://gitlab.exemple.fr)'); }
        const m = /^\s*\/?((?:[\w.-]+\/)+)([\w.-]+?)(?:\.git)?\/?\s*$/.exec(glProject.value);
        if (!m) throw new Error('Format attendu : groupe/projet (sous-groupes acceptés)');
        const base = { provider: 'gitlab', host, owner: m[1].replace(/\/$/, ''), repo: m[2], branch: readBranch(), dir: readDir(), remember: remember.checked, cache: keepData.checked };
        if (glMode.value === 'oauth') {
          if (!/^[\w-]{8,}$/.test(glClient.value.trim())) throw new Error('ID de l’application obligatoire (fourni par le gestionnaire GitLab)');
          go_.textContent = 'Redirection vers GitLab…';
          await startGitLabLogin({ ...base, auth: 'oauth', clientId: glClient.value.trim() });
          return; // la page part vers GitLab
        }
        if (!glToken.value.trim()) throw new Error('Jeton obligatoire');
        cfg = { ...base, auth: 'token', token: glToken.value.trim(), clientId: glClient.value.trim() || undefined };
      } else {
        const m = /^\s*(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?\s*$/.exec(repo.value);
        if (!m) throw new Error('Format attendu : propriétaire/dépôt');
        if (!token.value.trim()) throw new Error('Jeton obligatoire');
        cfg = { provider: 'github', owner: m[1], repo: m[2], branch: readBranch(), dir: readDir(), token: token.value.trim(), remember: remember.checked, cache: keepData.checked };
      }
      let probed;
      try { probed = await probe(makeBackend(cfg)); }
      catch (ex) {
        if (cfg.provider === 'gitlab' && ex.name === 'NetworkError') throw new Error(`Instance injoignable depuis le navigateur (${cfg.host}) : vérifiez l’adresse, le réseau ou le VPN, et que l’API autorise les appels d’autres origines (CORS).`);
        throw ex;
      }
      if (!probed.perms.pull) throw new Error('Ce jeton ne donne pas accès en lecture au dépôt');
      saveConfig(cfg);
      S.setupDraft = null;
      history.replaceState(null, '', location.pathname);
      // un autre programme était ouvert : rechargement complet, rien ne reste en mémoire de l'un à l'autre
      if (adding) { location.replace(location.pathname); return; }
      await connect(cfg, { probed });
      go('overview');
    } catch (ex) {
      err.hidden = false; err.textContent = ex.message || String(ex);
    } finally { if (!go_.textContent.startsWith('Redirection')) { go_.disabled = false; go_.textContent = goLabel(); } }
  } },
  zone(Z.setup), S.setupError ? (() => { err.hidden = false; err.textContent = S.setupError; S.setupError = null; return null; })() : null, h('img', { class: 'hero-logo', src: './icons/icon-512.png', alt: '', width: 120, height: 120 }),
  h('h2', {}, adding ? 'Ajouter un programme' : 'Connexion au programme'),
  adding ? h('p', { class: 'hint' }, 'Chaque programme reste complètement séparé des autres sur cet appareil : données, profil de contributeur et accès. Vous passerez de l’un à l’autre avec l’onglet « Programmes ».') : null,
  h('p', {}, 'ProjectSync synchronise le pilotage d’un programme (ses projets, décisions, actions, risques…) entre plusieurs personnes, via un dépôt Git (GitHub ou GitLab) servant de base de données. Fonctionne hors ligne ; les modifications partent dès que le réseau revient.'),
  field('Fournisseur', provider), ghFields, glFields,
  h('div', { class: 'row2' },
    field('Branche (facultatif)', branchIn, 'main par défaut. Une branche dédiée permet de réserver l’écriture à certaines personnes (branche protégée) ; elle doit exister.'),
    field('Répertoire dans le dépôt (facultatif)', dirIn, 'Vide : racine. Plusieurs programmes peuvent partager un dépôt ou une branche, chacun dans son répertoire.')),
  h('label', { class: 'check' }, remember, ' Rester connecté sur cet appareil (sinon : jusqu’à la fermeture de l’onglet)'),
  h('label', { class: 'check' }, keepData, ' Garder les données de ce programme sur cet appareil'),
  h('p', { class: 'hint check-hint' }, 'Ouverture immédiate et consultation hors ligne. Sinon, elles sont effacées quand vous passez à un autre programme (vos modifications non envoyées sont toujours conservées).'),
  err, h('div', { class: 'controls' }, adding ? btn('Annuler', () => { S.addingProgram = false; S.setupDraft = null; history.replaceState(null, '', location.pathname); location.replace(location.pathname); }) : null, go_),
  h('p', { class: 'muted small center' }, h('a', { href: '#', onclick: e => { e.preventDefault(); dialog({ title: 'Licences', wide: true, body: [licensesPanel()], actions: [{ label: 'Fermer', value: true, cls: 'primary' }] }); } }, '⚖ Licences des composants utilisés')));
  return h('div', { class: 'shell narrow' }, form);
}

const inviteBranch = () => { const b = decodeURIComponent(/[#&]branch=([^&\s]+)/.exec(location.hash)?.[1] || ''); return b && BRANCH_RE.test(b) ? b : ''; };
const inviteDir = () => { const d = normDir(decodeURIComponent(/[#&]dir=([^&\s]+)/.exec(location.hash)?.[1] || '')); return d && DIR_RE.test(d) ? d : ''; };

/** Programme désigné par un lien d'invitation présent dans l'adresse (ou null). */
export const inviteTarget = () => parseInvite();

/** Lien d'invitation : #ws=github:propriétaire/dépôt ou #ws=gitlab:hôte/groupe[/sous-groupe]/projet[&app=ID] */
function parseInvite() {
  const m = /[#&]ws=(github|gitlab):([^&\s]+)/.exec(location.hash);
  if (!m) return null;
  const parts = decodeURIComponent(m[2]).split('/').filter(Boolean);
  if (m[1] === 'github') return parts.length === 2 ? { provider: 'github', owner: parts[0], repo: parts[1], ...(inviteDir() ? { dir: inviteDir() } : {}), ...(inviteBranch() ? { branch: inviteBranch() } : {}) } : null;
  if (parts.length < 3) return null;
  const app = /[#&]app=([\w-]+)/.exec(location.hash)?.[1];
  const dir = inviteDir(), branch = inviteBranch();
  return { ...(dir ? { dir } : {}), ...(branch ? { branch } : {}), provider: 'gitlab', host: `https://${parts[0]}`, owner: parts.slice(1, -1).join('/'), repo: parts[parts.length - 1], ...(app ? { clientId: app, auth: 'oauth' } : {}) };
}

export function inviteLink() {
  if (!S.cfg) return null;
  const where = S.cfg.provider === 'gitlab' ? `${hostOf(S.cfg.host)}/${S.cfg.owner}/${S.cfg.repo}` : `${S.cfg.owner}/${S.cfg.repo}`;
  return `${location.origin}${location.pathname}#ws=${S.cfg.provider}:${where}${S.cfg.branch && S.cfg.branch !== 'main' ? `&branch=${encodeURIComponent(S.cfg.branch)}` : ''}${normDir(S.cfg.dir) ? `&dir=${encodeURIComponent(normDir(S.cfg.dir))}` : ''}${S.cfg.provider === 'gitlab' && S.cfg.clientId ? `&app=${S.cfg.clientId}` : ''}`;
}

// ===================== Initialisation du programme =====================
export function viewInit() {
  const e = S.engine;
  if (!e.status.lastSync && !e.status.error) {
    return h('div', { class: 'shell narrow' }, h('div', { class: 'card zoned' }, zone(Z.loading), h('img', { class: 'hero-logo pulse', src: './icons/icon-512.png', alt: '', width: 96, height: 96 }), h('h2', {}, 'Chargement du programme…'), h('p', { class: 'muted' }, 'Lecture du dépôt de données.')));
  }
  if (!e.status.lastSync && e.status.error) {
    return h('div', { class: 'shell narrow' }, h('div', { class: 'card' }, h('h2', {}, 'Impossible de lire le dépôt'), h('p', { class: 'dlg-error' }, e.status.error),
      h('div', { class: 'controls' }, btn('Réessayer', () => e.sync().catch(() => {}), 'primary'), btn('Changer de connexion', async () => { await disconnect(); S.render(); }))));
  }
  if (!canEdit()) {
    return h('div', { class: 'shell narrow' }, h('div', { class: 'card' }, h('h2', {}, 'Programme non initialisé'),
      h('p', {}, 'Ce dépôt ne contient pas encore de fichier workspace.json et votre accès est en lecture seule. Demandez à un administrateur de l’initialiser.')));
  }
  const title = h('input', { class: 'field', required: true, placeholder: 'ex. Programme Transformation · Pilotage des projets' });
  const subtitle = h('input', { class: 'field', placeholder: 'ex. Direction | Vue par projet' });
  const withImport = h('input', { type: 'checkbox' });
  return h('div', { class: 'shell narrow' }, h('form', { class: 'card zoned', onsubmit: async ev => {
    ev.preventDefault();
    await initWorkspace({ title: title.value.trim(), subtitle: subtitle.value.trim() });
    toast('Programme initialisé', 'ok');
    if (withImport.checked) await legacyImportDialog();
    go('overview');
  } },
  zone(Z.init), h('h2', {}, 'Initialiser ce programme'),
  h('p', {}, `Le dépôt ${S.backend.label} est vide (pas de workspace.json). Vous en deviendrez administrateur. Quatre blocs (précisions, décisions, actions, risques) sont créés par défaut et restent modifiables.`),
  field('Titre du programme', title), field('Sous-titre', subtitle),
  h('label', { class: 'check' }, withImport, ' Importer ensuite le tableau HTML existant'),
  h('div', { class: 'controls' }, h('button', { class: 'btn primary', type: 'submit' }, 'Initialiser'))));
}

// ===================== Filtres =====================
function filterBar(pid) {
  const W = ws(), F = S.filters;
  const q = h('input', { class: 'field', type: 'search', placeholder: 'Rechercher…', value: F.q, oninput: e => { F.q = e.target.value; rerenderBlocks(pid); } });
  const theme = select([{ value: '', label: 'Tous thèmes' }, ...(W.themes || []).map(t => ({ value: t.key, label: t.label }))], F.theme, { onchange: e => { F.theme = e.target.value; S.render(); } });
  const owners = [...new Set(S.model.items.filter(i => i.ownerId).map(i => i.ownerId))].map(id => ({ value: id, label: personLabel(S.model, id) })).sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  const owner = ownerPicker(F.owner || '', { compact: true, placeholder: 'Responsable (initiales)', only: new Set(owners.map(o => o.value)), onChange: o => { F.owner = o?.personId || ''; S.render(); } }).el;
  const contribs = S.model.contributors.filter(c => !c.deleted).map(c => ({ value: c.id, label: `${c.avatar?.kind === 'emoji' ? c.avatar.value + ' ' : ''}${c.initials || '?'}${fullName(c) ? ' · ' + fullName(c) : ''}` }));
  if (F.contributor && !contribs.some(c => c.value === F.contributor)) contribs.push({ value: F.contributor, label: initialsFor(S.model, F.contributor) });
  const contrib = select([{ value: '', label: 'Tous contributeurs' }, ...contribs], F.contributor || '', { title: 'Créé ou modifié en dernier par', onchange: e => { F.contributor = e.target.value; S.render(); } });
  const chk = (key, label, title) => h('label', { class: 'chip-check', title }, h('input', { type: 'checkbox', checked: F[key], onchange: e => { F[key] = e.target.checked; S.render(); } }), label);
  const mine = me();
  const [sb, sk] = (F.status || ':').split(':');
  const stChip = F.status ? h('button', { type: 'button', class: 'chip-check on', title: 'Retirer ce filtre', onclick: () => { F.status = ''; S.render(); } },
    `${blockDef(W, sb)?.label?.split(' ')[0] || sb} · ${statusDef(W, sb, sk)?.label || sk} ×`) : null;
  return h('div', { class: 'filters zoned' }, zone(Z.prFilters), q, theme, owner, contrib, stChip,
    chk('mine', 'Mes éléments', mine ? `Éléments dont ${mine.name} est responsable` : 'Associez votre identifiant à une fiche de l’annuaire'),
    chk('overdue', 'En retard'), chk('critical', 'Critiques'), chk('hideDone', 'Masquer les clos'), chk('showDeleted', 'Supprimés'),
    (F.q || F.theme || F.owner || F.contributor || F.status || F.mine || F.overdue || F.critical || F.hideDone || F.showDeleted) ? btn('Réinitialiser', () => { Object.assign(F, CLEAR_FILTERS); S.render(); }, 'small') : null);
}

function applyFilters(items) {
  const W = ws(), F = S.filters, q = F.q.trim().toLowerCase(), mine = me();
  return items.filter(i => {
    if (!!i.deleted !== !!F.showDeleted) return false;
    if (F.theme && i.theme !== F.theme) return false;
    if (F.owner && i.ownerId !== F.owner) return false;
    if (F.contributor) { const l = F.contributor.toLowerCase(); if (i.updatedBy?.toLowerCase() !== l && i.createdBy?.toLowerCase() !== l) return false; }
    if (F.mine && (!mine || i.ownerId !== mine.id)) return false;
    if (F.overdue && !isOverdue(W, i)) return false;
    if (F.status) { const [b, k] = F.status.split(':'); if (i.block !== b || i.status !== k) return false; }
    if (F.critical && !(statusCategory(W, i) === 'critical' || (riskScore(i) || 0) >= 12)) return false;
    if (F.hideDone && statusCategory(W, i) === 'done') return false;
    if (q && !`${i.title} ${i.detail} ${themeLabel(W, i.theme)} ${personLabel(S.model, i.ownerId)}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

// ===================== Vue projet =====================
export function viewProject(pid) {
  const p = project(pid);
  if (!p) return h('div', { class: 'shell' }, h('p', {}, 'Projet introuvable.'), btn('Vue d’ensemble', () => go('overview')));
  const W = ws(), items = visibleItems(pid).filter(i => !i.deleted);
  const closed = items.filter(i => statusCategory(W, i) === 'done' && blockDef(W, i.block)?.statuses?.length);
  const metrics = h('div', { class: 'metrics zoned' }, zone(Z.prMetrics),
    W.blocks.map(b => metric(items.filter(i => i.block === b.key).length, b.label, '', () => openProjectWith(pid, {}, b.key))),
    metric(closed.length, 'Clos', '', () => itemsListDialog(`${p.name} · éléments clos`, closed)),
    metric(items.filter(i => isOverdue(W, i)).length, 'En retard', 'warn', () => openProjectWith(pid, { overdue: true })),
    metric(items.filter(i => statusCategory(W, i) === 'critical' || (riskScore(i) || 0) >= 12).length, 'Critiques', 'warn', () => openProjectWith(pid, { critical: true })));
  return h('div', { class: 'shell' },
    h('div', { class: 'head zoned' }, zone(Z.prHead), h('h2', {}, p.name, p.archived ? h('span', { class: 'tag' }, 'archivé') : null),
      h('span', { class: 'muted' }, `Projet ${S.model.projects.filter(x => !x.archived || S.showArchived).indexOf(p) + 1} / ${S.model.projects.filter(x => !x.archived || S.showArchived).length}`)),
    metrics, filterBar(pid), h('div', { class: 'blocks', id: 'blocks' }, renderBlocks(pid)));
}

function rerenderBlocks(pid) {
  const el = document.getElementById('blocks');
  if (el) el.replaceChildren(...renderBlocks(pid));
}

function renderBlocks(pid) {
  const W = ws();
  const all = visibleItems(pid);
  const shown = applyFilters(all);
  return W.blocks.map((b, bi) => {
    const list = shown.filter(i => i.block === b.key).sort(compareRank);
    const total = all.filter(i => i.block === b.key && !i.deleted).length;
    const collapsed = isCollapsed(b.key);
    return h('section', { class: `block b-${b.key}` + (b.wide ? ' wide' : '') + (collapsed ? ' collapsed' : ''), id: 'blk-' + b.key },
      h('div', { class: 'blocktop zoned', role: 'button', tabindex: '0', 'aria-expanded': String(!collapsed), title: collapsed ? 'Afficher le détail' : 'Masquer le détail',
        onclick: e => { if (!e.target.closest('.btn')) toggleCollapsed(b.key, pid); },
        onkeydown: e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggleCollapsed(b.key, pid); } } },
        zone(blockZone(bi)),
        h('div', {}, h('h3', {}, h('span', { class: 'caret', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'), ' ', b.label, h('small', {}, ` ${list.length}${list.length !== total ? ' / ' + total : ''}`)), collapsed ? null : h('p', {}, b.description || '')),
        canEdit() ? btn('+ Ajouter', () => itemDialog(null, { projectId: pid, block: b.key }), 'primary small') : null),
      collapsed ? null : h('div', { class: 'entries' }, list.length ? list.map((it, idx) => entry(it, idx, list.length)) : h('div', { class: 'empty' }, 'Aucun élément.')));
  }).flatMap((sec, bi) => {
    // cartographie des risques juste sous le bloc « risques / points de vigilance »
    const b = W.blocks[bi];
    if (!(b.key === 'risque' || b.fields?.includes('risk'))) return [sec];
    const card = riskCard(all.filter(i => !i.deleted && i.block === b.key), false);
    return card ? [sec, card] : [sec];
  });
}

// ---------- cartographie des risques (projet ou Tout) ----------
const isRiskItem = it => it.block === 'risque' || !!blockDef(ws(), it.block)?.fields?.includes('risk');
const linkedCount = (it, block) => S.model.items.filter(x => !x.deleted && x.block === block && x.id !== it.id && (it.links?.includes(x.id) || x.links?.includes(it.id))).length;
function riskCard(items, global) {
  const W = ws();
  const sorted = sortRisks(W, openRisks(W, items, isRiskItem));
  if (!sorted.length) return null;
  const key = global ? '__risk_all' : '__risk';
  const collapsed = isCollapsed(key);
  const codes = projectCodes(S.model.projects);
  const prefix = global ? r => `${codes.get(r.projectId) || ''}·` : () => '';
  const head = h('div', { class: 'blocktop zoned', role: 'button', tabindex: '0', onclick: () => { toggleCollapsed(key); S.render(); } },
    zone(global ? Z.ovRisk : Z.prRisk),
    h('div', {}, h('h3', {}, h('span', { class: 'caret', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'), ' Cartographie des risques', h('small', {}, ` ${sorted.length} ouvert(s)`)),
      collapsed ? null : h('p', {}, canEdit() ? 'Occurrence × impact. Clic : fiche du risque. Glisser un risque dans une autre case : nouvelle cotation.' : 'Occurrence × impact. Un clic sur un risque ouvre sa fiche.')),
    btn('ⓘ Aide risques', e => { e.stopPropagation(); riskHelpDialog(); }, 'small'));
  return h('section', { class: 'block b-risque riskcard wide' + (collapsed ? ' collapsed' : '') }, head,
    collapsed ? null : (() => {
      const dragOpts = {
        onPick: r => itemView(r), prefix,
        onMove: canEdit() ? (r, impact, probability) => saveItem({ ...r, impact, probability }, impact ? `cotation → impact ${impact} × occurrence ${probability}` : 'cotation retirée') : null,
        info: r => ({ ...r, nActions: linkedCount(r, 'action'), nDecisions: linkedCount(r, 'decision') }),
      };
      return h('div', { class: 'riskwrap' + (dragOpts.onMove ? ' can-drag' : '') },
        riskMatrix(sorted, dragOpts),
        h('ol', { class: 'risklist' }, sorted.map((r, i) => {
          const st = statusDef(W, r.block, r.status);
          const label = `${prefix(r)}R${i + 1}`;
          // ligne déplaçable vers une case (y compris un risque pas encore coté) ; au doigt : poignée ⠿
          const li = h('li', { title: dragOpts.onMove ? 'Clic : fiche · Glisser vers une case : coter' : 'Ouvrir la fiche' },
            dragOpts.onMove ? h('span', { class: 'rgrip', 'aria-hidden': 'true', title: 'Glisser vers une case' }, '⠿') : null,
            h('span', { class: 'rnum lvl-' + (riskLevel(riskScore(r)) || 'none') }, label),
            h('span', { class: 'rtitle' }, r.title, global ? h('small', { class: 'muted' }, ` — ${projectName(r.projectId)}`) : null),
            st ? h('span', { class: 'stchip', dataset: { cat: st.category } }, st.label) : null);
          return makeRiskDraggable(li, r, { ...dragOpts, label });
        })));
    })());
}

// sections repliées (mémorisées sur l'appareil, par type de bloc)
const COLLAPSE_KEY = 'projectsync:collapsed';
function collapsedSet() { try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); } catch { return new Set(); } }
const isCollapsed = key => collapsedSet().has(key);
function toggleCollapsed(key, pid) {
  const s = collapsedSet();
  s.has(key) ? s.delete(key) : s.add(key);
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...s])); } catch { /* stockage indisponible */ }
  if (pid) rerenderBlocks(pid);
}

function entry(it, idx, n) {
  const W = ws(), def = blockDef(W, it.block);
  const backlinks = S.model.items.filter(x => !x.deleted && x.links?.includes(it.id));
  const linkChip = (id, dir) => {
    const x = S.model.byId.get(id);
    if (!x || x.deleted) return null;
    return h('button', { class: 'chip link', type: 'button', title: `${projectName(x.projectId)} · ${blockDef(W, x.block)?.label}`, onclick: () => focusItem(id) },
      `${dir} ${blockDef(W, x.block)?.label?.split(' ')[0] || ''} : ${x.title.slice(0, 50)}`);
  };
  const overdue = isOverdue(W, it);
  const riskTile = it.block === 'risque' || !!def?.fields?.includes('risk');
  const meta = [
    it.ownerId ? h('span', { class: 'owner' }, 'Responsable : ', personBadge(it.ownerId, contactContext(it)), ' ', personLabel(S.model, it.ownerId)) : null,
    it.due && !riskTile ? h('span', { class: overdue ? 'late' : '' }, `Échéance : ${frDate(it.due)}${overdue ? ' (dépassée)' : ''}`) : null,
    it.decisionDate ? `Décision du ${frDate(it.decisionDate)}` : null,
  ].filter(Boolean);
  const pendingMark = S.engine?.pending.has(it._path) ? h('span', { class: 'tag pend', title: 'Modification locale pas encore publiée' }, 'en attente') : null;
  const conflictMark = S.engine?.conflicts.has(it._path) ? h('button', { class: 'tag conf', type: 'button', onclick: () => go('conflicts') }, 'conflit') : null;
  const foot = h('div', { class: 'entryfoot' });
  if (def?.statuses?.length) {
    const st = statusDef(W, it.block, it.status);
    const s = select(def.statuses.map(x => ({ value: x.key, label: x.label })).concat(st ? [] : [{ value: it.status, label: `${it.status || '?'} (inconnu)` }]), it.status,
      { class: 'select', 'aria-label': `Statut : ${it.title}`, disabled: !canEdit() || it.deleted, dataset: { cat: st?.category || 'unknown' }, onchange: e => setStatus(it, e.target.value) });
    foot.append(riskTile && it.due ? h('span', { class: 'stwrap' }, s, h('span', { class: 'due' + (overdue ? ' late' : ''), title: overdue ? 'Échéance dépassée' : 'Échéance' }, `→ ${frDate(it.due)}`)) : s);
  } else foot.append(h('span', { class: 'muted' }, it.block === 'decision' ? 'Décision enregistrée' : 'Information projet'));
  const acts = h('div', { class: 'controls' });
  if (canEdit() && !it.deleted) {
    acts.append(
      btn('↑', () => moveItem(it, -1), 'icon', { title: 'Monter', disabled: idx === 0 }),
      btn('↓', () => moveItem(it, 1), 'icon', { title: 'Descendre', disabled: idx === n - 1 }),
      btn('Modifier', () => itemDialog(it)),
      btn('Supprimer', async () => { if (await confirmDialog('Supprimer cet élément ?', `« ${it.title} » sera masqué (restaurable via le filtre « Supprimés »).`, 'Supprimer')) softDelete(it); }, 'danger'));
  }
  if (canEdit() && it.deleted) acts.append(btn('Restaurer', () => softDelete(it, false)));
  if (S.backend && it._path && S.engine.docs.has(it._path)) acts.append(btn('Historique', () => historyDialog(it), 'ghost'));
  foot.append(acts);
  return h('article', { class: 'entry' + (S.highlight === it.id ? ' flash' : '') + (it.deleted ? ' deleted' : ''), id: 'it-' + it.id, title: 'Ouvrir la fiche',
    onclick: e => { if (!e.target.closest('button, select, a, input, .chip, .ini')) itemView(it); } },
    h('div', { class: 'entryhead' },
      h('div', { class: 'entrytitle' }, it.title),
      h('div', { class: 'badges' }, it.theme ? h('span', { class: 'chip theme' }, themeLabel(W, it.theme)) : null, riskBadge(it), pendingMark, conflictMark, authorBadges(it))),
    it.detail ? h('div', { class: 'entrydetail md', html: renderMarkdown(it.detail) }) : null,
    meta.length ? h('div', { class: 'meta' }, meta.flatMap((m, i) => (i ? [' · ', m] : [m]))) : null,
    (it.links?.length || backlinks.length || it.committees?.length) ? h('div', { class: 'chips' },
      (it.links || []).map(id => linkChip(id, '→')), backlinks.map(x => linkChip(x.id, '←')),
      (it.committees || []).map(cid => { const c = S.model.byId.get(cid); return c ? h('button', { class: 'chip comm', type: 'button', onclick: () => go('committee', cid) }, `🗓 ${c.title} · ${frDate(c.date)}`) : null; })) : null,
    foot);
}

/** Pastilles : créateur (si différent) puis dernier contributeur. */
export function authorBadges(x) {
  const who = (cid, ini) => { const n = fullName(contributor(S.model, cid)); return `${initialsFor(S.model, cid, ini)}${n ? ' (' + n + ')' : ''}`; };
  const ctx = x.title && x.projectId ? contactContext(x) : null;
  const upd = x.updatedBy || x.updatedByInitials ? initialsBadge(x.updatedBy, x.updatedByInitials, { context: ctx, title: `Modifié par ${who(x.updatedBy, x.updatedByInitials)}${x.updatedAt ? ' le ' + frDateTime(x.updatedAt) : ''}` }) : null;
  const sameAuthor = (x.createdBy || '') === (x.updatedBy || '') && (x.createdByInitials || '') === (x.updatedByInitials || '');
  const cre = !sameAuthor && (x.createdBy || x.createdByInitials) ? initialsBadge(x.createdBy, x.createdByInitials, { kind: 'creator', context: ctx, title: `Créé par ${who(x.createdBy, x.createdByInitials)}${x.createdAt ? ' le ' + frDateTime(x.createdAt) : ''}` }) : null;
  return (upd || cre) ? h('span', { class: 'authors' }, cre, upd) : null;
}

function metric(n, label, cls = '', onClick = null) {
  const c = 'metric ' + (n && cls ? cls : '');
  if (!onClick) return h('div', { class: c }, h('b', {}, String(n)), h('span', {}, label));
  return h('button', { type: 'button', class: c + ' clickable', onclick: onClick, title: `${label} : afficher` }, h('b', {}, String(n)), h('span', {}, label));
}

// ===================== Vue d'ensemble =====================
const CLEAR_FILTERS = { q: '', theme: '', owner: '', contributor: '', status: '', mine: false, overdue: false, critical: false, hideDone: false, showDeleted: false };

/** Ouvre un projet avec un filtre précis et fait défiler jusqu'au bloc concerné. */
export function openProjectWith(pid, patch = {}, blockKey = null) {
  Object.assign(S.filters, CLEAR_FILTERS, patch);
  go('project', pid);
  if (blockKey) setTimeout(() => {
    const el = document.getElementById('blk-' + blockKey);
    if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.classList.add('flash-block'); setTimeout(() => el.classList.remove('flash-block'), 2000); }
  }, 60);
}

export function viewOverview() {
  const W = ws(), t = today();
  const projects = S.model.projects.filter(p => !p.archived || S.showArchived);
  const live = S.model.items.filter(i => !i.deleted && projects.some(p => p.id === i.projectId));
  const cat = (i, c) => statusCategory(W, i) === c;
  const critical = i => cat(i, 'critical') || (riskScore(i) || 0) >= 12;
  const listOf = (title, arr) => () => itemsListDialog(title, arr);
  const totals = h('div', { class: 'metrics zoned' }, zone(Z.ovMetrics),
    metric(projects.length, 'Projets', '', () => document.querySelector('.tablewrap')?.scrollIntoView({ behavior: 'smooth', block: 'center' })),
    W.blocks.map(b => { const arr = live.filter(i => i.block === b.key); return metric(arr.length, b.label, '', listOf(b.label, arr)); }),
    (() => { const arr = live.filter(i => cat(i, 'blocked')); return metric(arr.length, 'Bloqués', 'warn', listOf('Bloqués', arr)); })(),
    (() => { const arr = live.filter(i => isOverdue(W, i, t)); return metric(arr.length, 'En retard', 'warn', listOf('En retard', arr)); })(),
    (() => { const arr = live.filter(critical); return metric(arr.length, 'Critiques', 'warn', listOf('Critiques', arr)); })());
  const statusBlocks = W.blocks.filter(b => b.statuses?.length);
  // colonnes : [libellé, calcul, classe d'alerte, action au clic]
  // familles de colonnes (fond distinct) : volumes par bloc, statuts de chaque bloc, alertes
  const fams = [{ label: 'Volumes par bloc' }, ...statusBlocks.map(b => ({ label: b.label })), { label: 'Alertes', alert: true }];
  const cols = [
    ...W.blocks.map(b => ({ fam: 0, label: b.label, count: it => it.filter(i => i.block === b.key).length, open: pid => openProjectWith(pid, {}, b.key) })),
    ...statusBlocks.flatMap((b, bi) => b.statuses.map(st => ({
      fam: bi + 1, label: st.label, alert: ['blocked', 'critical'].includes(st.category),
      count: it => it.filter(i => i.block === b.key && i.status === st.key).length,
      open: pid => openProjectWith(pid, { status: `${b.key}:${st.key}` }, b.key),
    }))),
    { fam: fams.length - 1, label: 'En retard', alert: true, count: it => it.filter(i => isOverdue(W, i, t)).length, open: pid => openProjectWith(pid, { overdue: true }) },
    { fam: fams.length - 1, label: 'Critiques', alert: true, count: it => it.filter(critical).length, open: pid => openProjectWith(pid, { critical: true }) },
  ];
  const famCls = c => `fam fam-${fams[c.fam].alert ? 'alert' : c.fam % 5}${cols.find(x => x.fam === c.fam) === c ? ' fam-start' : ''}`;
  const table = h('table', { class: 'sticky1 clickable famtable' },
    h('thead', {},
      h('tr', { class: 'famrow' }, h('th', { rowspan: 2 }, 'Projet'),
        fams.map((f, fi) => ({ f, fi, n: cols.filter(c => c.fam === fi).length })).filter(x => x.n).map(({ f, fi, n }) =>
          h('th', { colspan: n, class: `fam fam-${f.alert ? 'alert' : fi % 5} fam-start famhead` }, f.label))),
      h('tr', {}, cols.map(c => h('th', { class: famCls(c) }, c.label)))),
    h('tbody', {}, projects.map(p => {
      const it = live.filter(i => i.projectId === p.id);
      return h('tr', {},
        h('th', { scope: 'row' }, h('button', { class: 'cellbtn name', type: 'button', onclick: () => openProjectWith(p.id) }, p.name)),
        cols.map(c => {
          const n = c.count(it);
          return h('td', { class: `${famCls(c)} ${n && c.alert ? 'critical' : (n ? '' : 'zero')}` },
            h('button', { class: 'cellbtn', type: 'button', title: `${p.name} · ${c.label}`, onclick: () => c.open(p.id) }, String(n)));
        }));
    })));
  const list = (code, title, items, empty) => h('section', { class: 'card zoned' }, zone(code), h('h3', {}, title, h('small', {}, ` (${items.length})`)),
    items.length ? h('ul', { class: 'xlist' }, items.slice(0, 50).map(i => h('li', {},
      h('button', { class: 'jump', type: 'button', onclick: () => focusItem(i.id) }, i.title),
      h('span', { class: 'muted' }, ` — ${projectName(i.projectId)}${i.due ? ' · échéance ' + frDate(i.due) : ''}${i.ownerId ? ' · ' + personLabel(S.model, i.ownerId) : ''}`)))) : h('p', { class: 'muted' }, empty));
  const mine = me();
  return h('div', { class: 'shell' },
    h('div', { class: 'head' }, h('h2', {}, 'Vue consolidée'), h('span', { class: 'muted' }, `${projects.length} projet(s)`)),
    totals,
    projects.length
      ? h('div', { class: 'card zoned' }, zone(Z.ovTable), h('p', { class: 'hint' }, 'Cliquez sur une case pour ouvrir le projet filtré correspondant.'), h('div', { class: 'tablewrap' }, table))
      : h('div', { class: 'card zoned' }, zone(Z.ovTable), h('p', {}, 'Aucun projet.'), canAdmin() ? btn('Créer un projet', () => openSettings('projets'), 'primary') : null),
    h('div', { class: 'grid2' },
      list(Z.ovOverdue, 'Échéances dépassées', live.filter(i => isOverdue(W, i, t)).sort((a, b) => a.due.localeCompare(b.due)), 'Aucune échéance dépassée.'),
      list(Z.ovCritical, 'Risques et points critiques', live.filter(critical), 'Aucun point critique.'),
      mine ? list(Z.ovMine, `Mes éléments ouverts (${mine.name})`, live.filter(i => i.ownerId === mine.id && statusCategory(W, i) !== 'done'), 'Rien en cours.') : null,
      list(Z.ovBlocked, 'Bloqués', live.filter(i => cat(i, 'blocked')), 'Aucun élément bloqué.'),
      riskCard(live, true),
      recentCard(live)),
    W.footer ? h('p', { class: 'footer' }, W.footer) : null);
}

function recentCard(live) {
  const recent = live.filter(i => i.updatedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12);
  return h('section', { class: 'card zoned' }, zone(Z.ovRecent), h('h3', {}, 'Dernières contributions'),
    recent.length ? h('ul', { class: 'xlist plain' }, recent.map(i => h('li', {},
      initialsBadge(i.updatedBy, i.updatedByInitials, { context: contactContext(i) }), ' ',
      h('button', { class: 'jump', type: 'button', onclick: () => focusItem(i.id) }, i.title),
      h('span', { class: 'muted' }, ` — ${projectName(i.projectId)} · ${frDateTime(i.updatedAt)}`)))) : h('p', { class: 'muted' }, 'Aucune contribution.'));
}

// ===================== Comités =====================
export function viewCommittees() {
  const list = S.model.committees.filter(c => !c.deleted);
  return h('div', { class: 'shell' },
    h('div', { class: 'head' }, h('h2', {}, 'Comités et instances'),
      h('div', { class: 'controls' },
        btn('▶ Vue comité', () => startShow(), 'primary', { title: 'Présentation : une diapositive par projet et l’annexe des décisions' }),
        canEdit() ? btn('+ Nouveau comité', async () => { const c = await committeeDialog(null); if (c?.id) go('committee', c.id); }) : null)),
    h('p', { class: 'hint' }, 'Rattachez des décisions, actions ou risques à un comité depuis leur fiche (section « Liens et comités ») pour obtenir automatiquement le relevé.'),
    list.length ? h('div', { class: 'card zoned' }, zone(Z.coList), h('ul', { class: 'xlist' }, list.map(c => {
      const n = S.model.items.filter(i => !i.deleted && i.committees?.includes(c.id)).length;
      return h('li', {}, h('button', { class: 'jump', type: 'button', onclick: () => go('committee', c.id) }, `${frDate(c.date)} · ${c.title}`), h('span', { class: 'muted' }, ` — ${n} élément(s)`));
    }))) : h('div', { class: 'card zoned' }, zone(Z.coList), h('p', { class: 'muted' }, 'Aucun comité enregistré.')));
}

export function viewCommittee(id) {
  const c = S.model.byId.get(id);
  if (!c) return h('div', { class: 'shell' }, h('p', {}, 'Comité introuvable.'), btn('Retour', () => go('committees')));
  const W = ws();
  const items = S.model.items.filter(i => !i.deleted && i.committees?.includes(id));
  const byProject = S.model.projects.filter(p => items.some(i => i.projectId === p.id));
  return h('div', { class: 'shell releve' },
    h('div', { class: 'head zoned' }, zone(Z.coHead), h('h2', {}, `Relevé · ${c.title}`), h('span', { class: 'muted' }, frDate(c.date))),
    h('div', { class: 'toolbar noprint' }, btn('← Comités', () => go('committees')),
      canEdit() ? btn('+ Ajouter un élément à ce comité', () => itemDialog(null, { committeeId: id, block: W.blocks.find(b => b.key === 'decision')?.key }), 'primary') : null,
      canEdit() ? btn('Modifier', () => committeeDialog(c)) : null,
      canEdit() ? btn('Supprimer', async () => { if (await confirmDialog('Supprimer ce comité ?', 'Les éléments rattachés ne sont pas supprimés.', 'Supprimer')) { await saveCommittee({ ...c, deleted: true }, 'supprimé'); go('committees'); } }, 'danger') : null,
      btn('Imprimer / PDF', () => window.print())),
    c.notes ? h('div', { class: 'card zoned' }, zone(Z.coNotes), h('div', { class: 'md', html: renderMarkdown(c.notes) })) : null,
    items.length ? byProject.map((p, pi) => h('section', { class: 'card zoned' }, zone(releveZone(pi)), h('h3', {}, p.name),
      W.blocks.map(b => {
        const l = items.filter(i => i.projectId === p.id && i.block === b.key).sort(compareRank);
        return l.length ? h('div', {}, h('h4', {}, b.label), h('ul', { class: 'xlist' }, l.map(i => {
          const st = statusDef(W, i.block, i.status);
          return h('li', {}, h('button', { class: 'jump', type: 'button', onclick: () => focusItem(i.id) }, i.title),
            h('span', { class: 'muted' }, [st ? ` — ${st.label}` : '', i.ownerId ? ` · ${personLabel(S.model, i.ownerId)}` : '', i.due ? ` · échéance ${frDate(i.due)}` : '', i.decisionDate ? ` · décidé le ${frDate(i.decisionDate)}` : ''].join('')),
            i.detail ? h('div', { class: 'md small', html: renderMarkdown(i.detail) }) : null);
        }))) : null;
      }))) : h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Aucun élément rattaché à ce comité.')));
}

// ===================== Annuaire =====================
const roleBadge = (lvl, title) => h('span', { class: 'role-badge ' + (lvl >= 50 ? 'owner' : lvl >= 40 ? 'maint' : 'std'), title: title || '' }, roleName(lvl));

export function viewPeople() {
  const people = S.model.people.filter(p => !p.deleted);
  // filtre « Rôle GitLab » sur les membres (rôles lus de façon asynchrone : filtrage des lignes au fil de l'eau)
  const roleSel = S.cfg?.provider === 'gitlab' ? select([
    { value: '', label: 'Tous les rôles GitLab' }, ...Object.values(GL_ROLES).reverse().map(r => ({ value: r, label: r })),
    { value: 'none', label: 'Non membre du projet' }, { value: 'unknown', label: 'Sans compte rattaché' },
  ], S.peopleRole || '') : null;
  let membersBox = null;
  const applyRoleFilter = () => {
    if (!membersBox) return;
    const f = S.peopleRole || '';
    membersBox.querySelectorAll('tbody tr').forEach(tr => { tr.hidden = !!f && tr.dataset.role !== f; });
  };
  roleSel?.addEventListener('change', () => { S.peopleRole = roleSel.value; applyRoleFilter(); });
  const count = id => S.model.items.filter(i => !i.deleted && i.ownerId === id).length;
  const table = kind => {
    const l = people.filter(p => (kind === 'member') === (p.kind !== 'external'));
    const gl = kind === 'member' && S.cfg?.provider === 'gitlab';
    return l.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Nom', 'Contributeur', ...(gl ? ['Rôle GitLab'] : []), 'Organisation', 'Contact', 'Éléments', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, l.map(p => h('tr', {},
        h('td', { class: 'nowrap' }, personBadge(p.id), ' ', h('button', { class: 'jump', type: 'button', onclick: () => personView(p) }, p.name)),
        h('td', {}, p.contributorId ? initialsBadge(p.contributorId) : ''),
        gl ? h('td', { class: 'nowrap' }, (() => {
          const acc = personAccount(p);
          const setRole = (el, r) => { el.closest('tr')?.setAttribute('data-role', r); applyRoleFilter(); return el; };
          if (!acc) { const el = h('span', { class: 'muted', title: 'Rôle connu seulement pour un membre rattaché à un compte GitLab' }, '—'); queueMicrotask(() => setRole(el, 'unknown')); return el; }
          const cell = h('span', { class: 'muted' }, '…');
          gitlabMembers().then(ms => {
            const m = ms?.find(x => String(x.id) === String(acc.id));
            const el = m ? roleBadge(m.level, `${accountLabel(acc)} : ${roleName(m.level)} sur le projet GitLab`) : h('span', { class: 'muted', title: ms ? 'Ce compte n’est pas membre du projet GitLab' : 'Rôles GitLab non lisibles avec ces accès' }, ms ? 'non membre' : '—');
            cell.replaceWith(el); setRole(el, m ? roleName(m.level) : ms ? 'none' : 'unknown');
          });
          return cell;
        })()) : null,
        h('td', {}, p.org || ''),
        h('td', { class: 'nowrap' }, p.email ? [h('a', { class: 'btn small', href: mailtoLink(p.email, contactContext(null)), title: p.email }, '✉'), ' ',
          teamsAnchor(p.teams || p.email, contactContext(null), '💬', 'btn small', { title: 'Discuter sur Teams' })] : h('span', { class: 'muted' }, '—')),
        h('td', {}, h('button', { class: 'jump', type: 'button', onclick: () => { S.filters.owner = p.id; go('overview'); toast('Filtre responsable appliqué : ouvrez un projet'); } }, String(count(p.id)))),
        h('td', { class: 'right' },
          canEdit() && (canAdmin() || p.kind === 'external') ? btn('Modifier', () => personDialog(p), 'small') : null,
          canAdmin() ? btn('Retirer', async () => { if (await confirmDialog('Retirer de l’annuaire ?', `${p.name} restera affiché sur les éléments existants.`, 'Retirer')) savePerson({ ...p, deleted: true }, 'retiré'); }, 'small danger') : null))))) : h('p', { class: 'muted' }, 'Aucun.');
  };
  return h('div', { class: 'shell' },
    h('div', { class: 'head' }, h('h2', {}, 'Annuaire'),
      h('div', { class: 'controls' },
        canAdmin() ? btn('+ Membre', () => personDialog(null, { kind: 'member' }), 'primary') : null,
        canEdit() ? btn('+ Acteur externe', () => personDialog(null, { kind: 'external' })) : null)),
    me() ? null : h('p', { class: 'hint' }, 'Astuce : liez votre fiche de l’annuaire à vos initiales (champ « Contributeur lié ») pour activer le filtre « Mes éléments ».'),
    h('section', { class: 'card zoned' }, zone(Z.peMembers), h('div', { class: 'head-row' }, h('h3', {}, 'Membres'), roleSel),
      (membersBox = h('div', { class: 'tablewrap' }, table('member')))),
    gitlabLeadsCard(),
    h('section', { class: 'card zoned' }, zone(Z.peExternals), h('h3', {}, 'Acteurs externes'), h('div', { class: 'tablewrap' }, table('external'))),
    contributorsCard());
}

/** Owners et Maintainers du projet GitLab sans fiche de membre : à qui s'adresser, et ajout en un clic. */
function gitlabLeadsCard() {
  if (S.cfg?.provider !== 'gitlab') return null;
  const sec = h('section', { class: 'card zoned', hidden: true }, zone(Z.peGitlab), h('h3', {}, 'Responsables du projet GitLab sans fiche'),
    h('p', { class: 'hint' }, 'Owners (administrateurs d’office) et Maintainers du projet GitLab qui n’ont pas de fiche de membre dans l’annuaire.'));
  gitlabMembers().then(ms => {
    if (!ms) return;
    const withFiche = new Set(S.model.people.filter(p => !p.deleted).map(p => personAccount(p)?.id).filter(v => v !== undefined && v !== null).map(String));
    const leads = ms.filter(m => m.level >= 40 && !m.bot && !withFiche.has(String(m.id))).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
    if (!leads.length) return;
    const profileOf = id => S.model.contributors.find(c => !c.deleted && c.account && String(c.account.id) === String(id));
    sec.append(h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Nom', 'Compte', 'Rôle GitLab', 'Profil ProjectSync', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, leads.map(m => {
        const c = profileOf(m.id);
        return h('tr', {}, h('td', {}, m.name), h('td', { class: 'muted' }, `@${m.username}`), h('td', {}, roleBadge(m.level)),
          h('td', {}, c ? initialsBadge(c.id) : h('span', { class: 'muted' }, 'pas encore connecté')),
          h('td', { class: 'right' }, canAdmin() ? btn('+ Membre', async () => {
            await createPerson({ name: m.name, kind: 'member', contributorId: c?.id || '', email: c?.email || '', initials: c?.initials || suggestInitials(m.name), avatar: c?.avatar || '', color: c?.color || '',
              account: { provider: 'gitlab', host: hostOf(S.cfg.host), id: m.id, username: m.username } }); // rattachement automatique à la connexion
            toast(`${m.name} ajouté(e) aux membres`, 'ok'); S.render();
          }, 'small') : null));
      })))));
    sec.hidden = false;
  });
  return sec;
}

function contributorsCard() {
  const list = S.model.contributors.filter(c => !c.deleted); // profils fusionnés exclus
  const stats = new Map(list.map(c => [c.id.toLowerCase(), { n: 0, last: '' }]));
  for (const i of S.model.items) {
    if (i.deleted) continue;
    for (const [by, at] of [[i.createdBy, i.createdAt], [i.updatedBy, i.updatedAt]]) {
      const st = stats.get(String(by || '').toLowerCase()); if (!st) continue;
      if (at > st.last) st.last = at;
    }
    const ids = new Set([i.createdBy, i.updatedBy].map(v => String(v || '').toLowerCase()));
    for (const id of ids) { const st = stats.get(id); if (st) st.n++; }
  }
  const personOf = new Map(S.model.people.filter(p => !p.deleted && p.contributorId).map(p => [p.contributorId.toLowerCase(), p]));
  const rows = list.map(c => {
    const st = stats.get(c.id.toLowerCase()), name = fullName(c) || '', person = personOf.get(c.id.toLowerCase());
    return { c, name, ini: c.initials || '', n: st.n, last: st.last, since: c.firstSeen || '', person };
  });
  const cols = [
    { key: 'name', label: 'Contributeur', val: r => (r.name || r.ini).toLowerCase() },
    { key: 'n', label: 'Éléments', val: r => r.n, num: true },
    { key: 'last', label: 'Dernière contribution', val: r => r.last },
    { key: 'since', label: 'Depuis', val: r => r.since },
    { key: 'mail', label: 'Courriel', val: r => (r.c.email || '').toLowerCase() },
    { key: 'dir', label: 'Annuaire', val: r => (r.person ? 1 : 0), num: true, left: true },
  ];
  const sort = S.contribSort || (S.contribSort = { key: 'last', dir: -1 });
  const tbody = h('tbody', {});
  const q = h('input', { class: 'field contrib-q', type: 'search', placeholder: 'Rechercher un nom ou des initiales', value: S.contribQ || '', 'aria-label': 'Rechercher un contributeur' });
  const fold = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const countEl = h('span', { class: 'muted small' });
  const draw = () => {
    const f = fold(q.value.trim()); S.contribQ = q.value;
    const col = cols.find(x => x.key === sort.key) || cols[0];
    const shown = rows.filter(r => !f || fold(r.ini).startsWith(f) || fold(r.name).split(/[\s'-]+/).some(w => w.startsWith(f)) || (f.length >= 3 && fold(r.name).includes(f)))
      .sort((a, b) => { const x = col.val(a), y = col.val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.ini.localeCompare(b.ini); });
    countEl.textContent = f ? `${shown.length} / ${rows.length}` : `${rows.length} contributeur(s)`;
    tbody.replaceChildren(...shown.map(r => h('tr', { class: 'contrib-row', onclick: e => { if (!e.target.closest('button, a')) contributorDialog(r.c.id); } },
      h('td', { class: 'nowrap' }, paint(h('span', { class: 'ini' + (r.c.avatar ? ' has-av' : '') }, avatarEl(r.c.avatar), h('b', {}, r.ini || '?')), r.c.color), ' ',
        h('span', { class: 'contrib-name' }, r.name || h('i', { class: 'muted' }, 'sans nom')),
        r.c.account ? h('small', { class: 'linked-acc', title: `Profil lié au compte GitLab ${accountLabel(r.c.account)} (${r.c.account.host})` }, ` 🔗 ${accountLabel(r.c.account)}`) : null),
      h('td', { class: 'num' }, String(r.n)),
      h('td', { class: 'nowrap' }, r.last ? frDate(r.last.slice(0, 10)) : '—'),
      h('td', { class: 'nowrap' }, r.since ? frDate(r.since.slice(0, 10)) : '—'),
      h('td', { class: 'contrib-mail' }, r.c.email ? h('a', { href: `mailto:${r.c.email}`, title: r.c.email }, r.c.email) : '—'),
      h('td', { class: 'nowrap' }, r.person ? h('span', { class: 'muted' }, '✓ fiche')
        : canAdmin() ? btn('+ Annuaire', async () => {
          await createPerson({ name: r.name || r.ini, kind: 'member', contributorId: r.c.id, email: r.c.email || '', initials: r.ini, avatar: r.c.avatar || '', color: r.c.color || '' });
          toast(`${r.name || r.ini} ajouté(e) aux membres de l’annuaire`, 'ok'); S.render();
        }, 'small', { title: 'Créer la fiche de membre liée à ce contributeur' }) : h('span', { class: 'muted' }, '—')))));
    head.querySelectorAll('th').forEach((th, k) => { th.setAttribute('aria-sort', cols[k].key === sort.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'); });
  };
  const head = h('tr', {}, cols.map(c => h('th', { class: 'sortable' + (c.num && !c.left ? ' num' : ''), tabindex: 0, title: 'Trier',
    onclick: () => { if (sort.key === c.key) sort.dir = -sort.dir; else { sort.key = c.key; sort.dir = c.num || c.key === 'last' || c.key === 'since' ? -1 : 1; } draw(); },
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } } }, c.label)));
  q.addEventListener('input', draw);
  draw();
  return h('section', { class: 'card zoned' }, zone(Z.peContributors), h('h3', {}, 'Contributeurs'),
    h('p', { class: 'hint' }, 'Profils de l’application qui ont contribué au programme (un par personne et par appareil, sauf profil lié à un compte GitLab ou repris). Cliquez une ligne pour voir la personne et ses contributions ; cliquez un titre de colonne pour trier.'),
    list.length ? [h('div', { class: 'controls left contrib-tools' }, q, countEl),
      h('div', { class: 'tablewrap' }, h('table', { class: 'contrib-table' }, h('thead', {}, head), tbody))]
      : h('p', { class: 'muted' }, 'Aucun contributeur enregistré.'));
}

// ===================== Conflits =====================
export function viewConflicts() {
  const list = [...S.engine.conflicts.values()];
  const fmt = v => v === undefined || v === null || v === '' ? '∅' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
  return h('div', { class: 'shell' },
    h('div', { class: 'head zoned' }, zone(Z.conflicts), h('h2', {}, 'Conflits à arbitrer')),
    h('p', { class: 'hint' }, 'Un conflit survient quand vous et quelqu’un d’autre avez modifié le même champ du même élément. Les autres champs ont déjà été fusionnés automatiquement.'),
    list.length ? list.map(c => {
      const choices = {};
      const name = (c.mine || c.theirs)?.title || (c.mine || c.theirs)?.name || c.path;
      return h('section', { class: 'card' }, h('h3', {}, name), h('div', { class: 'muted' }, c.path),
        c.fields.map(f => {
          choices[f] = 'mine';
          const label = f === '__deleted__' ? 'Existence du fichier' : f === 'deleted' ? 'Suppression' : (CONFLICT_LABELS[f] || FIELD_LABELS[f] || f);
          const g = 'c' + Math.random().toString(36).slice(2);
          const opt = (val, txt, v) => h('label', { class: 'conf-opt' }, h('input', { type: 'radio', name: g, checked: val === 'mine', onchange: () => { choices[f] = val; } }), h('b', {}, txt), h('div', { class: 'val' }, v));
          return h('div', { class: 'conf-field' }, h('h4', {}, label),
            opt('mine', 'Ma version', f === '__deleted__' ? 'supprimé' : fmt(c.mine?.[f])),
            opt('theirs', `Version publiée${c.theirs?.updatedBy ? ` (${initialsFor(S.model, c.theirs.updatedBy, c.theirs.updatedByInitials)})` : ''}`, f === '__deleted__' ? 'conservé' : fmt(c.theirs?.[f])));
        }),
        h('div', { class: 'controls' }, btn('Appliquer ces choix', async () => { await S.engine.resolve(c.path, choices); toast('Conflit résolu', 'ok'); }, 'primary')));
    }) : h('div', { class: 'card' }, h('p', {}, 'Aucun conflit. 👍')));
}

// ===================== Administration =====================
function adminSections() {
  if (!canAdmin()) return null;
  const W = clone(ws());
  const save = async what => {
    const errs = validateWorkspace(W);
    if (errs.length) { toast(errs[0], 'err'); return; }
    S.markClean?.();
    await saveWorkspace(W, what); toast('Enregistré', 'ok');
  };

  // Programme
  const t = h('input', { class: 'field', value: W.title }), st = h('input', { class: 'field', value: W.subtitle || '' });
  const ft = h('textarea', { class: 'field', rows: 2, value: W.footer || '' });
  const adminSet = new Set((W.admins || []).map(a => a.toLowerCase()));
  const known = new Set(S.model.contributors.map(c => c.id.toLowerCase()));
  for (const a of [...adminSet]) if (!known.has(a)) adminSet.delete(a); // anciens identifiants (comptes) : ignorés
  const admins = h('div', { class: 'checks' },
    S.model.contributors.filter(c => !c.deleted).map(c => {
      const k = c.id.toLowerCase(), ok = adminEligible(c);
      if (!ok) adminSet.delete(k); // programme GitLab : profil non lié à un compte, non éligible
      return h('label', { class: 'chip-check' + (adminSet.has(k) ? ' on' : '') + (ok ? '' : ' off'), title: ok ? '' : 'Profil non lié à un compte GitLab : ne peut pas être administrateur' },
        h('input', { type: 'checkbox', checked: adminSet.has(k), disabled: !ok, onchange: e => { e.target.checked ? adminSet.add(k) : adminSet.delete(k); e.target.parentElement.classList.toggle('on', e.target.checked); } }),
        avatarEl(c.avatar), ' ', c.initials || '?', fullName(c) ? h('small', { class: 'muted' }, ` ${fullName(c)}`) : null,
        S.cfg?.provider === 'gitlab' ? h('small', { class: ok ? 'linked-acc' : 'muted' }, ok ? ` 🔗 ${accountLabel(c.account)}` : ' · non lié') : null,
        ok && S.cfg?.provider === 'gitlab' ? h('span', { class: 'role-badge', 'data-acc': String(c.account.id), hidden: true }) : null);
    }));
  // programme GitLab : rôle de chacun sur le projet (Owner = administrateur d'office), lu auprès de GitLab
  const owners = h('p', { class: 'hint owners-line', hidden: true });
  if (S.cfg?.provider === 'gitlab' && S.backend?.members) {
    gitlabMembers().then(ms => { if (!ms) return;
      const byId = new Map(ms.map(m => [String(m.id), m]));
      admins.querySelectorAll('.role-badge').forEach(b => {
        const m = byId.get(b.dataset.acc); if (!m || m.level < 40) return;
        b.hidden = false; b.className = 'role-badge ' + (m.level >= 50 ? 'owner' : 'maint');
        b.textContent = m.level >= 50 ? 'Owner' : 'Maintainer';
        b.title = m.level >= 50 ? 'Owner GitLab : administrateur d’office, coché ou non' : 'Maintainer GitLab : administrateur si aucun profil n’est coché';
      });
      const ow = ms.filter(m => m.level >= 50 && !m.bot);
      if (ow.length) { owners.hidden = false; owners.textContent = `Owners GitLab (administrateurs d’office, même sans profil lié) : ${ow.map(m => `${m.name} @${m.username}`).join(', ')}.`; }
    }).catch(() => {});
  }
  const linkSel = S.cfg?.provider === 'gitlab' ? select([
    { value: 'proposed', label: 'Proposée (recommandé)' },
    { value: 'required', label: 'Obligatoire' },
  ], W.accountLink === 'required' ? 'required' : 'proposed') : null;
  const secProg = h('section', { class: 'card zoned' }, zone(Z.adProgram), h('h3', {}, 'Programme'),
    field('Titre', t), field('Sous-titre', st), field('Pied de page', ft),
    field('Administrateurs du programme', h('div', {}, admins, owners), S.cfg?.provider === 'gitlab' ? 'Seuls les profils liés à un compte GitLab peuvent être administrateurs : le rôle suit le titulaire du compte, sur tout appareil, et ne peut pas être repris par quelqu’un d’autre. Les Owners GitLab sont toujours administrateurs ; si aucun profil n’est coché, les Maintainers le sont aussi.' : 'Cochez des contributeurs (profils, indépendants du compte du dépôt). Si aucun n’est coché, les droits du dépôt s’appliquent.'),
    linkSel ? field('Liaison des profils aux comptes GitLab', linkSel, 'Proposée : chacun peut lier son profil à son compte (reprise automatique sur tout appareil). Obligatoire : pas de contribution sans profil lié ; une connexion par jeton partagé passe en lecture seule.') : null,
    h('div', { class: 'controls' }, btn('Enregistrer', () => {
      Object.assign(W, { title: t.value.trim() || W.title, subtitle: st.value.trim(), footer: ft.value.trim(), admins: [...adminSet] });
      if (linkSel) W.accountLink = linkSel.value;
      save('informations générales');
    }, 'primary')));

  // Projets
  const newP = h('input', { class: 'field', placeholder: 'Nom du nouveau projet' });
  const autoCodes = projectCodes(S.model.projects.map(p => ({ ...p, code: '' })));
  const clean = fn => (...a) => { S.markClean?.(); return fn(...a); };
  const secProj = h('section', { class: 'card zoned' }, zone(Z.adProjects), h('h3', {}, 'Projets'),
    h('table', { class: 'form' }, h('tbody', {}, S.model.projects.map((p, i) => {
      const n = h('input', { class: 'field', value: p.name, 'aria-label': 'Nom du projet' });
      const code = h('input', { class: 'field code-input', value: p.code || '', maxlength: 5, placeholder: autoCodes.get(p.id), title: 'Code court (références des décisions)', 'aria-label': 'Code du projet' });
      const subtitle = h('input', { class: 'field', value: p.subtitle || '', placeholder: 'Sous-titre (vue comité), ex. la migration vers la solution cible', 'aria-label': 'Sous-titre du projet' });
      const changed = () => n.value.trim() !== p.name || code.value.trim().toUpperCase() !== (p.code || '') || subtitle.value.trim() !== (p.subtitle || '');
      return h('tr', {}, h('td', {}, h('div', { class: 'proj-fields' }, n, code, subtitle)), h('td', { class: 'right nowrap' },
        btn('↑', clean(() => moveProject(p, -1)), 'icon', { disabled: i === 0 }), btn('↓', clean(() => moveProject(p, 1)), 'icon', { disabled: i === S.model.projects.length - 1 }),
        btn('Enregistrer', clean(() => n.value.trim() && changed() && saveProject({ ...p, name: n.value.trim(), code: code.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), subtitle: subtitle.value.trim() }, 'nom, code ou sous-titre')), 'small'),
        btn(p.archived ? 'Réactiver' : 'Archiver', clean(() => saveProject({ ...p, archived: !p.archived }, p.archived ? 'réactivé' : 'archivé')), 'small')));
    }))),
    h('div', { class: 'row-inline' }, newP, btn('+ Ajouter', clean(async () => { if (newP.value.trim()) { await createProject(newP.value.trim()); toast('Projet créé', 'ok'); } }), 'primary')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: S.showArchived, onchange: e => { S.showArchived = e.target.checked; S.render(); } }), ' Afficher les projets archivés dans la navigation'));

  // Thèmes
  const themeRows = h('tbody');
  const drawThemes = () => themeRows.replaceChildren(...(W.themes || []).map((th, i) => {
    const used = S.model.items.filter(x => x.theme === th.key && !x.deleted).length;
    const lab = h('input', { class: 'field', value: th.label, oninput: e => { th.label = e.target.value; } });
    const code = h('input', { class: 'field code-input', value: th.code || '', maxlength: 4, placeholder: themeCode({ themes: [] }, th.key), title: 'Code à 4 lettres (références des décisions)',
      oninput: e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); th.code = e.target.value || undefined; } });
    return h('tr', {}, h('td', {}, h('code', {}, th.key)), h('td', {}, lab), h('td', {}, code), h('td', {}, `${used} élément(s)`),
      h('td', { class: 'right' }, btn('Retirer', () => { if (used && !confirm(`${used} élément(s) utilisent ce thème ; ils l’afficheront sous sa clé.`)) return; W.themes.splice(i, 1); drawThemes(); }, 'small danger')));
  }));
  drawThemes();
  const newT = h('input', { class: 'field', placeholder: 'Libellé du nouveau thème' });
  const secThemes = h('section', { class: 'card zoned' }, zone(Z.adThemes), h('h3', {}, 'Thèmes de regroupement'),
    h('table', { class: 'form' }, themeRows),
    h('div', { class: 'row-inline' }, newT, btn('+ Ajouter', () => {
      const l = newT.value.trim(); if (!l) return;
      W.themes = W.themes || [];
      let k = slugify(l); while (W.themes.some(x => x.key === k)) k += '-2';
      W.themes.push({ key: k, label: l }); newT.value = ''; drawThemes();
    })),
    h('div', { class: 'controls' }, btn('Enregistrer les thèmes', () => save('thèmes'), 'primary')));

  // Blocs et statuts
  const secBlocks = h('section', { class: 'card zoned' }, zone(Z.adBlocks), h('h3', {}, 'Blocs, champs et statuts'),
    h('p', { class: 'hint' }, 'Les clés sont fixes (elles sont stockées dans les fichiers) ; les libellés sont libres. Les indicateurs et couleurs reposent sur la catégorie du statut.'),
    W.blocks.map((b, bi) => {
      const lab = h('input', { class: 'field', value: b.label, oninput: e => { b.label = e.target.value; title.textContent = b.label || b.key; } });
      const desc = h('input', { class: 'field', value: b.description || '', oninput: e => { b.description = e.target.value; } });
      const flds = h('div', { class: 'checks' }, Object.entries(FIELD_LABELS).map(([k, l]) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: b.fields?.includes(k), onchange: e => { b.fields = (b.fields || []).filter(x => x !== k); if (e.target.checked) b.fields.push(k); } }), ' ' + l)));
      const stRows = h('tbody');
      const drawSt = () => stRows.replaceChildren(...(b.statuses || []).map((s, i) => h('tr', {},
        h('td', {}, h('code', {}, s.key)),
        h('td', {}, h('input', { class: 'field', value: s.label, oninput: e => { s.label = e.target.value; } })),
        h('td', {}, select(Object.entries(CATEGORIES).map(([v, l]) => ({ value: v, label: l })), s.category, { onchange: e => { s.category = e.target.value; } })),
        h('td', { class: 'right nowrap' },
          btn('↑', () => { if (i) { [b.statuses[i - 1], b.statuses[i]] = [b.statuses[i], b.statuses[i - 1]]; drawSt(); } }, 'icon'),
          btn('Retirer', () => {
            const used = S.model.items.filter(x => x.block === b.key && x.status === s.key && !x.deleted).length;
            if (used && !confirm(`${used} élément(s) ont ce statut ; il sera affiché comme inconnu.`)) return;
            b.statuses.splice(i, 1); drawSt();
          }, 'small danger')))));
      drawSt();
      const ns = h('input', { class: 'field', placeholder: 'Nouveau statut' });
      S.adminOpenBlocks = S.adminOpenBlocks || new Set(); // fermés par défaut
      const isOpen = S.adminOpenBlocks.has(b.key);
      const title = h('span', { class: 'ba-title' }, b.label || b.key);
      const body = h('div', { class: 'ba-body', hidden: !isOpen });
      const tog = h('button', { type: 'button', class: 'ba-toggle', 'aria-expanded': String(isOpen), title: isOpen ? 'Fermer' : 'Ouvrir' }, isOpen ? '−' : '+');
      const toggle = () => {
        const open = body.hidden; body.hidden = !open;
        tog.textContent = open ? '−' : '+'; tog.setAttribute('aria-expanded', String(open)); tog.title = open ? 'Fermer' : 'Ouvrir';
        open ? S.adminOpenBlocks.add(b.key) : S.adminOpenBlocks.delete(b.key);
      };
      tog.addEventListener('click', toggle);
      const headRow = h('div', { class: 'ba-head', onclick: e => { if (e.target !== tog) toggle(); } }, tog, title, h('code', {}, b.key),
        h('small', { class: 'muted' }, `${(b.statuses || []).length} statut(s) · ${(b.fields || []).length} champ(s)`));
      body.append(
        h('div', { class: 'row2' }, field('Libellé', lab), field('Description', desc)),
        field('Champs', flds), h('table', { class: 'form' }, stRows),
        h('div', { class: 'row-inline' }, ns, btn('+ Statut', () => {
          const l = ns.value.trim(); if (!l) return;
          b.statuses = b.statuses || [];
          let k = slugify(l); while (b.statuses.some(x => x.key === k)) k += '-2';
          b.statuses.push({ key: k, label: l, category: 'todo' }); ns.value = ''; drawSt();
        })));
      return h('div', { class: `blockadmin ba-${['precision', 'decision', 'action', 'risque'].includes(b.key) ? b.key : 'c' + (bi % 6)}` }, headRow, body);
    }),
    h('div', { class: 'controls' }, btn('Enregistrer les blocs', () => save('blocs et statuts'), 'primary')));

  const secData = h('section', { class: 'card zoned' }, zone(Z.adImport), h('h3', {}, 'Import'),
    h('p', {}, 'Reprendre les données d’un tableau de pilotage HTML autonome (ou de son export JSON).'),
    btn('Importer un tableau existant…', () => legacyImportDialog(), 'primary'));

  return { programme: secProg, projets: secProj, themes: secThemes, blocs: secBlocks, import: secData, fusion: mergeSection() };
}

// ---------- fusion de profils ----------
function mergeSection() {
  const st = S.mergeForm || (S.mergeForm = { from: '', to: '', fromIni: '', toIni: '', start: '', end: '' });
  const live = () => S.model.contributors.filter(c => !c.deleted);
  const nContrib = id => S.model.items.filter(i => !i.deleted && [i.createdBy, i.updatedBy].some(v => String(v || '').toLowerCase() === id.toLowerCase())).length;
  const picker = (which, title) => {
    const input = h('input', { class: 'field initials-input', maxlength: 3, value: st[which + 'Ini'], placeholder: 'AB', 'aria-label': title });
    const list = h('div', { class: 'merge-list' });
    const draw = () => {
      const v = input.value.toUpperCase().replace(/[^A-Z]/g, '');
      input.value = v; st[which + 'Ini'] = v;
      const m = v ? live().filter(c => (c.initials || '').startsWith(v)) : [];
      const nOrph = which === 'from' && v.length >= 2 ? orphanSignatures(v) : 0;
      const opts = [...m.map(c => c.id), ...(nOrph ? ['ini:' + v] : [])];
      if (opts.length === 1) st[which] = opts[0]; else if (!opts.includes(st[which])) st[which] = '';
      const orphOpt = nOrph ? h('label', { class: 'merge-opt' + (st[which] === 'ini:' + v ? ' on' : '') },
        h('input', { type: 'radio', name: 'm-' + which, checked: st[which] === 'ini:' + v, onchange: () => { st[which] = 'ini:' + v; draw(); } }),
        initialsBadge('', v), ' ', h('i', {}, 'Initiales sans profil actif'), h('small', { class: 'muted' }, ` · ${nOrph} signature(s) (créations ou modifications)`)) : null;
      list.replaceChildren(...(v ? (opts.length ? [...m.map(c => h('label', { class: 'merge-opt' + (st[which] === c.id ? ' on' : '') },
        h('input', { type: 'radio', name: 'm-' + which, checked: st[which] === c.id, onchange: () => { st[which] = c.id; draw(); } }),
        initialsBadge(c.id, c.initials), ' ', fullName(c) || 'sans nom', h('small', { class: 'muted' }, ` · ${nContrib(c.id)} élément(s) · depuis le ${frDate((c.firstSeen || '').slice(0, 10))}`))), orphOpt].filter(Boolean) : [h('p', { class: 'muted' }, 'Aucun profil ni aucune signature avec ces initiales.')]) : []));
      result.replaceChildren();
    };
    input.addEventListener('input', draw);
    setTimeout(draw, 0);
    return field(title, h('div', {}, input, list));
  };
  const start = h('input', { class: 'field', type: 'date', value: st.start, oninput: e => { st.start = e.target.value; result.replaceChildren(); } });
  const end = h('input', { class: 'field', type: 'date', value: st.end, oninput: e => { st.end = e.target.value; result.replaceChildren(); } });
  const result = h('div', { class: 'merge-result' });
  const preview = () => {
    try {
      const p = planMerge({ fromId: st.from, toId: st.to, start: st.start, end: st.end });
      const from = st.from.startsWith('ini:') ? { initials: st.from.slice(4) } : S.model.contributorById.get(st.from.toLowerCase()), to = S.model.contributorById.get(st.to.toLowerCase());
      result.replaceChildren(h('div', { class: 'merge-plan' },
        h('p', {}, h('b', {}, `${from.initials} → ${to.initials}`), ` : ${p.created} création(s), ${p.updated} dernière(s) modification(s)${p.historic ? ` et ${p.historic} signature(s) historique(s) par les seules initiales ${from.initials}` : ''} réattribuées ; ${p.files} fichier(s) modifié(s).`),
        h('p', { class: 'muted' }, 'Sont parcourus tous les éléments des projets, l’annuaire, les comités, les projets et le programme : créations et dernières modifications datées dans la période, signées par l’identifiant du profil ou par ses seules initiales (signatures historiques). L’historique Git, lui, n’est pas réécrit.'),
        h('p', { class: 'muted' }, p.full ? `Sans période : le profil ${from.initials} sera clos et ses appareils basculeront automatiquement sur ${to.initials} ; ses liens d’annuaire et son éventuel rôle d’administrateur sont transférés.`
          : st.from.startsWith('ini:') ? `Initiales sans profil actif : toutes les signatures ${from.initials} de la période (${st.start ? frDate(st.start) : 'origine'} → ${st.end ? frDate(st.end) : 'aujourd’hui'}) passent à ${to.initials}.`
          : `Période limitée (${st.start ? frDate(st.start) : 'origine'} → ${st.end ? frDate(st.end) : 'aujourd’hui'}) : le profil ${from.initials} est conservé.`),
        h('div', { class: 'controls left' }, btn(`Fusionner ${from.initials} dans ${to.initials}`, async () => {
          if (!await confirmDialog('Fusionner les profils ?', `${p.files} fichier(s) seront modifiés en un seul enregistrement. L’historique Git conserve l’état antérieur.`, 'Fusionner')) return;
          const done = await mergeContributors({ fromId: st.from, toId: st.to, start: st.start, end: st.end });
          S.mergeForm = null;
          toast(`Fusion effectuée : ${done.files} fichier(s) mis à jour`, 'ok');
        }, 'primary'))));
    } catch (e) { result.replaceChildren(h('p', { class: 'dlg-error' }, e.message)); }
  };
  return h('section', { class: 'card zoned' }, zone(Z.adMerge), h('h3', {}, 'Fusion de profils'),
    h('p', { class: 'hint' }, 'En cas d’erreur (une même personne avec deux profils), réattribue les contributions d’un profil à un autre. Saisissez les initiales puis choisissez le profil si plusieurs correspondent.'),
    h('div', { class: 'row2' }, picker('from', 'Profil à fusionner (source)'), picker('to', 'Profil conservé (cible)')),
    h('div', { class: 'row2' }, field('Date de début (facultative)', start, 'Sans date : depuis l’origine.'), field('Date de fin (facultative)', end, 'Sans date : sans limite.')),
    h('div', { class: 'controls left' }, btn('Aperçu de la fusion', preview)),
    result);
}

// ---------- licences : composants utilisés et licences (source : licenses.json, contrôlé par npm run check) ----------
export function licensesPanel() {
  const box = h('div', { class: 'licenses' }, h('p', { class: 'muted' }, 'Chargement…'));
  fetch('licenses.json', { cache: 'no-cache' }).then(r => r.json()).then(L => {
    const allowed = new Set(L.policy.allowed);
    const ok = L.components.every(c => c.license === '—' || allowed.has(c.license));
    const shipped = L.components.filter(c => c.distributed && c.license !== '—');
    const link = (url, text) => (url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, text) : text);
    box.replaceChildren(
      h('p', { class: 'lic-verdict ' + (ok ? 'ok' : 'bad') }, ok
        ? `✓ Tout est open source et non contaminant : ${shipped.length ? shipped.length + ' composant(s) tiers embarqué(s)' : 'aucune bibliothèque tierce embarquée'} ; outils de publication et de développement sous licences permissives.`
        : '⚠ Un composant n’est pas sous une licence permissive admise : voir le tableau.'),
      h('p', { class: 'hint' }, L.policy.rule),
      h('h4', {}, 'ProjectSync'),
      h('p', {}, L.project.scope, ' ', L.project.license ? h('b', {}, `Licence : ${L.project.license}.`) : h('b', {}, 'Licence du projet : non encore déclarée (aucun fichier LICENSE).')),
      h('h4', {}, 'Composants utilisés'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'lic-table' },
        h('thead', {}, h('tr', {}, ['Composant', 'Usage', 'Version', 'Licence', 'Titulaire', 'Distribué'].map(t => h('th', {}, t)))),
        h('tbody', {}, L.components.map(c => h('tr', {},
          h('td', {}, h('b', {}, c.name), c.note ? h('div', { class: 'muted small' }, c.note) : null),
          h('td', {}, c.use), h('td', {}, c.version),
          h('td', {}, c.license === '—' ? '—' : h('span', { class: 'lic-tag ' + (allowed.has(c.license) ? 'ok' : 'bad') }, link(c.url, c.license))),
          h('td', {}, c.holder), h('td', {}, c.distributed ? 'oui' : 'non')))))),
      h('h4', {}, 'Services en ligne utilisés'),
      h('p', { class: 'hint' }, 'Aucun code de ces services n’est intégré : ils sont appelés à l’usage et relèvent de leurs conditions d’utilisation.'),
      h('ul', {}, L.services.map(s => h('li', {}, h('b', {}, s.name), ` — ${s.use} · `, link(s.terms, 'conditions')))),
      h('p', { class: 'muted small' }, `Licences admises : ${L.policy.allowed.join(', ')}. Refusées : ${L.policy.forbidden.join(', ')}. Inventaire mis à jour le ${frDate(L.updated)}.`));
  }).catch(e => box.replaceChildren(h('p', { class: 'dlg-error' }, `Inventaire des licences illisible : ${e.message}`)));
  return box;
}

// ---------- protection de la branche (bouclier vert / rouge) ----------
const SHIELD = {
  ok: { mark: 'M8 12.5l2.7 2.7L16 9.8', text: 'protégée', title: 'Branche protégée : l’écriture est réservée aux personnes autorisées par le gestionnaire du dépôt' },
  bad: { mark: 'M9 9l6 6M15 9l-6 6', text: 'non protégée', title: 'Branche non protégée : toute personne ayant le droit d’écriture sur le dépôt peut y écrire' },
  unk: { mark: 'M12 8v5M12 16.2v.1', text: 'protection inconnue', title: 'Protection non vérifiable avec ces accès (droits insuffisants ou hors ligne)' },
};
function branchShield() {
  const el = h('span', { class: 'shield unk', title: 'Vérification de la protection…' });
  const paint = k => {
    const d = SHIELD[k];
    el.className = `shield ${k}`; el.title = d.title;
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="M12 2 4 5.2v6.1c0 5 3.4 9.4 8 10.7 4.6-1.3 8-5.7 8-10.7V5.2L12 2z"/><path class="m" d="${d.mark}"/></svg><span>${d.text}</span>`;
  };
  S.branchProtected === true ? paint('ok') : S.branchProtected === false ? paint('bad') : paint('unk');
  if (S.backend?.branchProtected && S.branchProtectedKey !== currentKey()) {
    S.backend.branchProtected().then(v => { S.branchProtected = v; S.branchProtectedKey = currentKey(); paint(v ? 'ok' : 'bad'); })
      .catch(() => { S.branchProtected = null; paint('unk'); });
  }
  return el;
}

// ---------- programmes de l'appareil ----------
const fmtSize = b => (!b ? '—' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

/** Passe à un autre programme : envoi des modifications en attente si possible, puis rechargement complet. */
export async function switchProgram(key) {
  if (key === currentKey()) return;
  try { if (S.engine?.pendingCount && navigator.onLine) await Promise.race([S.engine.sync(), new Promise(r => setTimeout(r, 8000))]); } catch { /* conservées */ }
  const cur = getProgram(currentKey());
  S.engine?.dispose();
  if (cur && cur.cfg?.cache === false) await purgeProgramData(cur.key);
  setCurrent(key);
  history.replaceState(null, '', location.pathname);
  location.replace(location.pathname);
}

export function addProgram() { S.addingProgram = true; S.setupDraft = null; S.render(); window.scrollTo(0, 0); }

function programRows({ manage = false } = {}) {
  const cur = currentKey();
  return listPrograms().map(e => {
    const isCur = e.key === cur;
    const offline = e.cfg?.cache !== false;
    const meta = h('small', { class: 'muted' }, programLabel(e), h('br'),
      isCur ? 'ouvert' : `utilisé ${e.lastUsed ? 'le ' + frDateTime(e.lastUsed) : 'jamais'}`,
      ' · ', offline ? (e.size ? `hors ligne · ${fmtSize(e.size)}` : 'hors ligne · à recharger') : 'en ligne seulement');
    const open = h('button', { type: 'button', class: 'prog-open' + (isCur ? ' current' : ''), disabled: isCur, onclick: () => switchProgram(e.key) },
      h('b', {}, e.title || `${e.cfg?.owner}/${e.cfg?.repo}`), isCur ? h('span', { class: 'prog-cur' }, ' ✓') : null, h('br'), meta);
    if (!manage) return h('li', { class: 'prog-row' }, open);
    const keep = h('input', { type: 'checkbox', checked: offline, onchange: async ev => {
      const cfg = programConfig(e.key); cfg.cache = ev.target.checked; saveProgram(cfg, { makeCurrent: false });
      if (!ev.target.checked && !isCur) await purgeProgramData(e.key);
      toast(ev.target.checked ? 'Données gardées hors ligne' : 'Données non gardées : effacées en quittant le programme', 'ok'); S.render();
    } });
    return h('li', { class: 'prog-row' }, open, h('div', { class: 'controls left' },
      h('label', { class: 'check small' }, keep, ' Garder hors ligne'),
      !isCur && e.size ? btn('Vider les données locales', async () => {
        toast(await purgeProgramData(e.key) ? 'Données locales effacées (rechargées à la prochaine ouverture)' : 'Des modifications de ce programme ne sont pas encore envoyées : ouvrez-le pour les envoyer d’abord', 'info'); S.render();
      }, 'small') : null,
      btn('Oublier', async () => {
        if (!await confirmDialog('Oublier ce programme sur cet appareil ?', `${e.title || programLabel(e)} : lien, accès et données locales seront effacés de cet appareil (rien n’est supprimé dans le dépôt).${isCur && S.engine?.pendingCount ? ` ${S.engine.pendingCount} modification(s) non envoyée(s) seront perdues.` : ''}`, 'Oublier')) return;
        if (isCur) S.engine?.dispose();
        await forgetProgram(e.key);
        const next = listPrograms()[0];
        if (next) setCurrent(next.key);
        location.replace(location.pathname);
      }, 'small danger')));
  });
}

/** Choix du programme (clic sur le titre de l'en-tête). */
export function programsDialog() {
  dialog({ title: 'Programmes', body: [
    h('ul', { class: 'prog-list' }, programRows()),
    h('p', { class: 'hint' }, 'Chaque programme est cloisonné : la bascule recharge l’application, rien n’est partagé entre programmes. Pour en ajouter un : Réglages › Programmes.'),
  ], actions: [
    { label: 'Gérer les programmes…', value: 'manage' }, { label: 'Fermer', value: null, cls: 'primary' },
  ] }).then(v => { if (v === 'manage') { S.settingsTab = 'programmes'; S.settingsMenuOpen = false; go('settings'); } });
}

function programsSection() {
  const lim = select(CACHE_LIMITS_MB.map(v => ({ value: String(v), label: `${v} Mo` })), String(cacheLimitMB()));
  lim.addEventListener('change', async () => {
    setCacheLimitMB(Number(lim.value));
    const ev = await enforceCacheLimit();
    toast(ev.length ? `Limite appliquée : ${ev.length} programme(s) vidé(s)` : 'Limite enregistrée', 'ok'); S.render();
  });
  const used = listPrograms().reduce((n, e) => n + (e.size || 0), 0);
  return h('section', { class: 'card zoned' }, zone(Z.sePrograms), h('h3', {}, 'Programmes de cet appareil'),
    h('ul', { class: 'prog-list' }, programRows({ manage: true })),
    h('div', { class: 'controls left' }, btn('+ Ajouter un programme', () => addProgram(), 'primary')),
    h('h4', {}, 'Place réservée aux données hors ligne'),
    field('Limite', lim, `Utilisé : ${fmtSize(used)}. Au-delà, les données des programmes utilisés il y a le plus longtemps sont effacées en premier (jamais celles du programme ouvert, ni des modifications non envoyées) ; elles sont rechargées à la prochaine ouverture.`));
}

// ===================== Réglages (personnel + administration du programme) =====================
const SETTINGS_MENU = [
  { group: 'Personnel', items: [
    { key: 'profil', icon: '👤', label: 'Mon profil' },
    { key: 'programmes', icon: '🗂', label: 'Programmes' },
    { key: 'connexion', icon: '🔗', label: 'Connexion' },
    { key: 'synchro', icon: '⟳', label: 'Synchronisation' },
    { key: 'exports', icon: '⬇', label: 'Exports' },
    { key: 'app', icon: 'ℹ', label: 'Application' },
    { key: 'licences', icon: '⚖', label: 'Licences' },
  ] },
  { group: 'Administration du programme', admin: true, items: [
    { key: 'programme', icon: '🏛', label: 'Programme' },
    { key: 'projets', icon: '📁', label: 'Projets' },
    { key: 'themes', icon: '🏷', label: 'Thèmes' },
    { key: 'blocs', icon: '🧱', label: 'Blocs et statuts' },
    { key: 'import', icon: '📥', label: 'Import' },
    { key: 'fusion', icon: '🔀', label: 'Fusion de profils' },
  ] },
];
export const ADMIN_TABS = new Set(SETTINGS_MENU[1].items.map(i => i.key));

/** Ouvre les réglages sur une rubrique donnée. */
export function openSettings(tab) { S.settingsTab = tab; S.settingsMenuOpen = false; go('settings'); }

function userSections() {
  const e = S.engine, st = e.status;
  const pend = [...e.pending.values()];
  const link = inviteLink();
  const section = (code, title, ...kids) => h('section', { class: 'card zoned' }, zone(code), h('h3', {}, title), ...kids);
  return {
    programmes: programsSection(),
    licences: h('section', { class: 'card zoned' }, zone(Z.seLicenses), h('h3', {}, 'Licences'), licensesPanel()),
    profil: section(Z.seProfile, 'Mon profil',
      h('div', { class: 'profile-row' },
        paint(h('span', { class: 'ini big' }, avatarEl(myAvatar(), 'big'), h('b', {}, myInitials() || '··')), myColor()),
        h('dl', { class: 'kv' },
          (myIdentity().firstName || myIdentity().lastName) ? [h('dt', {}, 'Nom'), h('dd', {}, `${myIdentity().firstName} ${myIdentity().lastName}`.trim())] : null,
          myIdentity().email ? [h('dt', {}, 'Courriel'), h('dd', {}, myIdentity().email)] : null,
          h('dt', {}, 'Droits'), h('dd', {}, canAdmin() ? 'Administrateur' : canEdit() ? 'Contributeur' : 'Lecture seule'))),
      h('p', { class: 'hint' }, 'Vos initiales et votre avatar accompagnent chacune de vos contributions.'),
      h('div', { class: 'controls left' }, btn('Modifier mon profil', () => profileDialog(), 'primary'))),
    connexion: section(Z.seConnection, 'Connexion au programme',
      h('dl', { class: 'kv' },
        h('dt', {}, 'Dépôt'), h('dd', {}, S.backend.webUrl?.() ? h('a', { href: S.backend.webUrl(), target: '_blank', rel: 'noopener' }, S.backend.label) : S.backend.label),
        S.cfg?.provider === 'gitlab' ? [h('dt', {}, 'Instance'), h('dd', {}, hostOf(S.cfg.host)),
          h('dt', {}, 'Connexion'), h('dd', {}, S.cfg.auth === 'oauth' ? `compte GitLab ${S.user?.login ? '@' + S.user.login : ''}` : (S.user?.personal ? `jeton personnel ${S.user?.login ? '@' + S.user.login : ''}` : 'jeton partagé (compte technique)')),
          h('dt', {}, 'Profil'), h('dd', {}, myProfileLinked() ? `lié à ${accountLabel(myAccount())}` : (myAccount() ? 'non lié au compte' : '—'))] : null,
        normDir(S.cfg?.dir) ? [h('dt', {}, 'Répertoire'), h('dd', {}, normDir(S.cfg.dir))] : null,
        h('dt', {}, 'Branche'), h('dd', {}, S.cfg?.branch || 'main', branchShield())),
      link ? field(S.cfg?.provider === 'gitlab' ? 'Lien d’invitation (préremplit l’instance, le projet et l’ID d’application ; jamais de jeton)' : 'Lien d’invitation (préremplit le dépôt, la branche et le répertoire ; jamais de jeton)', h('input', { class: 'field', readOnly: true, value: link, onfocus: ev => ev.target.select() })) : null,
      h('div', { class: 'controls left' },
        S.cfg.auth === 'oauth' ? btn('Se reconnecter avec GitLab', () => startGitLabLogin(S.cfg)) : btn('Changer de jeton', () => changeToken()),
        myAccount() && !myProfileLinked() && !profileForAccount(myAccount()) && myInitials() ? btn('Lier mon profil à mon compte GitLab', async () => { try { const v = await linkMyAccount(); toast(`Profil ${v} lié`, 'ok'); S.render(); } catch (e) { toast(e.message, 'err'); } }) : null,
        btn('Se déconnecter de ce programme', async () => {
          const warn = e.pendingCount ? `${e.pendingCount} modification(s) non publiée(s) seront perdues. ` : '';
          if (await confirmDialog('Se déconnecter de ce programme ?', `${warn}Le lien, les accès et les données locales de ce programme seront effacés de cet appareil. Les autres programmes ne sont pas touchés.`, 'Se déconnecter')) {
            await disconnect({ wipe: true });
            const next = listPrograms()[0]; if (next) setCurrent(next.key);
            location.replace(location.pathname);
          }
        }, 'danger'))),
    synchro: section(Z.sePending, 'Synchronisation',
      h('dl', { class: 'kv' },
        h('dt', {}, 'Dernière synchro'), h('dd', {}, st.lastSync ? frDateTime(st.lastSync) : 'jamais'),
        h('dt', {}, 'Version publiée'), h('dd', {}, e.head ? e.head.slice(0, 7) : '—'),
        h('dt', {}, 'En attente d’envoi'), h('dd', {}, String(pend.length)),
        h('dt', {}, 'Conflits'), h('dd', {}, e.conflictCount ? h('button', { class: 'jump', type: 'button', onclick: () => go('conflicts') }, `${e.conflictCount} à arbitrer`) : '0')),
      st.error ? h('p', { class: 'dlg-error' }, st.error) : null,
      st.problems?.length ? h('ul', { class: 'dlg-error' }, st.problems.map(p => h('li', {}, p))) : null,
      h('div', { class: 'controls left' },
        btn('Synchroniser maintenant', () => e.sync().then(() => toast('À jour', 'ok')).catch(er => toast(er.message, 'err')), 'primary'),
        btn('Recharger depuis le dépôt', () => e.resetCache().then(() => toast('Rechargé', 'ok')).catch(er => toast(er.message, 'err')))),
      h('h4', {}, `Modifications en attente d’envoi (${pend.length})`),
      pend.length ? h('ul', { class: 'xlist' }, pend.map(p => h('li', {}, (p.labels || []).join(' ; ') || p.path, ' ',
        btn('Annuler', async () => { if (await confirmDialog('Annuler cette modification locale ?', 'Elle n’a pas encore été publiée et sera perdue.', 'Annuler la modification')) e.discardPending(p.path); }, 'small')))) : h('p', { class: 'muted' }, 'Rien en attente.')),
    exports: section(Z.seExports, 'Exports',
      h('div', { class: 'export-grid' },
        exportCard('🗂', 'Instantané HTML', 'Page autonome en lecture seule, consultable hors ligne.', () => download(`${slugify(ws()?.title || 'programme')}-${todayISO()}.html`, exportHtmlSnapshot(S.model), 'text/html;charset=utf-8')),
        exportCard('📊', 'CSV des éléments', 'Pour Excel (séparateur point-virgule).', () => download(`${slugify(ws()?.title || 'programme')}-${todayISO()}.csv`, exportCsv(S.model), 'text/csv;charset=utf-8')),
        exportCard('🧾', 'JSON complet', 'Sauvegarde de tous les fichiers du programme.', () => download(`${slugify(ws()?.title || 'programme')}-${todayISO()}.json`, exportJson(S.engine.files()), 'application/json')),
        exportCard('🖨', 'Imprimer / PDF', 'Imprime la vue affichée.', () => window.print()))),
    app: section(Z.seApp, 'Application',
      h('dl', { class: 'kv' },
        h('dt', {}, 'Version'), h('dd', {}, `ProjectSync ${APP_VERSION}`),
        h('dt', {}, 'Installation'), h('dd', {}, matchMedia('(display-mode: standalone)').matches ? 'installée' : 'dans le navigateur')),
      h('div', { class: 'controls left' },
        btn('Vérifier les mises à jour', () => document.querySelector('.verbtn')?.click()),
        S.installPrompt ? btn('Installer l’application', async () => { S.installPrompt.prompt(); await S.installPrompt.userChoice; S.installPrompt = null; S.render(); }, 'primary') : null),
      S.installPrompt ? null : h('p', { class: 'hint' }, 'Pour installer : menu du navigateur › « Installer l’application » / « Ajouter à l’écran d’accueil ».'),
      h('p', { class: 'hint' }, 'Repères de zones : bouton ⌗ de l’en-tête ou Alt+Z. Navigation abrégée : double-clic sur la barre de navigation.')),
  };
}

function exportCard(icon, title, text, onClick) {
  return h('button', { type: 'button', class: 'export-card', onclick: onClick }, h('span', { class: 'exp-ico', 'aria-hidden': 'true' }, icon),
    h('span', {}, h('b', {}, title), h('br'), h('small', { class: 'muted' }, text)));
}

export function viewSettings() {
  const admin = adminSections();
  const menu = SETTINGS_MENU.filter(g => !g.admin || admin);
  let tab = S.settingsTab || 'profil';
  if (!menu.some(g => g.items.some(i => i.key === tab))) tab = 'profil';
  const sections = { ...userSections(), ...(admin || {}) };
  const current = menu.flatMap(g => g.items).find(i => i.key === tab);
  // sur mobile : soit le menu, soit la rubrique (avec retour au menu d'un clic)
  const menuOpen = S.settingsMenuOpen !== false;
  const group = menu.find(g => g.items.some(i => i.key === tab));
  return h('div', { class: 'shell' },
    h('div', { class: 'head' }, h('h2', {}, 'Réglages'), h('span', { class: 'muted' }, admin ? 'Personnel et administration du programme' : 'Personnel')),
    h('div', { class: 'settings ' + (menuOpen ? 'menu-open' : 'rubric-open') },
      h('nav', { class: 'subnav zoned', 'aria-label': 'Rubriques des réglages' }, zone(Z.seMenu),
        menu.map(g => h('div', { class: 'subgroup' }, h('div', { class: 'subgroup-title' }, g.group),
          g.items.map(i => h('button', { type: 'button', class: 'subitem' + (i.key === tab ? ' active' : ''), 'aria-current': i.key === tab ? 'page' : null,
            onclick: () => { S.settingsTab = i.key; S.settingsMenuOpen = false; S.markClean?.(); S.render(); window.scrollTo(0, 0); } }, h('span', { class: 'sub-ico', 'aria-hidden': 'true' }, i.icon), i.label))))),
      h('div', { class: 'settings-body', 'aria-label': current.label },
        h('nav', { class: 'crumb', 'aria-label': 'Fil d’Ariane' },
          h('button', { type: 'button', class: 'crumb-back', onclick: () => { S.settingsMenuOpen = true; S.markClean?.(); S.render(); window.scrollTo(0, 0); } }, '‹ Réglages'),
          h('span', { class: 'muted' }, ` › ${group?.group || ''} › `), h('b', {}, current.label)),
        sections[tab])));
}

async function changeToken() {
  const tok = h('input', { class: 'field', type: 'password', autocomplete: 'off' });
  const ok = await dialog({
    title: S.cfg?.provider === 'gitlab' ? 'Nouveau jeton GitLab' : 'Nouveau jeton GitHub', body: [field(S.cfg?.provider === 'gitlab' ? 'Jeton d’accès (portée « api »)' : 'Jeton d’accès personnel (fine-grained)', tok)],
    actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', submit: true, cls: 'primary' }],
    onSubmit: async () => {
      const cfg = { ...S.cfg, token: tok.value.trim(), ...(S.cfg.provider === 'gitlab' ? { auth: 'token', oauth: undefined } : {}) };
      const probed = await probe(makeBackend(cfg));
      saveConfig(cfg);
      await connect(cfg, { probed });
      return true;
    },
  });
  if (ok) { toast('Jeton mis à jour', 'ok'); S.render(); }
}
