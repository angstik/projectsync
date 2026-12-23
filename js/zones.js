// Codes de zones : chaque tableau ou partie d'écran porte un repère court et stable
// (consonne hors C/Q/Y + voyelle hors Y + chiffre 1-9) pour pouvoir le désigner sans ambiguïté.
import { h } from './dom.js';

export const ZONE_RE = /^[BDFGHJKLMNPRSTVWXZ][AEIOU][1-9]$/;

export const Z = {
  header: 'BA1', nav: 'BA2', banners: 'BA3',
  setup: 'DA1', init: 'DA2', loading: 'DA3',
  ovMetrics: 'FE1', ovTable: 'FE2', ovOverdue: 'FE3', ovCritical: 'FE4', ovMine: 'FE5', ovBlocked: 'FE6', ovRisk: 'FE7', ovRecent: 'FE8', // ordre d'affichage
  prHead: 'GI1', prMetrics: 'GI2', prFilters: 'GI3', prRisk: 'GI4',
  // blocs d'un projet : HO1…HO9 puis HU1… (voir blockZone)
  coList: 'JU1', coHead: 'JU2', coNotes: 'JU3',
  peMembers: 'LE1', peGitlab: 'LE2', peExternals: 'LE3', peContributors: 'LE4', // ordre d'affichage
  conflicts: 'MI1',
  adProgram: 'NO1', adProjects: 'NO2', adThemes: 'NO3', adBlocks: 'NO4', adImport: 'NO5', adMerge: 'NO6',
  // réglages, dans l'ordre du menu
  seMenu: 'PU1', seProfile: 'PU2', sePrograms: 'PU3', seConnection: 'PU4', sePending: 'PU5', seExports: 'PU6', seApp: 'PU7', seLicenses: 'PU8',
  dlItem: 'RA1', dlPerson: 'RA2', dlCommittee: 'RA3', dlHistory: 'RA4', dlImport: 'RA5', dlProfile: 'RA6',
  dlContributor: 'RA7', dlUpdate: 'RA8', dlConfirm: 'RA9',
  dlView: 'SA1', dlList: 'SA2', dlRiskHelp: 'SA3',
  // vue comité : barre TA1, préparation TA2, diapositives projet TE1…, annexe TI1…
  coShowBar: 'TA1', coShowSetup: 'TA2', coShowRelated: 'TA3',
  // diapositives risques : TU1…
};

// sections d'un relevé de comité : KA1…KA9, KE1…
const SEQ_SYLL = { block: ['HO', 'HU', 'HI', 'HE'], releve: ['KA', 'KE', 'KI', 'KO'] };
function seq(kind, i) {
  const s = SEQ_SYLL[kind];
  return `${s[Math.floor(i / 9) % s.length]}${(i % 9) + 1}`;
}
export const blockZone = i => seq('block', i);
export const releveZone = i => seq('releve', i);

/** Repère visuel d'une zone (non imprimé). */
export function zone(code) {
  return h('span', { class: 'zone', title: `Zone ${code}`, 'aria-hidden': 'true' }, code);
}
