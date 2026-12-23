// Exports : JSON complet, CSV des éléments, instantané HTML autonome en lecture seule.
import { escapeHtml, frDate, frDateTime, todayISO } from './util.js';
import { renderMarkdown, stripMarkdown } from './markdown.js';
import { blockDef, statusDef, themeLabel, personLabel, riskScore, isOverdue } from './model.js';

export function exportJson(files) {
  const obj = { format: 'projectsync-v1', exportedAt: new Date().toISOString(), files: Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b))) };
  return JSON.stringify(obj, null, 2);
}

const csvCell = v => {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function exportCsv(model) {
  const ws = model.workspace;
  const proj = new Map(model.projects.map(p => [p.id, p.name]));
  const head = ['Projet', 'Bloc', 'Thème', 'Intitulé', 'Description', 'Statut', 'Responsable', 'Échéance', 'Date de décision', 'Impact', 'Probabilité', 'Score', 'En retard', 'Comités', 'Liens', 'Modifié le', 'Modifié par (initiales)'];
  const rows = model.items.filter(i => !i.deleted).map(i => [
    proj.get(i.projectId) || i.projectId, blockDef(ws, i.block)?.label || i.block, themeLabel(ws, i.theme), i.title, stripMarkdown(i.detail),
    statusDef(ws, i.block, i.status)?.label || i.status || '', personLabel(model, i.ownerId), i.due || '', i.decisionDate || '',
    i.impact || '', i.probability || '', riskScore(i) || '', isOverdue(ws, i) ? 'oui' : '',
    (i.committees || []).map(c => model.byId.get(c)?.title || c).join(' | '), (i.links || []).length || '', i.updatedAt || '', i.updatedByInitials || '',
  ]);
  // BOM + point-virgule : ouverture directe dans Excel en français
  return '﻿' + [head, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');
}

export function exportHtmlSnapshot(model) {
  const ws = model.workspace;
  const today = todayISO();
  const projects = model.projects.filter(p => !p.archived);
  const section = p => {
    const items = model.items.filter(i => i.projectId === p.id && !i.deleted);
    const blocks = ws.blocks.map(b => {
      const list = items.filter(i => i.block === b.key);
      const rows = list.map(i => {
        const st = statusDef(ws, b.key, i.status);
        const meta = [
          i.theme && `Thème : ${escapeHtml(themeLabel(ws, i.theme))}`,
          i.ownerId && `Responsable : ${escapeHtml(personLabel(model, i.ownerId))}`,
          i.due && `Échéance : ${frDate(i.due)}${isOverdue(ws, i, today) ? ' <b class="late">(dépassée)</b>' : ''}`,
          i.decisionDate && `Décision du ${frDate(i.decisionDate)}`,
          riskScore(i) && `Score ${riskScore(i)} (I${i.impact}×P${i.probability})`,
        ].filter(Boolean).join(' · ');
        return `<div class="it"><div class="t">${escapeHtml(i.title)}${st ? ` <span class="st c-${st.category}">${escapeHtml(st.label)}</span>` : ''}</div>${i.detail ? `<div class="d">${renderMarkdown(i.detail)}</div>` : ''}${meta ? `<div class="m">${meta}</div>` : ''}</div>`;
      }).join('') || '<div class="empty">Aucun élément.</div>';
      return `<section class="b"><h3>${escapeHtml(b.label)} <small>(${list.length})</small></h3>${rows}</section>`;
    }).join('');
    return `<article><h2>${escapeHtml(p.name)}</h2>${blocks}</article>`;
  };
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(ws.title)} · instantané ${frDate(today)}</title><style>
body{font:14px/1.45 'Segoe UI',Arial,sans-serif;color:#172940;background:#f2f5fa;margin:0}header{background:#102c52;color:#fff;padding:18px 22px}h1{margin:0;font-size:22px}header p{margin:4px 0 0;color:#d1e2f4}
main{max-width:1100px;margin:auto;padding:16px}article{background:#fff;border:1px solid #dce6f0;border-radius:12px;padding:14px 18px;margin-bottom:18px;break-inside:avoid-page}h2{margin:4px 0 10px}
.b h3{font-size:15px;margin:14px 0 6px;color:#0756a0}.it{border:1px solid #e0e8f0;border-radius:8px;padding:8px 10px;margin:6px 0}.t{font-weight:700}.d{color:#43546b}.d p{margin:4px 0}.m{font-size:12px;color:#627389;margin-top:4px}
.st{font-size:11px;font-weight:600;border-radius:10px;padding:1px 8px;background:#eef2f7}.c-done{background:#def5e7;color:#16683e}.c-active{background:#fff1cf;color:#8c610b}.c-critical,.c-blocked{background:#ffe0e0;color:#a12020}.late{color:#a12020}.empty{color:#7c8b9d}
footer{color:#687c91;font-size:12px;padding:0 16px 20px;max-width:1100px;margin:auto}</style></head><body>
<header><h1>${escapeHtml(ws.title)}</h1><p>${escapeHtml(ws.subtitle || '')} · Instantané en lecture seule du ${frDateTime(new Date().toISOString())}</p></header>
<main>${projects.map(section).join('')}</main><footer>${escapeHtml(ws.footer || '')}<br>Généré par ProjectSync. Ce document n’est pas synchronisé.</footer></body></html>`;
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
