// Point d'entrée : en-tête, navigation, aiguillage des vues, service worker, synchronisation périodique.
import { h, btn, toast, dialog } from './dom.js';
import {
  S, loadConfig, connect, go, canEdit, canAdmin, ws, myInitials, myAvatar, myId, myColor, setMyInitials, focusItem, adoptProfile,
  saveConfig, probe, makeBackend, myAccount, accountLinkMode, profileForAccount, sameAccount, linkMyAccount, accountLabel, forgetLocalProfile, linkProposalDismissed, dismissLinkProposal, attachPersonToMyProfile,
} from './state.js';
import { finishGitLabLogin, startGitLabLogin } from './oauth.js';
import { migrateLegacy, listPrograms, currentKey, setCurrent, getProgram, purgeUncached, purgeProgramData, dbName } from './programs.js';
import { inviteTarget, programsDialog } from './views.js';
import { profileDialog, avatarEl, paint, itemView } from './dialogs.js';
import { Z, zone } from './zones.js';
import { viewShow } from './show.js';
import {
  viewSetup, viewInit, viewOverview, viewProject, viewCommittees, viewCommittee, viewPeople, viewConflicts, viewSettings, ADMIN_TABS,
} from './views.js';
import { validateWorkspace, contributor } from './model.js';
import { frDateTime, abbreviate } from './util.js';
import { APP_VERSION } from './version.js';
import { checkForUpdate, silentCheck, compareVersions } from './update.js';

const root = document.getElementById('app');
const POLL_MS = 45000;
let adminDirty = false;
let staleWhileEditing = false;

function header() {
  const W = ws();
  return h('header', { class: 'top' }, zone(Z.header),
    h('div', { class: 'brand' },
      h('button', { type: 'button', class: 'logo', title: 'Vue d’ensemble', onclick: () => S.engine && go('overview') }, h('img', { src: './icons/favicon.svg', alt: 'ProjectSync', width: 48, height: 48 })),
      h('div', { class: 'brand-txt' }, h('p', { class: 'brand-sub' }, W?.subtitle || 'Pilotage de programmes synchronisé par Git'), h('h1', {}, S.addingProgram ? 'Ajouter un programme' : (W?.title || 'ProjectSync')))),
    h('div', { class: 'topright' },
      h('button', { type: 'button', class: 'zbtn' + (zonesOn() ? ' on' : ''), 'aria-pressed': String(zonesOn()), title: 'Afficher / masquer les repères de zones (Alt+Z)', onclick: toggleZones }, '⌗'),
      versionButton(),
      S.engine ? h('button', { id: 'syncpill', class: 'pill', type: 'button', onclick: () => go('settings') }) : null,
      S.engine ? paint(h('button', { type: 'button', class: 'ini me' + (myAvatar() ? ' has-av' : ''), title: 'Mon profil de contributeur', onclick: () => profileDialog() },
        avatarEl(myAvatar()), h('b', {}, myInitials() || '··')), myColor()) : null));
}

function versionButton() {
  const newer = S.remoteVersion && compareVersions(S.remoteVersion, APP_VERSION) > 0;
  return h('button', {
    type: 'button', class: 'verbtn' + (newer ? ' newer' : ''),
    title: newer ? `Version ${S.remoteVersion} disponible : cliquer pour voir les changements et mettre à jour` : 'Vérifier si une nouvelle version est disponible',
    onclick: () => checkForUpdate(S),
  }, `v${APP_VERSION}`, newer ? h('span', { class: 'dot' }, ' ● mise à jour') : null);
}

// ---------- Navigation abrégée (BA2) : mots à majuscule réduits à leur initiale ----------
const NAV_SHORT_KEY = 'projectsync:navShort';
const narrow = () => matchMedia('(max-width: 820px)').matches;
function navShort() {
  const v = localStorage.getItem(NAV_SHORT_KEY);
  return v === 'on' ? true : v === 'off' ? false : narrow();
}
const navLabel = l => (navShort() ? abbreviate(l) : l);
let lastNavTap = 0;
document.addEventListener('click', e => {
  if (!e.target.closest || !e.target.closest('nav.tabs')) return;
  const now = Date.now();
  if (now - lastNavTap < 400) {
    lastNavTap = 0;
    localStorage.setItem(NAV_SHORT_KEY, navShort() ? 'off' : 'on');
    render();
    toast(navShort() ? 'Navigation abrégée (double-clic pour revenir)' : 'Navigation complète (double-clic pour abréger)');
  } else lastNavTap = now;
}, true);

