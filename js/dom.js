// Petits utilitaires DOM : création d'éléments, boîtes de dialogue, notifications.

const PROPS = new Set(['checked', 'selected', 'disabled', 'hidden', 'required', 'multiple', 'readOnly', 'open']);

export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'value') value = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  if (value !== undefined) e.value = value;
  return e;
}

export const btn = (label, onClick, cls = '', attrs = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick: onClick, ...attrs }, label);

export function field(label, input, hint) {
  const id = input.id || (input.id = 'f' + Math.random().toString(36).slice(2, 9));
  return h('div', { class: 'fld' }, h('label', { for: id }, label), input, hint ? h('div', { class: 'hint' }, hint) : null);
}

export function select(options, value, attrs = {}) {
  return h('select', { class: 'field', ...attrs, value },
    options.map(o => (o.group
      ? h('optgroup', { label: o.group }, o.options.map(x => h('option', { value: x.value }, x.label)))
      : h('option', { value: o.value }, o.label))));
}

/**
 * Ouvre une boîte de dialogue modale.
 * @param {{title:string, body:Node|Node[], actions?:{label:string, value:any, cls?:string, submit?:boolean}[], wide?:boolean, onSubmit?:Function, zone?:string, actionsTop?:boolean, swipeClose?:boolean}} o
 * @returns {Promise<any>} valeur du bouton (ou résultat de onSubmit), null si annulé
 */
// ---------- défilement de la page bloqué tant qu'une fenêtre est ouverte (iOS compris) ----------
let lockCount = 0, lockY = 0;
function lockScroll() {
  if (lockCount++) return;
  lockY = window.scrollY;
  const b = document.body.style;
  b.setProperty('position', 'fixed'); b.setProperty('top', `-${lockY}px`); b.setProperty('left', '0'); b.setProperty('right', '0'); b.setProperty('width', '100%');
  document.documentElement.classList.add('scroll-locked');
}
function unlockScroll() {
  if (!lockCount || --lockCount) return;
  const b = document.body.style;
  ['position', 'top', 'left', 'right', 'width'].forEach(k => b.removeProperty(k));
  document.documentElement.classList.remove('scroll-locked');
  window.scrollTo(0, lockY);
}

export function dialog(o) {
  return new Promise(resolve => {
    const actions = o.actions || [{ label: 'Fermer', value: null }];
    const form = h('form', { method: 'dialog', class: 'dlg-form' });
    const d = h('dialog', { class: 'dialog' + (o.wide ? ' wide' : '') }, form);
    let done = false;
    const finish = v => { if (done) return; done = true; d.close(); d.remove(); unlockScroll(); resolve(v); };
    const err = h('div', { class: 'dlg-error', hidden: true });
    const controls = () => h('div', { class: 'controls' }, actions.map(a => h('button', {
      type: a.submit ? 'submit' : 'button', class: 'btn ' + (a.cls || ''),
      onclick: a.submit ? null : () => finish(a.value),
    }, a.label)));
    form.append(...[
      h('div', { class: 'dlg-head' }, h('h3', {}, o.title), o.zone ? h('span', { class: 'zone', 'aria-hidden': 'true' }, o.zone) : null, h('button', { type: 'button', class: 'x', 'aria-label': 'Fermer', onclick: () => finish(null) }, '×')),
      o.actionsTop ? (() => { const c = controls(); c.classList.add('top'); return c; })() : null,
      h('div', { class: 'dlg-body' }, o.body),
      err,
      controls(),
    ].filter(Boolean)); // append natif : un null deviendrait le texte « null »
    if (o.backdropClose) d.addEventListener('click', e => { if (e.target === d) finish(null); }); // clic hors du cadre
    if (o.swipeClose) {
      // balayage horizontal franc (> 80 px, peu vertical) : fermeture
      let x0 = null, y0 = 0;
      d.addEventListener('touchstart', e => { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } }, { passive: true });
      d.addEventListener('touchend', e => {
        if (x0 === null) return;
        const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
        x0 = null;
        if (Math.abs(dx) > 80 && Math.abs(dy) < 60) { d.classList.add(dx > 0 ? 'swipe-r' : 'swipe-l'); setTimeout(() => finish(null), 160); }
      }, { passive: true });
    }
    const clearErr = () => { err.hidden = true; };
    form.addEventListener('input', clearErr); form.addEventListener('change', clearErr);
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (!o.onSubmit) return finish(actions.find(a => a.submit)?.value ?? true);
      try {
        const r = await o.onSubmit(form);
        if (r !== false) finish(r === undefined ? true : r);
      } catch (e) { err.hidden = false; err.textContent = e.message || String(e); }
    });
    d.addEventListener('cancel', ev => { ev.preventDefault(); finish(null); });
    document.body.append(d);
    d.showModal();
    lockScroll();
    const first = form.querySelector('.dlg-body input:not([type=hidden]):not([type=checkbox]), .dlg-body textarea, .dlg-body select');
    if (first) setTimeout(() => first.focus(), 30);
  });
}

export async function confirmDialog(title, text, okLabel = 'Confirmer', cls = 'danger') {
  return dialog({ title, zone: 'RA9', // Z.dlConfirm (zones.js dépend de dom.js)
    body: h('p', {}, text), actions: [{ label: 'Annuler', value: false }, { label: okLabel, value: true, cls }] });
}

let toastTimer;
export function toast(msg, kind = '') {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.className = 'show ' + kind;
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3500);
}
