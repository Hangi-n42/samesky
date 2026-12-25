// Small helpers: language, safe HTML, sheets, toasts.
import { ICONS } from './icons.js';

const saved = localStorage.getItem('lang');
export let lang = saved || (navigator.language?.startsWith('ko') ? 'ko' : 'en');
export const setLang = l => { lang = l; localStorage.setItem('lang', l); document.documentElement.lang = l; };
document.documentElement.lang = lang;
/** T('한국어', 'English'). Both languages sit side by side, so a change to one is hard to forget in the other. */
export const T = (ko, en) => (lang === 'ko' ? ko : en);

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = v => (v == null || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v));
/** Everything interpolated is escaped unless it came from html`` itself. */
export const html = (s, ...v) => new Safe(s.reduce((o, x, i) => o + x + (i < v.length ? put(v[i]) : ''), ''));
export const icon = (n, cls = '') => new Safe(`<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`);
/** Only http(s) links from a trip file ever become clickable. */
export const safeUrl = u => (/^https?:\/\//.test(u || '') ? u : null);
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const calm = matchMedia('(prefers-reduced-motion: reduce)');
let running = null;
/** Morph between two states where the browser can; otherwise just change. */
export function morph(change) {
  if (!document.startViewTransition || calm.matches || document.hidden) { change(); return Promise.resolve(); }
  running?.skipTransition?.();
  const t = running = document.startViewTransition(change);
  t.ready.catch(() => {});
  return t.finished.catch(() => {}).finally(() => { if (running === t) running = null; });
}

let toastTimer;
export function toast(text, { action, run, ms = action ? 7000 : 3200 } = {}) {
  let el = $('#toast');
  const host = $$('dialog[open]').at(-1) || document.body; // stay above an open sheet
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); }
  host.append(el);
  el.innerHTML = html`<span>${text}</span>${action ? html`<button>${action}</button>` : ''}`;
  if (action) $('button', el).onclick = () => { el.classList.remove('on'); run(); };
  requestAnimationFrame(() => el.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

/** A bottom sheet. Half-written text is never lost to a stray tap. */
export function sheet(body, { from, wide, onclose } = {}) {
  const d = document.createElement('dialog');
  d.className = 'sheet' + (wide ? ' wide' : '');
  d.innerHTML = html`<div class="sheet-in"><button class="round close" data-close aria-label="${T('닫기', 'Close')}">${icon('x')}</button>${body}</div>`;
  document.body.append(d);
  let dirty = false, closing = false;
  d.addEventListener('input', () => { dirty = true; });
  const shut = () => {
    if (closing) return; closing = d.leaving = true;
    const done = () => { if ($('#toast', d)) ($$('dialog[open]').filter(x => x !== d).at(-1) || document.body).append($('#toast')); d.close(); d.remove(); onclose?.(); };
    if (from?.isConnected) {
      morph(() => { d.style.viewTransitionName = 'none'; from.style.viewTransitionName = 'panel'; done(); }).then(() => { from.style.viewTransitionName = ''; });
    } else if (calm.matches) done();
    else { d.classList.add('out'); setTimeout(done, 180); }
  };
  d.addEventListener('cancel', e => { e.preventDefault(); if (dirty) toast(T('적던 내용이 있어요. 저장하지 않으려면 닫기를 누르세요.', 'You have unsaved text. Press close to discard it.')); else shut(); });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) shut();
    else if (e.target === d) { if (dirty) toast(T('적던 내용이 있어요. 저장하지 않으려면 닫기를 누르세요.', 'You have unsaved text. Press close to discard it.')); else shut(); }
  });
  d.shut = shut;
  d.clean = () => { dirty = false; };
  if (from) {
    from.style.viewTransitionName = 'panel';
    morph(() => { from.style.viewTransitionName = ''; d.style.viewTransitionName = 'panel'; d.classList.add('still'); d.showModal(); }).then(() => { d.style.viewTransitionName = ''; });
  } else d.showModal();
  dispatchEvent(new Event('sheet'));
  return d;
}

export async function copy(text, note) {
  try { await navigator.clipboard.writeText(text); } catch {
    const a = document.createElement('textarea'); a.value = text;
    ($$('dialog[open]').at(-1) || document.body).append(a); a.select(); document.execCommand('copy'); a.remove();
  }
  toast(note || T('복사했어요', 'Copied'));
}
export async function shareText({ title, text, url }) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copy(url, T('링크를 복사했어요', 'Link copied'));
}
export function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}

const loc = () => (lang === 'ko' ? 'ko-KR' : 'en-GB');
const utc = d => new Date(d + 'T00:00:00Z');
const okDate = d => /^\d{4}-\d\d-\d\d$/.test(d || '') && !Number.isNaN(+utc(d));
export const fmtDate = (d, o = { month: 'long', day: 'numeric' }) => (!okDate(d) ? String(d ?? '') : new Intl.DateTimeFormat(loc(), { ...o, timeZone: 'UTC' }).format(utc(d)));
export const weekday = d => (!okDate(d) ? '' : new Intl.DateTimeFormat(loc(), { weekday: 'short', timeZone: 'UTC' }).format(utc(d)));
export const fmtRange = (a, b) => (!okDate(a) || !okDate(b) ? [a, b].filter(Boolean).join(' – ') : lang === 'ko' ? `${fmtDate(a)} – ${a.slice(0, 7) === b.slice(0, 7) ? +b.slice(8) + '일' : fmtDate(b)}`
  : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8)}–${fmtDate(b)}` : `${fmtDate(a)} – ${fmtDate(b)}`);
export function money(v, cur, short) {
  if (lang === 'ko' && cur === 'KRW') {
    const n = Math.round(v);
    if (short && n >= 10000) return `${(n / 10000).toLocaleString('ko-KR', { maximumFractionDigits: n >= 1e6 ? 0 : 1 })}만 원`;
    return n.toLocaleString('ko-KR') + '원';
  }
  try {
    const o = { style: 'currency', currency: cur }, cents = new Intl.NumberFormat('en', o).resolvedOptions().maximumFractionDigits;
    if (short && v >= 1e5) return new Intl.NumberFormat(loc(), { ...o, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v);
    const n = v % 1 && (!short || v < 1000) ? cents : 0;
    return new Intl.NumberFormat(loc(), { ...o, minimumFractionDigits: n, maximumFractionDigits: n }).format(v);
  } catch { return `${Math.round(v * 100) / 100} ${cur}`; }
}
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