// ---------- Repères de zones affichés à la demande ----------
const ZONES_KEY = 'projectsync:showZones';
const zonesOn = () => localStorage.getItem(ZONES_KEY) === 'on';
function applyZones() { document.body.classList.toggle('show-zones', zonesOn()); }
function toggleZones() {
  localStorage.setItem(ZONES_KEY, zonesOn() ? 'off' : 'on');
  applyZones(); render();
  toast(zonesOn() ? 'Repères de zones affichés' : 'Repères de zones masqués');
}
document.addEventListener('keydown', e => { if (e.altKey && (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ')) { e.preventDefault(); toggleZones(); } });

function nav() {
  const W = ws();
  if (!S.engine || !W) return null;
  const v = S.view;
  // « Tout » n'est jamais abrégé (pas d'élision) ; les autres fonctions suivent la règle des initiales
  const tab = (label, active, onclick, cls = '') => h('button', { type: 'button', class: 'tab ' + cls + (active ? ' active' : ''), title: label, onclick }, label === '◫ Tout' ? label : navLabel(label));
  const projects = S.model.projects.filter(p => !p.archived || S.showArchived);
  const nConf = S.engine.conflictCount;
  // ligne(s) du fonctionnement générique, puis ligne(s) des projets
  return h('nav', { class: 'tabs' }, zone(Z.nav),
    h('div', { class: 'navrow generic', role: 'group', 'aria-label': 'Fonctions' },
      tab('◫ Tout', v.name === 'overview', () => go('overview'), 'aux home'),
      tab('🗓 Comités', v.name === 'committees' || v.name === 'committee', () => go('committees'), 'aux'),
      tab('👥 Annuaire', v.name === 'people', () => go('people'), 'aux'),
      nConf ? tab(`⚠ Conflits (${nConf})`, v.name === 'conflicts', () => go('conflicts'), 'aux warn') : null,
      settingsTab(v),
      listPrograms().length > 1 ? tab('🗂 Programmes', false, () => programsDialog(), 'aux prog-tab') : null),
    projects.length ? h('div', { class: 'navrow projects', role: 'group', 'aria-label': 'Projets' },
      projects.map(p => {
        const items = S.model.items.filter(i => i.projectId === p.id && !i.deleted);
        return h('button', { type: 'button', class: 'tab' + (v.name === 'project' && v.id === p.id ? ' active' : '') + (p.archived ? ' archived' : ''), title: p.name, onclick: () => go('project', p.id) },
          navLabel(p.name), h('small', {}, `${items.length} élément(s)`));
      })) : null);
}

/** Onglet Réglages avec compteur : modifications en attente (orange) ou erreur de synchronisation (rouge). */
function settingsTab(v) {
  const b = h('button', { type: 'button', class: 'tab aux' + (v.name === 'settings' ? ' active' : ''), title: '⚙ Réglages',
    onclick: () => {
      const err = S.engine?.status.error || S.engine?.status.auth;
      S.settingsMenuOpen = !err; // en cas d'erreur : directement la rubrique Synchronisation
      if (err) S.settingsTab = 'synchro';
      go('settings');
    } },
  navLabel('⚙ Réglages'), h('span', { id: 'set-badge', class: 'nbadge', hidden: true }));
  setTimeout(updateSettingsBadge, 0);
  return b;
}

function updateSettingsBadge() {
  const el = document.getElementById('set-badge');
  if (!el || !S.engine) return;
  const e = S.engine, err = e.status.error || e.status.auth, n = e.pendingCount;
  el.hidden = !err && !n;
  el.className = 'nbadge ' + (err ? 'err' : 'pend');
  el.textContent = err ? '!' : String(n);
  el.title = err ? `Erreur de synchronisation : ${e.status.error}` : `${n} modification(s) en attente d’envoi`;
}

function banners() {
  const out = [];
  const st = S.engine?.status;
  if (st?.auth) {
    out.push(S.cfg?.auth === 'oauth'
      ? h('div', { class: 'banner err' }, `${st.error}. `, btn('Se reconnecter avec GitLab', () => startGitLabLogin(S.cfg), 'small primary'))
      : h('div', { class: 'banner err' }, `Accès refusé par le dépôt : ${st.error}. `, btn('Mettre à jour le jeton', () => { S.settingsTab = 'connexion'; go('settings'); }, 'small')));
  }
  const errs = ws() ? validateWorkspace(ws()) : [];
  if (errs.length) out.push(h('div', { class: 'banner err' }, `Configuration du programme incorrecte : ${errs.join(' ; ')}`));
  if (S.engine && !canEdit() && S.user) {
    out.push(S.perms?.push && accountLinkMode() === 'required' && !myAccount()
      ? h('div', { class: 'banner' }, 'Lecture seule : ce programme exige une connexion avec votre compte GitLab (les jetons partagés ne permettent pas de contribuer). ',
        S.cfg?.clientId ? btn('Se connecter avec GitLab', () => startGitLabLogin({ ...S.cfg, auth: 'oauth' }), 'small primary') : null)
      : h('div', { class: 'banner' }, 'Accès en lecture seule à ce dépôt.'));
  }
  if (S.swUpdate) out.push(h('div', { class: 'banner info' }, 'Une nouvelle version de l’application est disponible. ', btn('Mettre à jour', () => { S.swUpdate.postMessage({ type: 'SKIP_WAITING' }); }, 'small primary')));
  if (staleWhileEditing) out.push(h('div', { class: 'banner info' }, 'Des modifications ont été reçues pendant votre saisie. ', btn('Actualiser (abandonner la saisie)', () => { adminDirty = false; staleWhileEditing = false; render(); }, 'small')));
  return out;
}

function main() {
  if (!S.engine || S.addingProgram) return viewSetup();
  if (!ws()) return viewInit();
  const v = S.view;
  switch (v.name) {
    case 'project': return viewProject(v.id);
    case 'committees': return viewCommittees();
    case 'committee': return viewCommittee(v.id);
    case 'people': return viewPeople();
    case 'conflicts': return viewConflicts();
    case 'admin': S.settingsTab = S.settingsTab && ADMIN_TABS.has(S.settingsTab) ? S.settingsTab : 'programme'; S.view = { name: 'settings', id: null }; return viewSettings();
    case 'settings': return viewSettings();
    default: return viewOverview();
  }
}

export function renderStatus() {
  const pill = document.getElementById('syncpill');
  if (!pill || !S.engine) return;
  const e = S.engine, st = e.status;
  let txt, cls;
  if (e.conflictCount) { txt = `⚠ ${e.conflictCount} conflit(s)`; cls = 'warn'; }
  else if (st.syncing) { txt = '⟳ Synchronisation…'; cls = 'busy'; }
  else if (!st.online || !navigator.onLine) { txt = `Hors ligne${e.pendingCount ? ` · ${e.pendingCount} en attente` : ''}`; cls = 'off'; }
  else if (st.error) { txt = '⚠ Erreur de synchro'; cls = 'warn'; }
  else if (e.pendingCount) { txt = `${e.pendingCount} en attente`; cls = 'busy'; }
  else { txt = st.lastSync ? `✓ À jour · ${new Date(st.lastSync).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '…'; cls = 'ok'; }
  pill.textContent = txt;
  pill.className = 'pill ' + cls;
  pill.title = st.error || (st.lastSync ? `Dernière synchronisation : ${frDateTime(st.lastSync)}` : '');
  updateSettingsBadge();
}

// ---------- liens profonds : #item=<id> (envoyés par courriel / Teams) ----------
let pendingRoute = null;
function captureRoute() {
  const m = /[#&]item=([^&]+)/.exec(location.hash);
  if (m) pendingRoute = { kind: 'item', id: decodeURIComponent(m[1]), at: Date.now() };
}
function resolveRoute() {
  if (!pendingRoute || !S.engine || !ws()) return;
  const it = S.model.byId.get(pendingRoute.id);
  if (!it) {
    if (S.engine.status.lastSync && Date.now() - pendingRoute.at > 15000) { toast('Lien : élément introuvable dans ce programme', 'err'); pendingRoute = null; }
    return;
  }
  pendingRoute = null;
  history.replaceState(null, '', location.pathname);
  setTimeout(() => { focusItem(it.id); setTimeout(() => itemView(it), 350); }, 0);
}
window.addEventListener('hashchange', () => { captureRoute(); resolveRoute(); });

function render() {
  // préserver le focus et la position de saisie (ex. champ de recherche)
  const a = document.activeElement;
  const focusId = a && a.id && root.contains(a) ? a.id : null;
  const sel = focusId && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const y = window.scrollY;
  if (S.engine && ws() && S.view.name === 'show') root.replaceChildren(viewShow()); // vue comité : plein cadre
  else { const b = banners(); root.replaceChildren(header(), nav() || '', b.length ? h('div', { class: 'banners zoned' }, zone(Z.banners), ...b) : '', main()); }
  renderStatus();
  if (focusId) {
    const n = document.getElementById(focusId);
    if (n) { n.focus(); if (sel) try { n.setSelectionRange(...sel); } catch { /* type non textuel */ } }
  }
  window.scrollTo(0, y);
  adminDirty = false; staleWhileEditing = false;
  ensureInitials();
  resolveRoute();
  document.title = ws()?.title ? `${ws().title} · ProjectSync` : 'ProjectSync';
}

// Profil de contributeur : créé à la première installation sur l'appareil (avant toute contribution), publié dans contributors/<id>.json
let promptingInitials = false, publishedInitials = false;
let accountChecked = '';
/**
 * Programme GitLab avec compte nominatif : reprise automatique du profil lié au compte, sinon liaison du profil
 * de l'appareil (automatique si le programme l'exige, proposée sinon). Renvoie vrai si une action est en cours.
 */
function ensureAccountLink() {
  const acc = myAccount();
  if (!acc || !S.engine.status.lastSync) return false;
  const key = `${acc.host}#${acc.id}|${myId() || ''}|${accountLinkMode()}`;
  if (accountChecked === key) return false;
  accountChecked = key;
  const owner = profileForAccount(acc), mine = contributor(S.model, myId());
  if (owner && owner.id !== myId()) {
    adoptProfile(owner).then(() => { toast(`Profil ${owner.initials} (lié à votre compte GitLab ${accountLabel(acc)}) repris sur cet appareil`, 'ok'); render(); });
    return true;
  }
  if (owner) { // déjà lié : fiche d'annuaire préparée pour ce compte → rattachée au profil
    attachPersonToMyProfile().then(p => { if (p) toast(`Votre fiche d’annuaire « ${p.name} » est rattachée à votre profil`, 'ok'); }).catch(() => {});
    return false;
  }
  if (mine?.account && !sameAccount(mine.account, acc)) { // appareil partagé : le profil local appartient à un autre compte
    forgetLocalProfile(); toast('Profil de cet appareil lié à un autre compte GitLab : créez ou reprenez le vôtre', 'info'); render();
    return true;
  }
  if (!mine || !myInitials()) return false; // le profil sera créé (et lié) par la fenêtre de bienvenue
  if (accountLinkMode() === 'required') {
    linkMyAccount().then(async v => { toast(`Profil ${v} lié à votre compte GitLab ${accountLabel(acc)}`, 'ok'); await attachPersonToMyProfile().catch(() => {}); render(); }).catch(e => toast(e.message, 'err'));
    return true;
  }
  if (linkProposalDismissed(acc, mine.id)) return false;
  promptingInitials = true;
  setTimeout(() => dialog({
    title: 'Lier votre profil à votre compte GitLab ?',
    body: [h('p', {}, `Votre profil ${mine.initials} peut être lié à votre compte GitLab ${accountLabel(acc)}. Sur un autre appareil, il sera alors repris automatiquement dès votre connexion, sans ressaisie, et personne d’autre ne pourra le reprendre.`)],
    actions: [{ label: 'Plus tard', value: false }, { label: 'Lier mon profil', value: true, cls: 'primary' }],
  }).then(async ok => {
    if (ok) { const v = await linkMyAccount(); toast(`Profil ${v} lié à ${accountLabel(acc)}`, 'ok'); await attachPersonToMyProfile().catch(() => {}); render(); }
    else dismissLinkProposal(acc, mine.id);
  }).catch(e => toast(e.message, 'err')).finally(() => { promptingInitials = false; }), 0);
  return true;
}

function ensureInitials() {
  if (!S.engine || !ws() || !canEdit() || promptingInitials) return;
  if (ensureAccountLink()) return;
  // compte GitLab nominatif : attendre la première synchronisation (un profil lié peut exister) avant toute création
  if (myAccount() && !S.engine.status.lastSync) {
    const eng = S.engine;
    if (!eng._waitFirstSync) {
      eng._waitFirstSync = true;
      const onStatus = () => { if (eng.status.lastSync) { eng.removeEventListener('status', onStatus); if (S.engine === eng) render(); } };
      eng.addEventListener('status', onStatus);
    }
    return;
  }
  // profil fusionné dans un autre (par un administrateur) : reprise automatique du profil cible
  const mine = contributor(S.model, myId());
  if (mine?.mergedInto) {
    const target = contributor(S.model, mine.mergedInto);
    if (target) { adoptProfile(target).then(() => { toast(`Votre profil a été fusionné : vous contribuez désormais en ${target.initials}`, 'ok'); render(); }); return; }
  }
  if (!myInitials()) {
    promptingInitials = true;
    setTimeout(() => profileDialog({ mandatory: true }).finally(() => { promptingInitials = false; }), 0);
    return;
  }
  if (!publishedInitials && S.engine.status.lastSync && myId() && !contributor(S.model, myId())) {
    publishedInitials = true;
    setMyInitials(myInitials()).catch(() => { publishedInitials = false; });
  }
}

/** Rafraîchissement déclenché par l'arrivée de données : ne pas écraser une saisie d'administration en cours. */
function onData() {
  if (S.view.name === 'settings' && ADMIN_TABS.has(S.settingsTab) && adminDirty) { 
    staleWhileEditing = true;
    if (!document.getElementById('stale-banner')) {
      const b = h('div', { class: 'banner info', id: 'stale-banner' }, 'Des modifications ont été reçues pendant votre saisie. ',
        btn('Actualiser (abandonner la saisie)', () => { adminDirty = false; staleWhileEditing = false; render(); }, 'small'));
      root.querySelector('main, .shell')?.before(b);
    }
    renderStatus(); return;
  }
  render();
}

root.addEventListener('input', () => { if (S.view.name === 'settings' && ADMIN_TABS.has(S.settingsTab)) adminDirty = true; });

S.markClean = () => { adminDirty = false; };
S.render = () => render();
// tant que le programme n'est pas chargé, tout changement d'état peut changer l'écran (chargement, erreur, initialisation)
S.renderStatus = () => (S.engine && !ws() ? render() : renderStatus());

// ---------- service worker ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      const watch = w => w && w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) { S.swUpdate = w; render(); }
      });
      if (reg.waiting && navigator.serviceWorker.controller) { S.swUpdate = reg.waiting; render(); }
      reg.addEventListener('updatefound', () => watch(reg.installing));
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    } catch (e) { console.warn('Service worker non enregistré', e); }
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading && S.swUpdate) { reloading = true; location.reload(); } });
}

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installPrompt = e; if (S.view.name === 'settings') render(); });
window.addEventListener('appinstalled', () => { S.installPrompt = null; toast('Application installée', 'ok'); });

