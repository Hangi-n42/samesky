// Prices of flights and stays on the screen: where and when they were read, how they moved, and the way to have them checked again.
import { T, html, icon, safeUrl, fmtDate, fmtRange, money, today, lang } from './lib.js';
import { S, canEdit, now } from './state.js';
import { people, costText } from './views.js';
import { perPerson } from '../core/format.js';
import { siteOf, partsOf, coveredBy, partOf } from '../core/booking.js';
import { priced, trust, drift, overview, failedLook } from '../core/prices.js';

export const opts = () => { const a = S.cur.demo ? '' : today(), b = now().date; return { people: people(), today: a > b ? a : b }; };
/** What was handed to an AI and has not come back yet, on this device. */
export const pending = {
  all: () => { try { return JSON.parse(localStorage.getItem('pricing')) || {}; } catch { return {}; } },
  get: () => { const p = pending.all()[S.cur.id]; return p && Date.now() - p.at < 2 * 864e5 && priced(S.trip, opts()).some(x => p.ids.includes(x.id)) ? p : null; },
  set: ids => { const all = pending.all(); if (ids) all[S.cur.id] = { at: Date.now(), ids }; else delete all[S.cur.id]; try { localStorage.setItem('pricing', JSON.stringify(all)); } catch { /* private window */ } },
};
/** '' is everything; 'stay:…' one stay with its candidates; 'booking:…' what a to-do stands for. */
export function inScope(scope) {
  const list = priced(S.trip, opts()); if (!scope) return list;
  const parts = scope.startsWith('booking:') ? partsOf(coveredBy(S.trip, partOf(S.trip, scope) || {})) : [partOf(S.trip, scope)];
  return list.filter(p => (p.stay ? parts.includes(p.stay) : p.parts.some(f => parts.includes(f))));
}
export const titleOf = p => (p.stay ? p.x.name : p.parts.length === 2 && p.parts[1].to === p.parts[0].from ? `${p.parts[0].from} → ${p.parts[0].to} ${T('왕복', 'and back')}` : p.parts.length > 1 ? `${p.parts[0].from} → ${p.parts.map(f => f.to).join(' → ')}` : `${p.x.from} → ${p.x.to}`);
export const whenOf = p => (p.stay ? fmtRange(p.stay.checkin, p.stay.checkout) : p.parts.length > 1 ? fmtRange(p.parts[0].date, p.parts.at(-1).date) : fmtDate(p.x.date));

export const reason = why => ({
  guess: T('실제로 본 값이 아니라고 했어요', 'it was not a price seen on a page'), rate: T('이 통화의 환율을 몰라요', 'no exchange rate for that currency'),
  proof: T('어디서 언제 봤는지 확인할 수 없어요', 'no page or date to back it up'),
}[why] || why || T('답에 이 가격이 없었어요', 'the answer left it out'));
export const upDown = v => (Math.abs(v) < 1 ? T('그대로예요', 'no change') : v < 0 ? T(`${money(-v, S.trip.currency, true)} 내렸어요`, `down ${money(-v, S.trip.currency, true)}`) : T(`${money(v, S.trip.currency, true)} 올랐어요`, `up ${money(v, S.trip.currency, true)}`));
const tone = v => (v < -1 ? 'down' : v > 1 ? 'hot' : '');

/** "25 December, Trip.com": the evidence of one price, with a link to the page. */
export function evidence(c) {
  const site = siteOf(c.source, lang), name = site && (safeUrl(c.source) ? html`<a href="${c.source}" target="_blank" rel="noopener noreferrer">${site.name}</a>` : site.name), day = c.checked && fmtDate(c.checked);
  return name ? html`${day ? T(`${day} `, '') : ''}${T('', 'Seen on ')}${name}${T('에서 확인', '')}${day ? T('', `, ${day}`) : ''}` : day ? T(`${day}에 확인한 값`, `Seen on ${day}`) : T('확인한 값', 'Seen');
}
/** A price is never shown without saying whether it is for one person or for everyone. */
const priceOf = c => { const v = costText(c); return c.amount === 0 ? v : c.for === 'group' ? T(`모두 합쳐 ${v}`, `${v} for all`) : T(`1인 ${v}`, `${v} each`); };
/** The lines under the price of a flight, a stay or a candidate. `live`: it can still be booked, so its age matters. */
export function priceNote(x, live) {
  const c = x.cost, o = opts(), t = trust(x, o), d = live && drift(S.trip, c, o.people), miss = live && failedLook(x);
  return html`${!c ? '' : c.moved ? html`<span class="hot">${T('날짜를 바꾸기 전 가격이에요', 'The price for the old dates')}</span>` : t.seen ? html`<span>${evidence(c)}${live && t.age >= 3 ? html` · <span class="hot">${T(`${t.age}일 지났어요`, `${t.age} days ago`)}</span>` : ''}</span>` : html`<span>${T('어림한 값이에요. 예약 전에 확인하세요.', 'An estimate. Check before booking.')}</span>`}
    ${c?.offer ? html`<span>${c.offer}</span>` : ''}
    ${live && t.heads ? html`<span class="hot">${T(`${t.heads}명일 때의 가격이에요`, `This was for ${t.heads}`)}</span>` : ''}
    ${d ? html`<span class="${tone(d.by)}">${T(`처음 본 값보다 1인 ${upDown(d.by)}`, `Since first seen: ${upDown(d.by)} each`)}</span>` : ''}
    ${miss ? html`<span class="hot">${T(`${fmtDate(miss.on)}에 다시 봤지만 확인 못 했어요: ${reason(miss.why)}`, `Not confirmed on ${fmtDate(miss.on)}: ${reason(miss.why)}`)}</span>` : ''}`;
}
export const isLive = x => priced(S.trip, opts()).some(p => p.x === x || (p.stay === x && p.on));
export const priceLines = (x, live) => (x.cost || x.tried ? html`<small class="price">${x.cost ? html`<span><b>${priceOf(x.cost)}</b></span>` : ''}${priceNote(x, live)}</small>` : '');

