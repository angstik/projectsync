// Vérification de version et mise à jour de l'application (service worker).
import { h, dialog, toast } from './dom.js';
import { APP_VERSION } from './version.js';
import { Z } from './zones.js';

export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/** Découpe CHANGE.log en sections {title, version, body} (titre suivi d'une ligne de tirets). */
export function parseChangelog(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() && /^={3,}\s*$/.test(lines[i + 1] || '')) { cur = null; i++; continue; } // titre du document
    if (lines[i].trim() && /^-{3,}\s*$/.test(lines[i + 1] || '')) {
      cur = { title: lines[i].trim(), version: (/^v(\d+\.\d+\.\d+)/.exec(lines[i].trim()) || [])[1] || null, body: [] };
      out.push(cur); i++; continue;
    }
    if (cur) cur.body.push(lines[i]);
  }
  for (const s of out) s.body = s.body.join('\n').trim();
  return out;
}

export async function fetchRemoteVersion() {
  const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`version.json : ${r.status}`);
  return r.json();
}

const sectionEl = s => h('section', { class: 'chg' }, h('h4', {}, s.title), h('pre', { class: 'chg-body' }, s.body));

/** Clic sur la version : vérifie la dernière publiée ; affiche le journal et propose la mise à jour. */
export async function checkForUpdate(S) {
  let remote;
  try { remote = await fetchRemoteVersion(); }
  catch { toast('Vérification impossible : réseau indisponible ?', 'err'); return; }
  S.remoteVersion = remote.version;
  const sections = parseChangelog(remote.changelog).filter(s => s.version);
  if (compareVersions(remote.version, APP_VERSION) <= 0) {
    S.render();
    const mine = sections.find(s => s.version === APP_VERSION);
    return dialog({
      title: `Vous utilisez la dernière version (v${APP_VERSION})`, zone: Z.dlUpdate, swipeClose: true,
      body: mine ? [h('p', { class: 'muted' }, 'Contenu de cette version :'), sectionEl(mine)] : h('p', {}, 'Aucune mise à jour disponible.'),
    });
  }
  const newer = sections.filter(s => compareVersions(s.version, APP_VERSION) > 0);
  S.render(); // pastille « mise à jour » sur le numéro de version
  const ok = await dialog({
    title: `Nouvelle version disponible : v${remote.version}`, zone: Z.dlUpdate, actionsTop: true, swipeClose: true,
    wide: true,
    body: [h('p', {}, `Version installée : v${APP_VERSION}. Changements depuis :`), ...newer.map(sectionEl),
      h('p', { class: 'hint' }, 'Vos modifications non encore publiées sont conservées pendant la mise à jour.')],
    actions: [{ label: 'Plus tard', value: false }, { label: 'Mettre à jour maintenant', value: true, cls: 'primary' }],
  });
  if (ok) await applyUpdate(S);
}

/** Active la nouvelle version : service worker en attente, sinon purge du cache et rechargement. */
export async function applyUpdate(S) {
  toast('Mise à jour en cours…');
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
  if (!reg) { location.reload(); return; }
  const activate = w => { S.swUpdate = w; w.postMessage({ type: 'SKIP_WAITING' }); }; // controllerchange -> rechargement
  if (reg.waiting) return activate(reg.waiting);
  try { await reg.update(); } catch { /* réseau */ }
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (reg.waiting) return activate(reg.waiting);
    await new Promise(r => setTimeout(r, 300));
  }
  // repli : purge des caches de l'application puis rechargement depuis le réseau
  for (const k of await caches.keys()) if (k.startsWith('projectsync-')) await caches.delete(k);
  await reg.unregister();
  location.reload();
}

/** Vérification discrète au démarrage : signale une version plus récente dans l'en-tête. */
export async function silentCheck(S) {
  try {
    const remote = await fetchRemoteVersion();
    S.remoteVersion = remote.version;
    if (compareVersions(remote.version, APP_VERSION) > 0) S.render();
  } catch { /* hors ligne : rien */ }
}