// ---------- synchronisation périodique ----------
const trySync = () => { if (S.engine && navigator.onLine) S.engine.sync().catch(() => {}); };
setInterval(() => { if (document.visibilityState === 'visible') trySync(); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') trySync(); });
window.addEventListener('online', () => { renderStatus(); trySync(); });
window.addEventListener('offline', renderStatus);
window.addEventListener('beforeunload', e => { if (S.engine?.pendingCount && !navigator.onLine) { e.preventDefault(); e.returnValue = ''; } });

// ---------- démarrage ----------
(async function boot() {
  captureRoute();
  // retour de la page de connexion GitLab (?code=…&state=…)
  let fresh = null;
  try { fresh = await finishGitLabLogin(); }
  catch (e) { S.setupError = e.message; S.addingProgram = true; }
  if (fresh) {
    try {
      const probed = await probe(makeBackend(fresh));
      if (!probed.perms.pull) throw new Error('Ce compte n’a pas accès en lecture au projet');
      saveConfig(fresh);
      await connect(fresh, { probed });
    } catch (e) { S.setupError = `Connexion GitLab : ${e.message}`; S.setupPrefill = fresh; S.addingProgram = true; }
  }
  migrateLegacy();
  // lien d'invitation : programme déjà connu → on l'ouvre ; inconnu → écran d'ajout prérempli
  if (!S.engine && !S.addingProgram) {
    const inv = inviteTarget();
    if (inv) {
      const known = listPrograms().find(e => e.key === dbName(inv));
      if (known) { setCurrent(known.key); history.replaceState(null, '', location.pathname); }
      else if (currentKey()) S.addingProgram = true;
    }
  }
  // programmes non gardés hors ligne : données effacées (sauf modifications non envoyées)
  S.onEvicted = keys => toast(`Place locale libérée : données de ${keys.length} programme(s) utilisé(s) il y a le plus longtemps effacées (rechargées à la prochaine ouverture)`, 'info');
  try {
    await purgeUncached();
    const cur = currentKey() && getProgram(currentKey());
    if (cur && cur.cfg?.cache === false && !S.engine) await purgeProgramData(cur.key);
  } catch (e) { console.warn(e); }
  const cfg = S.engine || S.addingProgram ? null : loadConfig();
  if (cfg && (cfg.provider === 'github' || cfg.provider === 'gitlab') && (cfg.token || cfg.oauth?.refresh || cfg.oauth?.access)) {
    try { await connect(cfg); } catch (e) { console.error(e); toast(`Connexion impossible : ${e.message}`, 'err'); }
  }
  // les changements de données passent par onData (protection de la saisie admin)
  S.render = () => render();
  S.onData = onData;
  applyZones();
  render();
  matchMedia('(max-width: 820px)').addEventListener?.('change', () => { if (!localStorage.getItem(NAV_SHORT_KEY)) render(); });
  setTimeout(() => silentCheck(S), 3000);
})();