/** One line on how far the prices can be trusted, with the button that fits. Where nothing can be checked any more there is none. */
export function priceBar(scope = '', { quiet } = {}) {
  const list = inScope(scope); if (!list.length) return '';
  const o = opts(), all = scope ? null : overview(S.trip, o), wait = canEdit() && pending.get(), t = list.filter(p => p.on || scope).map(p => trust(p.x, o)), unseen = t.filter(x => !x.seen).length, age = Math.max(0, ...t.map(x => x.age || 0)), old = t.some(x => x.old), day = all?.oldest;
  const text = wait ? T('AI에게 가격 확인을 맡겼어요', 'Your AI is checking the prices') : unseen ? T(`실제 가격을 아직 못 본 곳이 ${unseen}곳 있어요`, `${unseen} price${unseen > 1 ? 's' : ''} not seen on a booking site yet`)
    : old ? (age >= 3 ? T(`가격을 본 지 ${age}일 지났어요`, `Prices were seen ${age} days ago`) : T('가격을 다시 확인할 때예요', 'The prices need another look')) : day ? T(`항공·숙소 가격은 ${fmtDate(day)}에 확인했어요`, `Flight and stay prices seen on ${fmtDate(day)}`) : T('가격을 최근에 확인했어요', 'Prices were checked recently');
  const by = all?.by;
  return html`<div class="pricebar"><p><span>${text}</span>${by != null && Math.abs(by) >= 1 ? html`<span class="${tone(by)}">${T(`처음 본 값보다 1인 ${upDown(by)}`, `Since first seen: ${upDown(by)} each`)}</span>` : ''}</p>
    ${canEdit() && (wait || old || !quiet) ? html`<button class="btn sm" data-act="prices" data-v="${scope}">${icon(wait ? 'paste' : 'wand')}${wait ? T('답 넣기', 'Add the answer') : T('가격 다시 확인', 'Check prices again')}</button>` : ''}</div>`;
}

/** The answer, one line per price. A price that looks wrong starts unticked. */
export function answerRows(rows, off) {
  const cur = S.trip.currency, n = people();
  return html`<ul class="news">${rows.map(r => {
    const x = r.p?.x, old = x && perPerson(S.trip, x.cost, n), name = r.p ? titleOf(r.p) : r.name;
    if (r.status !== 'new') return html`<li class="held"><div><strong>${name}</strong><small>${r.status === 'failed' ? html`<span class="hot">${T('확인 못 함', 'Not confirmed')}: ${reason(r.why)}</span><span>${old != null ? T(`전에 적힌 ${money(old, cur, true)}은 그대로 둬요`, `The earlier ${money(old, cur, true)} stays`) : ''}</span>`
      : r.status === 'older' ? T('더 최근에 본 가격이 이미 있어서 그대로 둬요', 'A newer price is already here, so it stays') : r.status === 'booked' ? T('이미 예약해서 그대로 둬요', 'Already booked, so it stays') : T('그 사이 날짜, 인원이나 숙소가 바뀌어서 넣지 않아요', 'The dates, people or place changed since, so this is left out')}</small></div></li>`;
    const v = perPerson(S.trip, r.cost, n);
    return html`<li><label class="check"><input type="checkbox" data-row="${r.ref}" ${off.has(r.ref) ? '' : html`checked`}><span><strong>${name}</strong><b>${T('1인 ', '')}${money(v, cur, true)}${T('', ' each')}</b>
      <small>${r.by != null ? html`<span class="${tone(r.by)}">${Math.abs(r.by) < 1 ? T('지난번과 같아요', 'Same as last time') : T(`지난번 ${money(old, cur, true)}보다 ${upDown(r.by)}`, `${upDown(r.by)} from ${money(old, cur, true)}`)}</span>` : old != null ? html`<span>${r.p.x.cost.basis === 'seen' ? T(`전에는 ${money(old, cur, true)}. 같은 조건인지 알 수 없어서 비교하지 않았어요`, `Was ${money(old, cur, true)}. Not compared: it may not be the same offer`) : T(`어림한 값은 ${money(old, cur, true)}이었어요`, `The estimate was ${money(old, cur, true)}`)}</span>` : ''}
      ${r.cost.offer ? html`<span>${r.cost.offer}</span>` : ''}<span>${evidence(r.cost)}</span>${r.odd ? html`<span class="hot">${T('전과 차이가 아주 커요. 1인 값인지, 전체 숙박 값인지 링크에서 확인한 뒤 고르세요.', 'Very different from before. Check on the page that it is per person and for the whole stay, then tick it.')}</span>` : ''}</small></span></label></li>`;
  })}</ul>`;
}
