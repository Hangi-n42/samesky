// The five screens of an open trip. Each returns html; main.js wires the taps.
import { T, html, icon, safeUrl, fmtDate, fmtRange, weekday, money, today, lang } from './lib.js';
import { S, canEdit, me, now, phase, dayNumber, weather } from './state.js';
import { estimate, addDays, daysBetween, distanceKm } from '../core/format.js';
import { settle } from '../core/records.js';
import { tickets, findFlight, findStay, findOther, coveredBy, partsOf, stateOf, partOf } from '../core/booking.js';
import { stayDays, offPlan } from '../core/stays.js';
import { whereToSleep, offNote, noPrice, atHotel, isOpen } from './choose.js';
import { priceBar, priceLines, isLive } from './prices.js';
import { bedOf, receiptName, receiptOf, paidFor, targetsOf, bookedStops, neededOn } from '../core/receipts.js';
import { skyAt, hourOf } from './sky.js';
import { dayWeather, wetAt, helpsInRain } from '../core/weather.js';

export const TYPES = {
  move: ['move', T('이동', 'Move')], food: ['food', T('식사', 'Food')], sight: ['sight', T('구경', 'See')], activity: ['activity', T('체험', 'Do')],
  shop: ['shop', T('쇼핑', 'Shop')], rest: ['rest', T('휴식', 'Rest')], stay: ['stay', T('숙소', 'Stay')],
};
export const MOVES = { walk: T('걸어서', 'walk'), transit: T('대중교통', 'transit'), train: T('기차', 'train'), bus: T('버스', 'bus'), car: T('차', 'car'), taxi: T('택시', 'taxi'), flight: T('비행기', 'flight'), ferry: T('배', 'ferry'), bike: T('자전거', 'bike') };
export const mins = m => (m >= 60 ? T(`${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`, `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`) : T(`${m}분`, `${m} min`));
export const mapUrl = p => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.lat != null ? `${p.name || ''} ${p.lat},${p.lon}`.trim() : p.name)}`;
export const wayUrl = p => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.lat != null ? `${p.lat},${p.lon}` : p.name)}`;
export const HUES = ['#E4573D', '#2F6FDE', '#0E8F7E', '#A8479C', '#C97A00', '#4A56C9'];
export const hue = id => HUES[Math.max(0, S.trip.members.findIndex(m => m.id === id)) % HUES.length];
export const nameOf = id => S.trip.members.find(m => m.id === id)?.name || T('누군가', 'Someone');
export const face = (id, cls = '') => html`<span class="face ${cls}" style="--c:${hue(id)}" title="${nameOf(id)}">${[...nameOf(id)][0]}</span>`;
export const people = () => Math.max(1, S.trip.members.length || S.trip.request?.people || 1, S.trip.request?.people || 1);
const swatch = (h, ic) => { const s = skyAt(h); return html`<span class="swatch ${s.night ? 'n' : ''}" style="background:${s.css}">${icon(ic)}</span>`; };

export function costText(c) {
  if (!c || !(c.amount >= 0)) return '';
  if (c.amount === 0) return T('무료', 'Free');
  return `${c.basis === 'seen' ? '' : T('약 ', '~')}${money(c.amount, c.currency)}`;
}
export function points() {
  const out = [];
  S.trip.days.forEach((d, i) => d.items.forEach(it => { if (it.place?.lat != null && it.move?.mode !== 'flight') out.push({ ...it.place, day: i, city: d.city, via: it.type === 'move' }); }));
  return out;
}
export function stats() {
  const p = points(), t = S.trip, photos = t.journal.flatMap(j => j.photos || []);
  let km = 0;
  for (let i = 1; i < p.length; i++) km += distanceKm(p[i - 1], p[i]);
  return {
    days: t.days.length, km: Math.round(km), cities: new Set(t.days.map(d => d.city).filter(Boolean)).size,
    meals: t.days.flatMap(d => d.items).filter(i => i.type === 'food').length, places: new Set(p.map(x => x.name)).size, photos: photos.length, notes: t.journal.length,
  };
}
export function project(pts, w, h, pad = 14) {
  if (!pts.length) return [];
  const k = Math.cos(pts.reduce((a, p) => a + p.lat, 0) / pts.length * Math.PI / 180);
  const xs = pts.map(p => p.lon * k), ys = pts.map(p => -p.lat);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), dx = Math.max(...xs) - x0 || 1e-3, dy = Math.max(...ys) - y0 || 1e-3;
  const s = Math.min((w - pad * 2) / dx, (h - pad * 2) / dy), ox = (w - dx * s) / 2, oy = (h - dy * s) / 2;
  return pts.map((p, i) => ({ ...p, x: ox + (xs[i] - x0) * s, y: oy + (ys[i] - y0) * s }));
}
/** For the route card: cities sit where they are, streets inside a city are enlarged so they can be seen. */
export function projectRoute(pts, w, h, pad, reach) {
  const names = [...new Set(pts.map(p => p.city || ''))], mid = names.map(c => { const g = pts.filter(p => (p.city || '') === c); return { lat: g.reduce((a, p) => a + p.lat, 0) / g.length, lon: g.reduce((a, p) => a + p.lon, 0) / g.length, g }; });
  if (names.length < 2) return project(pts, w, h, pad);
  const at = project(mid, w, h, pad + reach);
  // Neighbouring cities can land on top of each other; ease them apart.
  for (let n = 0; n < 60; n++) for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) {
    const dx = at[i].x - at[j].x || 1, dy = at[i].y - at[j].y || 1, d = Math.hypot(dx, dy), want = reach * 2.5;
    if (d < want) { const k = (want - d) / d / 4; at[i].x += dx * k; at[i].y += dy * k; at[j].x -= dx * k; at[j].y -= dy * k; }
  }
  for (const a of at) { a.x = Math.max(pad + reach, Math.min(w - pad - reach, a.x)); a.y = Math.max(pad + reach, Math.min(h - pad - reach, a.y)); }
  return pts.map(p => {
    const i = names.indexOf(p.city || ''), m = mid[i], k = Math.cos(m.lat * Math.PI / 180);
    const far = Math.max(...m.g.map(q => Math.hypot((q.lon - m.lon) * k, q.lat - m.lat))) || 1, dx = (p.lon - m.lon) * k, dy = -(p.lat - m.lat), d = Math.hypot(dx, dy) / far;
    const s = d ? Math.sqrt(d) * reach / (d * far) : 0;
    return { ...p, x: at[i].x + dx * s, y: at[i].y + dy * s };
  });
}
const LANE = ['var(--l1)', 'var(--l2)', 'var(--l3)', 'var(--l4)'];

export function syncText() {
  const c = S.cur, y = S.sync;
  if (c.demo) return ['cloud', T('예시', 'Example')];
  if (!c.keys.canEdit) return [y.online ? 'eye' : 'cloudoff', y.online ? T('보기 전용', 'View only') : T('오프라인', 'Offline')];
  if (!y.online) return ['cloudoff', y.saved ? T('오프라인', 'Offline') : T('연결되면 올려요', 'Will sync later')];
  if (c.uploads.length) return ['image', T(`사진 ${c.uploads.length}장 올리는 중`, `Sending ${c.uploads.length} photo(s)`)];
  return y.saved ? ['cloud', T('모두 저장됨', 'Saved')] : ['cloud', T('저장 중', 'Saving')];
}

const topbar = () => {
  const [ic, label] = syncText();
  return html`<header class="top"><button class="glass pill" data-act="trips" aria-label="${T('내 여행 목록', 'My trips')}">${icon('back')}</button>
    <span class="glass pill sync" id="sync">${icon(ic)}<span>${label}</span></span>
    <button class="glass pill faces" data-act="share" aria-label="${T('일행과 공유', 'People and sharing')}">${S.trip.members.slice(0, 4).map(m => face(m.id))}${icon('share')}</button></header>
    ${S.cur.demo ? html`<div class="phases glass" role="tablist">${[['before', T('여행 전', 'Before')], ['during', T('여행 중', 'During')], ['after', T('여행 후', 'After')]].map(([k, l]) => html`<button role="tab" aria-selected="${String(S.demoPhase === k)}" data-act="phase" data-v="${k}">${l}</button>`)}</div>` : ''}`;
};
const cities = () => [...new Set(S.trip.days.map(d => d.city).filter(Boolean))];
const empty = (ic, text, button) => html`<div class="empty">${icon(ic)}<p>${text}</p>${button || ''}</div>`;

// ---------- Booking ----------
/** Never search for a day that is over, here or at the destination. */
const forSearch = () => { const a = today(), b = now().date; return { people: people(), today: a > b ? a : b, lang }; };
export const refs = (kind, list) => list.map(x => `${kind}:${x.id}`).join(' ');
/** A link that leaves for a booking site. `ref`: what to ask about when the person comes back. */
const leave = (url, ref, cls, label) => html`<a class="${cls}" href="${url}" data-out="${ref}" target="_blank" rel="noopener noreferrer">${label}</a>`;
/** The site someone last picked from the full list, kept on this device: it takes the second button from then on. */
export const usual = { get: kind => { try { return localStorage.getItem('site:' + kind); } catch { return null; } }, set: (kind, id) => { try { localStorage.setItem('site:' + kind, id); } catch { /* private window */ } } };
const heads = n => T(`${n}명`, n === 1 ? '1 person' : `${n} people`);
const WHY = {
  date: T('날짜가 정해지지 않아 일반 검색으로 열려요.', 'No date yet, so this opens a plain search.'),
  place: T('정확한 위치를 몰라 일반 검색으로 열려요. 날짜는 직접 골라 주세요.', 'The exact place is unclear, so this opens a plain search. Pick the dates there.'),
  early: T('아직 예약이 열리지 않았을 수 있어 일반 검색으로 열려요.', 'Booking may not be open yet, so this opens a plain search.'),
  long: T('90박이 넘으면 예약 사이트가 받지 않아 일반 검색으로 열려요.', 'Booking sites stop at 90 nights, so this opens a plain search.'),
  many: T('인원이 많아 일반 검색으로 열려요.', 'A large group, so this opens a plain search.'),
};
/** The way to a booking's code: shows it when it is written down, otherwise offers to write it down. */
export function codeChip(refs, booked) {
  const r = receiptOf(S.trip, refs);
  if (r) return html`<button class="chip code" data-receipt="${r.id}">${icon('ticket')}<span>${r.code || T('예약 내역', 'Booking details')}</span></button>`;
  return booked && canEdit() ? html`<button class="chip" data-keep="${refs.join(' ')}">${icon('plus')}${T('예약번호 적기', 'Add the code')}</button>` : '';
}
/** Bookings needed on a day, for the moment someone stands at a counter. */
function needed(list, title) {
  return list.length ? html`<section class="card"><h2>${title}</h2><ul class="rows uses">${list.map(({ r, name, time, stay, first, tomorrow }) => html`<li><button data-receipt="${r.id}">${icon(stay ? 'stay' : r.for[0].startsWith('flight:') ? 'flight' : 'ticket')}<span><strong>${name}</strong><small>${[tomorrow && T('내일', 'Tomorrow'), time, stay && (first ? T('체크인', 'Check-in') : T('오늘 자는 곳', 'Sleeping here'))].filter(Boolean).join(' ')}</small></span>${r.code ? html`<b>${r.code}</b>` : icon('next')}</button></li>`)}</ul></section>` : '';
}
/** Everything about one finished booking, with the code large enough to hold up at a counter. */
export function receiptBody(r) {
  const t = S.trip, paid = paidFor(t, r), parts = r.for.map(x => partOf(t, x)).filter(Boolean), now_ = parts.find(x => x.checkin), bed = now_ && bedOf(now_, r), fly = parts.filter(x => x.from);
  return html`<h2>${receiptName(t, r) || T('예약', 'Booking')}</h2>
    ${bed && bed.name !== now_.name ? html`<p class="hot">${T(`이 예약은 ‘${bed.name}’ 것이에요. 지금 고른 숙소와 달라요.`, `This booking is for “${bed.name}”. Another place is chosen now.`)}</p>` : parts.some(x => (x.checkin || x.from) && stateOf(t, x) === 'moved') ? html`<p class="hot">${T('예약한 뒤 계획이 바뀌었어요. 예약한 날짜를 확인해 주세요.', 'The plan changed after this was booked. Check the dates on your booking.')}</p>` : ''}
    ${parts.length ? '' : html`<p>${T('지금 계획에는 없는 예약이에요.', 'This booking is no longer part of the plan.')}</p>`}
    ${r.code ? html`<div><p class="shout code">${r.code}</p><button class="btn" data-copy>${icon('copy')}${T('예약번호 복사', 'Copy the code')}</button></div>` : ''}
    ${r.note ? html`<p class="lead note-all">${r.note}</p>` : ''}
    ${fly.map(f => html`<div class="placebox">${icon('flight')}<span><strong>${f.from} → ${f.to}</strong><small>${f.date ? fmtDate(f.date) : ''}${f.time ? ` ${f.time}` : ''}</small></span></div>`)}
    ${bed ? html`<div class="placebox">${icon('stay')}<span><strong>${fmtRange(bed.checkin, bed.checkout)}</strong>${bed.place?.name ? html`<small>${bed.place.name}</small>` : ''}</span></div>${bed.place?.name ? html`<a class="btn" href="${wayUrl(bed.place)}" target="_blank" rel="noopener noreferrer">${icon('nav')}${T('길찾기', 'Directions')}</a>` : ''}` : ''}
    ${paid ? html`<div class="fact"><b>${money(paid.amount, paid.currency)}</b><span>${T(`${nameOf(paid.paidBy)} 님이 냈어요. 정산에 들어가 있어요.`, `Paid by ${nameOf(paid.paidBy)}. Counted in the settling up.`)}</span></div>` : ''}
    <p class="fine">${icon('lock')}${T('보기만 하는 링크로는 보이지 않아요. 인터넷이 없어도 열려요.', 'Not visible with the view link. Opens without a network.')}</p>
    ${canEdit() ? html`<button class="btn" data-edit>${icon('edit')}${T('고치기', 'Edit')}</button>` : ''}`;
}
/** Details whose flight, stay or to-do left the plan, or that no to-do leads to. Nothing written down may become unreachable. */
export function otherReceipts() {
  const t = S.trip, shown = new Set(t.bookings.flatMap(b => targetsOf(t, b).map(x => receiptOf(t, x)?.id))), left = t.receipts.filter(r => !shown.has(r.id));
  return left.length ? html`<h3>${T('그 밖의 예약', 'Other bookings')}</h3><ul class="todo">${left.map(r => html`<li><div><strong>${receiptName(t, r) || T('예약', 'Booking')}</strong><div class="chips">${codeChip(r.for, true)}</div></div></li>`)}</ul>` : '';
}
/** The buttons under one ticket or one stay: look for it, say it is booked, open what the AI found. */
function finder({ found, ref, label, when, list, extra }) {
  const states = list.map(x => stateOf(S.trip, x)), booked = states.every(s => s === 'booked'), moved = states.includes('moved');
  const links = [...new Set(list.map(x => safeUrl(x.link)).filter(Boolean))], sites = found?.sites || [], first = sites[0], mine = usual.get(ref.split(':')[0]), second = sites.slice(1).find(x => x.id === mine) || sites[1];
  return html`<div class="find">${moved ? html`<p class="hot">${list[0].options ? T('예약한 뒤 숙소나 날짜가 바뀌었어요. 예약한 내용을 확인해 주세요.', 'The place or the dates changed after this was booked. Check your booking.') : T('예약한 뒤 계획이 바뀌었어요. 예약한 날짜를 확인해 주세요.', 'The plan changed after this was booked. Check the dates on your booking.')}</p>` : ''}
    ${found ? html`<div class="${second ? 'duo' : 'solo'}">${leave(first.url, ref, 'btn main', label)}${second ? leave(second.url, ref, 'btn', second.name) : ''}</div>
      <small>${found.exact ? first.seen ? T(`가격을 본 ${first.name}에서 ${when}, ${heads(found.people)}으로 열려요. 결제하기 전에 위 가격과 같은지 보세요.`, `Opens ${first.name}, where the price was seen, for ${when}, ${heads(found.people)}. Compare with the price above before you pay.`) : T(`${first.name}에서 ${when}, ${heads(found.people)}으로 열려요.`, `Opens ${first.name} for ${when}, ${heads(found.people)}.`) : WHY[found.why]}${found.exact && found.people < people() ? T(' 인원이 많아 1명 가격으로 찾아요.', ' A large group, so it looks up the price for one.') : ''}</small>` : ''}
    <div class="chips">${canEdit() ? html`<button class="chip" data-book="${ref}" aria-pressed="${String(booked)}">${icon('check')}${booked ? T('예약함', 'Booked') : T('예약했어요', 'I booked it')}</button>` : booked ? html`<span class="chip">${icon('check')}${T('예약함', 'Booked')}</span>` : ''}
      ${codeChip(ref.split(' '), booked)}
      ${sites.length > 2 ? html`<button class="chip" data-sites="${ref}">${icon('more')}${T(`다른 사이트 ${sites.length - 2}곳`, `${sites.length - 2} more sites`)}</button>` : ''}
      ${links.map(u => leave(u, booked ? '' : ref, 'chip', html`${icon('link')}${T('AI가 준 링크', 'Link from your AI')}`))}${extra || ''}</div></div>`;
}
/** Every site for one ticket or stay, sorted by how they differ, so that nobody has to know them all. */
export function siteList(ref) {
  const refs = ref.split(' '), stay = ref.startsWith('stay:') && S.trip.stays.find(s => 'stay:' + s.id === ref), o = forSearch();
  const found = stay ? findStay(S.trip, stay, o) : findFlight(S.trip, tickets(S.trip).find(t => t.some(l => l.parts.some(f => refs.includes('flight:' + f.id)))) || [], o);
  if (!found?.exact) return '';
  const kind = stay ? 'stay' : 'flight', when = stay ? fmtRange(stay.checkin, stay.checkout) : ticketDates(found);
  const group = (title, note, list) => (list.length ? html`<section><h3>${title}</h3><small>${note}</small><ul class="rows">${list.map(x => html`<li><a href="${x.url}" data-out="${ref}" data-site="${kind}:${x.id}" target="_blank" rel="noopener noreferrer"><strong>${x.name}</strong>${icon('next')}</a></li>`)}</ul></section>` : '');
  const yes = found.sites.filter(x => (stay ? x.near : !x.book)), no = found.sites.filter(x => !yes.includes(x));
  return html`<p>${T(`모두 ${when}, ${heads(found.people)}으로 채워서 열어요.`, `Each opens with ${when} and ${heads(found.people)} filled in.`)}</p>
    ${stay ? html`${group(T('숙소 위치 근처만', 'Near this place'), T('지도에서 정한 곳 둘레만 보여 줘요.', 'Shows only what is around the point on your map.'), yes)}${group(T('도시 전체', 'The whole city'), T(`${found.area || '도시'} 전체에서 골라요.`, `Choose from all of ${found.area || 'the city'}.`), no)}`
      : html`${group(T('가격 비교', 'Compare prices'), T('여러 판매처를 한 번에 보고, 고른 곳으로 넘어가요.', 'See many sellers at once, then continue to the one you pick.'), yes)}${group(T('바로 예약', 'Book directly'), T('그 사이트에서 예약까지 끝내요.', 'Search and book on the same site.'), no)}`}`;
}
const KIND = { round: T('왕복', 'round trip'), oneway: T('편도', 'one way'), multi: T('다구간', 'multi-city') };
const ticketDates = ({ kind, legs }) => `${KIND[kind]} ${legs.length > 1 ? fmtRange(legs[0].date, legs.at(-1).date) : fmtDate(legs[0].date)}`;
const pencil = (kind, x) => (canEdit() ? html`<button class="round" data-change="${kind}:${x.id}" aria-label="${T('고치기', 'Edit')}">${icon('edit')}</button>` : '');
export function ticketCard(ticket) {
  const list = ticket.flatMap(l => l.parts), found = findFlight(S.trip, ticket, forSearch());
  return html`<section class="deal">${list.map(f => html`<div class="placebox">${icon('flight')}<span><strong>${f.from} → ${f.to}</strong><small>${f.date ? fmtDate(f.date) : ''}${f.time ? ` ${f.time}` : ''}${f.note ? `${f.date ? ' · ' : ''}${f.note}` : ''}</small>${priceLines(f, isLive(f))}</span>${pencil('flight', f)}</div>`)}
    ${finder({ found, ref: refs('flight', list), label: T('항공권 찾기', 'Find flights'), when: found?.exact ? ticketDates(found) : '', list })}</section>`;
}
export function stayCard(s, alone) {
  return html`<section class="deal"><div class="placebox">${icon('stay')}<span>${alone ? '' : html`<strong>${s.name}</strong>`}<small>${fmtRange(s.checkin, s.checkout)}</small>${s.note ? html`<small>${s.note}</small>` : ''}${priceLines(s, isLive(s))}</span>${pencil('stay', s)}</div>
    ${s.options?.length > 1 ? html`<button class="btn" data-act="choose" data-v="${s.id}">${icon('heart')}${isOpen(s) ? T(`후보 ${s.options.length}곳 비교하고 투표`, `Compare and vote on ${s.options.length}`) : T(`후보 ${s.options.length}곳 다시 보기`, `See all ${s.options.length} again`)}</button>` : ''}
    ${finder({ found: findStay(S.trip, s, forSearch()), ref: refs('stay', [s]), label: T('숙소 찾기', 'Find a place'), when: fmtRange(s.checkin, s.checkout), list: [s], extra: html`${s.place?.name ? html`<a class="chip" href="${wayUrl(s.place)}" target="_blank" rel="noopener noreferrer">${icon('nav')}${T('길찾기', 'Directions')}</a>` : ''}${!(s.options?.length > 1) && canEdit() && s.checkin >= now().date && stateOf(S.trip, s) === 'open' ? html`<button class="chip" data-newbed="${s.id}">${icon('plus')}${T('다른 후보 넣기', 'Add another place')}</button>` : ''}` })}</section>`;
}
/** What a to-do still needs: searches for flights and stays that are not booked yet. */
export function openFor(b) {
  const c = coveredBy(S.trip, b), o = forSearch();
  return { c, tickets: c.tickets.map(t => ({ t, found: findFlight(S.trip, t, o) })).filter(x => x.found), stays: c.stays.map(s => ({ s, found: findStay(S.trip, s, o) })).filter(x => x.found) };
}
function bookingButton(b) {
  if (b.done) return '';
  const { c, tickets: fly, stays: beds } = openFor(b), n = fly.length + beds.length;
  if (!partsOf(c).length) return safeUrl(b.link) ? '' : leave(findOther(S.trip, b, lang), 'booking:' + b.id, 'btn sm', T('예약할 곳 찾기', 'Find where to book'));
  if (!n) return '';
  const label = fly.length && beds.length ? T('항공권과 숙소 찾기', 'Find flights and stays') : fly.length ? T('항공권 찾기', 'Find flights') : T('숙소 찾기', 'Find a place');
  if (n > 1) return html`<button class="btn sm" data-act="find" data-v="${b.id}">${label}${icon('next')}</button>`;
  // Choose first, then book: the way to the booking site follows from the chosen place.
  if (beds[0] && isOpen(beds[0].s)) return html`<button class="btn sm" data-act="choose" data-v="${beds[0].s.id}">${T('숙소 고르기', 'Choose a place')}${icon('next')}</button>`;
  return leave((fly[0] || beds[0]).found.sites[0].url, fly.length ? refs('flight', fly[0].t.flatMap(l => l.parts)) : refs('stay', [beds[0].s]), 'btn sm', label);
}
/** Flights and stays that no to-do mentions, or whose dates moved after booking, must not be missed. */
function bookingHints() {
  const t = S.trip, parts = [...t.flights, ...t.stays], listed = new Set(t.bookings.flatMap(b => partsOf(coveredBy(t, b)))), o = forSearch();
  if (parts.some(x => stateOf(t, x) === 'moved')) return html`<button class="more" data-act="stays">${T('예약한 뒤 바뀐 날짜가 있어요', 'Some booked dates have changed')}</button>`;
  const left = [t.flights.some(f => !listed.has(f)) && tickets(t).some(x => findFlight(t, x, o)), t.stays.some(s => !listed.has(s) && findStay(t, s, o))];
  return left.some(Boolean) ? html`<button class="more" data-act="stays">${left[0] && left[1] ? T('항공권과 숙소 찾기', 'Find flights and stays') : left[0] ? T('항공권 찾기', 'Find flights') : T('숙소 찾기', 'Find places to stay')}</button>` : '';
}

// ---------- Weather ----------
const SKIES = { sun: ['sun', T('맑음', 'Sunny')], cloud: ['overcast', T('흐림', 'Cloudy')], rain: ['rain', T('비', 'Rain')], snow: ['snow', T('눈', 'Snow')], storm: ['storm', T('뇌우', 'Storms')] };
const fromNow = d => (d.date === now().date ? now().hour : 0);
/** The forecast of one day in one line. Nothing at all when there is no forecast for it. */
function skyLine(d) {
  const n = now().date, w = d.date >= n && dayWeather(weather(), S.trip, d, fromNow(d)); if (!w) return '';
  const [ic, word] = SKIES[w.kind], far = daysBetween(n, d.date) > 3;
  return html`<p class="skyline">${icon(ic)}<span>${word} ${w.high}° / ${w.low}°${w.rain >= 30 ? ` · ${w.hours ? T(`${w.hours[0]}시~${w.hours[1]}시 비 올 확률 ${w.rain}%`, `${w.rain}% chance of rain ${w.hours[0]}:00–${w.hours[1]}:00`) : T(`비 올 확률 ${w.rain}%`, `${w.rain}% chance of rain`)}` : ''}${far ? T(' · 아직 바뀔 수 있어요', ' · may still change') : ''}</span></p>`;
}
/** Where the forecast comes from and how old it is. */
function skyNote() {
  const w = weather(); if (!w) return '';
  const h = Math.floor((Date.now() - w.at) / 36e5);
  return html`<p class="fine">${w.example ? T('예시로 지어낸 날씨예요', 'Made-up weather for the example') : html`<span>${T('날씨: ', 'Weather: ')}<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · ${h ? T(`${h}시간 전 예보`, `${h} h ago`) : T('방금 받은 예보', 'just updated')}</span>`}</p>`;
}
/** Rain during a stop that is still ahead, close enough for the forecast to mean something. */
export function rainFor(it, d) {
  const n = now(), gap = daysBetween(n.date, d.date);
  if (gap < 0 || gap > 2 || (!gap && it.time && until(it) <= n.hour)) return null;
  return wetAt(weather(), it, d);
}
/** Plan B comes forward when it is likely to rain. It asks; nothing changes until someone presses. */
function rainCard(d) {
  const stops = bookedStops(S.trip), list = d.items.filter(it => helpsInRain(it) && !S.cur.kept.includes(it.id)).map(it => ({ it, w: rainFor(it, d) })).filter(x => x.w);
  return list.length ? html`<section class="card rainy"><h2>${icon(list[0].w.kind)}${list[0].w.kind === 'snow' ? T('눈이 올 것 같아요. 플랜 B로 갈까요?', 'Snow is likely. Go with plan B?') : T('비가 올 것 같아요. 플랜 B로 갈까요?', 'Rain is likely. Go with plan B?')}</h2>${list.map(({ it, w }) => html`<div class="either"><p class="sub">${it.time} ${it.title} · ${T(`비 올 확률 ${w.rain}%`, `${w.rain}% chance of rain`)}</p><strong>${it.alt.title}</strong>${it.alt.note ? html`<p>${it.alt.note}</p>` : ''}
    ${stops.get(it.id)?.booked ? html`<p class="hot">${T('원래 일정은 이미 예약했어요. 취소 조건을 먼저 확인하세요.', 'The original stop is booked. Check the cancellation terms first.')}</p>` : ''}
    ${canEdit() ? html`<div class="duo"><button class="btn main" data-act="swap" data-id="${it.id}">${icon('shuffle')}${T('플랜 B로', 'Use plan B')}</button><button class="btn" data-act="keepplan" data-id="${it.id}">${T('그대로 갈래요', 'Keep the plan')}</button></div>` : ''}</div>`)}</section>` : '';
}

// ---------- Home ----------
export function home() {
  const p = phase();
  return html`${topbar()}${p === 'before' ? before() : p === 'during' ? during() : after()}`;
}
function hero(sticker, small) {
  const t = S.trip;
  return html`<section class="hero"><h1>${t.title}</h1><p>${fmtRange(t.dates.start, t.dates.end)}${cities().length ? ` · ${cities().slice(0, 4).join(', ')}` : ''}</p>
    ${sticker ? html`<div class="sticker" aria-label="${small || ''}"><b>${sticker}</b>${small ? html`<small>${small}</small>` : ''}</div>` : ''}</section>`;
}
function before() {
  const t = S.trip, n = now(), left = daysBetween(n.date, t.dates.start);
  const todo = t.bookings.filter(b => !b.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const est = estimate(t, people()), hints = bookingHints(), bar = priceBar('', { quiet: true }); // next to what is booked first: look at the price, then book
  // The day before, and on the day itself while the destination is still in yesterday, the first bookings are at hand.
  const soon = left <= 1 ? neededOn(t, t.dates.start) : [];
  return html`${hero(T(`D-${left}`, `${left} days`), T('같은 하늘 아래', 'to the same sky'))}
  ${needed(soon, T('곧 쓸 예약', 'Bookings you need first'))}
  ${todo.length ? html`<section class="card"><h2>${T('먼저 할 일', 'Do first')}</h2><ul class="todo">${todo.slice(0, 3).map(b => bookingRow(b, n.date))}</ul>
    ${t.bookings.length > 3 ? html`<button class="more" data-act="bookings">${T(`예약 ${t.bookings.length}개 모두 보기`, `All ${t.bookings.length} bookings`)}</button>` : ''}${hints}${bar}</section>` : hints ? html`<section class="card"><h2>${T('예약', 'Bookings')}</h2>${hints}${bar}</section>` : ''}
  ${whereToSleep()}
  ${t.dateOptions.length ? dates() : ''}
  ${route()}
  ${est.total ? html`<section class="card tap" data-go="money"><h2>${T('한 사람 예상 비용', 'Estimated per person')}</h2><p class="big">${money(est.total, t.currency, true)}</p>${costBar(est)}${noPrice()}${todo.length || hints ? '' : bar}</section>` : ''}`;
}
function codes(b) {
  const targets = targetsOf(S.trip, b), have = targets.filter(x => receiptOf(S.trip, x));
  if (!have.length && !b.done) return '';
  const rest = targets.length - have.length;
  return html`<div class="chips">${have.map(x => codeChip(x))}${!rest || !b.done || !canEdit() ? '' : targets.length === 1 ? codeChip(targets[0], true) : html`<button class="chip" data-act="find" data-v="${b.id}">${icon('plus')}${T('예약번호 적기', 'Add the codes')}</button>`}</div>`;
}
export function bookingRow(b, date = now().date) {
  const left = b.due ? daysBetween(date, b.due) : null;
  const when = b.done ? T('예약함', 'Booked') : left == null ? '' : left < 0 ? T('기한 지남', 'Overdue') : left === 0 ? T('오늘까지', 'Due today') : T(`${fmtDate(b.due)}까지`, `by ${fmtDate(b.due)}`);
  return html`<li class="${b.done ? 'done' : ''}"><button class="tick" data-act="tick" data-k="booking:${b.id}" aria-pressed="${String(!!b.done)}" aria-label="${T('예약함으로 표시', 'Mark as booked')}" ${canEdit() ? '' : 'disabled'}>${b.done ? icon('check') : ''}</button>
    <div><strong>${b.title}</strong><span class="${left != null && left <= 7 && !b.done ? 'hot' : ''}">${when}${b.why && !b.done ? ` · ${b.why}` : ''}</span>${bookingButton(b)}${codes(b)}</div>
    ${safeUrl(b.link) ? html`<a class="round" href="${b.link}" data-out="${b.done ? '' : 'booking:' + b.id}" target="_blank" rel="noopener noreferrer" aria-label="${T('AI가 준 링크 열기', 'Open the link from your AI')}">${icon('link')}</a>` : ''}</li>`;
}
function dates() {
  const o = S.trip.dateOptions, r = S.trip.request || {};
  return html`<section class="card"><h2>${T('왜 이 날짜일까', 'Why these dates')}</h2>
    ${r.from && r.to ? html`<p class="sub">${T(`${fmtDate(r.from)}부터 ${fmtDate(r.to)} 사이에서 골랐어요`, `Picked between ${fmtDate(r.from)} and ${fmtDate(r.to)}`)}</p>` : ''}
    <ol class="options">${o.map(x => html`<li class="${x.chosen ? 'on' : ''}"><div class="row"><strong>${fmtRange(x.start, x.end)}</strong><span>${costText(x.cost && { ...x.cost, basis: x.cost.basis }) && money(x.cost.amount, x.cost.currency, true)}</span></div>
      ${x.score != null ? html`<div class="meter"><i style="width:${Math.max(4, Math.min(100, +x.score || 0))}%"></i></div>` : ''}<p>${x.why}</p></li>`)}</ol>${S.trip.stays.some(s => s.options) && o.some(x => x.cost) ? html`<p class="sub ruler">${T('날짜끼리 공평하게 비교하려고 비슷한 숙소로 계산한 항공+숙소 값이에요. 실제 예산은 고른 숙소로 따로 계산해요.', 'Flights plus a comparable stay, only for weighing the dates against each other. The real budget uses the place you choose.')}</p>` : ''}</section>`;
}
/** One lane per city, one row per day: easier to read than a true map, where two far cities become two dots. */
function route() {
  const t = S.trip, rows = t.days.slice(0, 14), ROW = 56, names = [...new Set(rows.map(d => d.city || ''))], lane = d => names.indexOf(d.city || ''), tint = d => LANE[lane(d) % LANE.length];
  const gap = names.length > 1 ? 72 / (names.length - 1) : 0, x = d => 14 + lane(d) * gap, y = i => i * ROW + ROW / 2;
  const line = rows.map((d, i) => (i ? `C${x(rows[i - 1])} ${y(i) - ROW * 0.45} ${x(d)} ${y(i - 1) + ROW * 0.45} ${x(d)} ${y(i)}` : `M${x(d)} ${y(0)}`)).join('');
  return html`<section class="card route"><h2>${T('이렇게 다녀요', 'The way through')}</h2><div class="split">
    ${rows.length > 1 && names.length > 1 ? html`<svg viewBox="0 0 100 ${rows.length * ROW}" width="100" height="${rows.length * ROW}" aria-hidden="true"><path pathLength="1" d="${line}"/>${rows.map((d, i) => html`<circle cx="${x(d)}" cy="${y(i)}" r="7" fill="${tint(d)}"/>`)}</svg>` : ''}
    <ol class="daylist">${rows.map((d, i) => html`<li><button data-day="${i}"><span><small>${fmtDate(d.date, { month: 'numeric', day: 'numeric' })} ${weekday(d.date)}${d.city ? html` · <b style="color:${tint(d)}">${d.city}</b>` : ''}</small>${d.title || T(`${i + 1}일째`, `Day ${i + 1}`)}</span></button></li>`)}</ol></div>
    ${t.days.length > 14 ? html`<button class="more" data-go="days">${T(`${t.days.length}일 모두 보기`, `All ${t.days.length} days`)}</button>` : ''}</section>`;
}
/** When a stop ends, on a clock that runs past midnight. */
export const until = x => { const a = hourOf(x.time), b = hourOf(x.end || x.time); return b < a ? b + 24 : b; };
/** The entry for a date, or the last one before it: long trips may skip days. */
export const dayAt = date => Math.max(0, S.trip.days.findLastIndex(d => d.date <= date));
function during() {
  const t = S.trip, n = now(), i = dayAt(n.date), d = t.days[i];
  if (!d) return hero();
  const timed = d.items.filter(x => x.time), next = timed.find(x => hourOf(x.time) > n.hour), cur = [...timed].reverse().find(x => hourOf(x.time) <= n.hour && (x.end ? until(x) > n.hour : true));
  const focus = (cur || next) && atHotel(cur || next, d), spent = settle({ ...t, expenses: t.expenses.filter(e => e.date === n.date) }).total / people();
  const tmr = t.days[i + 1], left = d.items.filter(x => !x.time || x === cur || until(x) >= n.hour);
  const use = [...neededOn(t, n.date), ...(n.hour >= 18 ? neededOn(t, addDays(n.date, 1)).filter(x => !x.stay).map(x => ({ ...x, tomorrow: true })) : [])];
  return html`<section class="hero small"><p>${T(`${dayNumber(n.date)}일째`, `Day ${dayNumber(n.date)}`)} · ${d.city || ''}</p><h1>${d.title}</h1>${d.date === n.date ? skyLine(d) : ''}</section>
  ${focus ? html`<section class="card now tap" data-item="${focus.id}">${swatch(hourOf(focus.time), TYPES[focus.type]?.[0])}<p class="sub">${cur ? T('지금', 'Now') : T('다음', 'Next')} · ${focus.time}${focus.end ? `–${focus.end}` : ''}</p><h2>${focus.title}</h2>${focus.note ? html`<p>${focus.note}</p>` : ''}
    ${focus.place?.name ? html`<a class="btn" href="${wayUrl(focus.place)}" target="_blank" rel="noopener noreferrer">${icon('nav')}${T('길찾기', 'Directions')}</a>` : ''}
    ${cur && next ? html`<p class="then">${icon('clock')}${next.time} ${next.title}</p>` : ''}</section>` : html`<section class="card"><h2>${T('오늘 일정은 끝났어요', 'That was today')}</h2><p class="sub">${tmr ? T(`내일은 ${tmr.title}`, `Tomorrow: ${tmr.title}`) : ''}</p></section>`}
  ${d.date === n.date ? rainCard(d) : ''}
  ${needed(use, T('오늘 쓸 예약', 'Bookings for today'))}
  ${canEdit() ? html`<div class="duo"><button class="card tap" data-act="record" data-day="${i}">${icon('camera')}<strong>${T('사진 한 장, 한 줄', 'One photo, one line')}</strong></button>
    <button class="card tap" data-act="spend">${icon('wallet')}<strong>${T('쓴 돈 적기', 'Add spending')}</strong><small>${spent ? T(`오늘 1인 ${money(spent, t.currency, true)}`, `Today ${money(spent, t.currency, true)} each`) : ''}</small></button></div>` : ''}
  <section class="card"><h2>${T('오늘 남은 일정', 'Rest of today')}</h2>${left.length ? html`<ol class="mini">${left.map(x => html`<li><button data-item="${x.id}"><time>${x.time || '·'}</time>${x.title}</button></li>`)}</ol>` : html`<p class="sub">${T('남은 일정이 없어요', 'Nothing left for today')}</p>`}${canEdit() && left.some(x => x.time) ? html`<button class="btn sm slip" data-act="late" data-day="${i}">${icon('clock')}${T('늦어졌어요, 일정 미루기', 'Running late? Move the rest')}</button>` : ''}<button class="more" data-day="${i}">${T('오늘 전체 보기', 'See the whole day')}</button></section>
  ${t.phrases.length ? html`<button class="card tap line" data-act="phrases">${icon('talk')}<strong>${T('보여 주는 한마디', 'Phrases to show')}</strong>${icon('next')}</button>` : ''}
  ${d.date === n.date ? skyNote() : ''}`;
}
function after() {
  const t = S.trip, s = stats(), pics = t.journal.filter(j => j.photos?.length).slice(0, 5);
  return html`${hero(T('다녀왔어요', 'We went!'))}
  ${pics.length ? html`<button class="pile" data-act="studio" aria-label="${T('여행 카드 만들기', 'Make trip cards')}">${pics.map((j, i) => html`<span class="print" style="--r:${[-7, 5, -3, 8, -5][i]}deg;--i:${i}"><img data-photo="${j.photos[0].id}" alt=""></span>`)}</button>` : ''}
  <section class="card cta"><h2>${T('이번 여행, 예쁘게 남기기', 'Keep this one')}</h2><p>${T('적어 둔 사진과 한 줄로 인스타그램 게시물과 스토리 크기의 카드를 만들어요.', 'Turn your photos and lines into cards sized for posts and stories.')}</p><button class="btn main" data-act="studio">${icon('image')}${T('여행 카드 만들기', 'Make trip cards')}</button></section>
  <section class="card nums"><div><b>${s.days}</b>${T('일', 'days')}</div><div><b>${s.places}</b>${T('곳', 'places')}</div><div><b>${s.meals}</b>${T('끼', 'meals')}</div><div><b>${s.photos}</b>${T('장', 'photos')}</div></section>
  ${route()}`;
}

// ---------- Days ----------
export function days() {
  const t = S.trip;
  if (!t.days.length) return html`${topbar()}${empty('days', T('아직 일정이 없어요', 'No days yet'))}`;
  if (S.day == null) S.day = phase() === 'during' ? dayAt(now().date) : 0;
  S.day = Math.min(S.day, t.days.length - 1);
  const d = t.days[S.day], stay = t.stays.find(s => s.checkin <= d.date && d.date < s.checkout), stops = bookedStops(t), sky = skyLine(d);
  return html`${topbar()}<nav class="strip" aria-label="${T('날짜', 'Days')}">${t.days.map((x, i) => html`<button data-day="${i}" aria-current="${i === S.day ? 'true' : 'false'}"><small>${weekday(x.date)}</small>${+x.date.slice(8)}</button>`)}</nav>
  <section class="dayhead"><p>${T(`${S.day + 1}일째`, `Day ${S.day + 1}`)} · ${fmtDate(d.date)}${d.city ? ` · ${d.city}` : ''}</p><h1>${d.title || T(`${S.day + 1}일째`, `Day ${S.day + 1}`)}</h1>${sky}</section>
  ${rainCard(d)}
  ${d.note ? html`<p class="card notice">${d.note}</p>` : ''}
  ${t.stays.filter(s => stayDays(s, d.date) && offPlan(s)).map(s => html`<div class="card notice">${offNote(s)}</div>`)}
  <ol class="line">${d.items.map(it => itemCard(atHotel(it, d), stops.get(it.id), rainFor(it, d)))}</ol>
  ${!d.items.length ? empty('sight', T('비어 있는 날이에요. 그대로 두어도 좋아요.', 'An empty day. That can be a plan too.')) : ''}
  ${stay ? html`<button class="card tap line" data-stay="${stay.id}" data-hour="23">${swatch(23, 'stay')}<span><strong>${stay.name}</strong><small>${T('오늘 자는 곳', 'Sleeping here')}${isOpen(stay) ? T(` · 후보 ${stay.options.length}곳`, ` · ${stay.options.length} candidates`) : ''}</small></span></button>` : ''}
  ${canEdit() ? html`<div class="acts"><button class="btn" data-act="additem">${icon('plus')}${T('일정 추가', 'Add a stop')}</button><button class="btn" data-act="record" data-day="${S.day}">${icon('camera')}${T('기록 남기기', 'Add a record')}</button>${d.items.some(x => x.time) && phase() !== 'after' ? html`<button class="btn" data-act="late" data-day="${S.day}">${icon('clock')}${T('일정 미루기', 'Running late')}</button>` : ''}</div>` : ''}${sky ? skyNote() : ''}`;
}
function itemCard(it, stop, wet) {
  const h = hourOf(it.time), v = S.trip.votes[it.id] || {}, likes = Object.keys(v).filter(k => v[k] > 0), mine = likes.includes(S.cur.me);
  return html`<li data-hour="${h}">${it.move && it.type !== 'move' ? html`<div class="hop">${icon(it.move.mode)}${MOVES[it.move.mode]}${it.move.minutes ? ` ${mins(it.move.minutes)}` : ''}</div>` : ''}
    <article class="card item"><button class="open" data-item="${it.id}"><span class="when"><b>${it.time || T('언제든', 'Any')}</b>${it.end ? html`<small>${it.end}</small>` : ''}</span>
      <span class="what"><strong>${it.title}</strong>${it.place?.name && it.place.name !== it.title ? html`<small>${it.place.name}</small>` : ''}${it.note ? html`<span class="note">${it.note}</span>` : ''}
      <span class="tags">${wet ? html`<i class="wet">${icon(wet.kind)}${wet.rain}%</i>` : ''}${stop?.booked ? html`<i>${icon('check')}${T('예약함', 'Booked')}</i>` : ''}${it.cost ? html`<i>${costText(it.cost)}</i>` : ''}${it.alt ? html`<i>${icon('shuffle')}${it.alt.was ? T('바꾼 일정', 'Swapped') : T('플랜 B', 'Plan B')}</i>` : ''}</span></span>${swatch(h, it.type === 'move' && it.move ? it.move.mode : TYPES[it.type]?.[0])}</button>
      ${it.type === 'move' ? '' : html`<button class="like ${mine ? 'on' : ''}" data-act="like" data-id="${it.id}" aria-pressed="${String(mine)}" aria-label="${T('좋아요', 'Like')}">${likes.length ? html`<span>${likes.slice(0, 3).map(m => face(m, 'xs'))}</span>` : ''}${icon('heart')}</button>`}</article></li>`;
}

// ---------- Money ----------
const CATS = { flights: T('항공', 'Flights'), stays: T('숙소', 'Stays'), food: T('식사', 'Food'), activity: T('구경·체험', 'Sights'), transport: T('교통', 'Transport'), other: T('그 밖', 'Other') };
const CATC = { flights: '#2F6FDE', stays: '#7A5BC7', food: '#E4573D', activity: '#0E8F7E', transport: '#C97A00', other: '#7C86A5' };
function costBar(e) {
  const list = Object.keys(CATS).filter(k => e[k] > 0);
  return html`<div class="stack" aria-hidden="true">${list.map(k => html`<i style="flex:${e[k] / e.total};background:${CATC[k]}"></i>`)}</div>
    <ul class="legend">${list.map(k => html`<li><i style="background:${CATC[k]}"></i>${CATS[k]}<b>${money(e[k], S.trip.currency, true)}</b></li>`)}</ul>`;
}
/** Small currencies are quoted per 100 or more, as people do: "100 JPY = 940원", not "1 VND = 0원". */
function rateText(c, r, home) {
  const per = [1, 100, 1000, 10000, 100000].find(n => r * n >= (['KRW', 'JPY', 'VND', 'IDR', 'CLP'].includes(home) ? 10 : 1)) || 1;
  return `${per.toLocaleString()} ${c} = ${money(r * per, home)}`;
}
export function moneyView() {
  const t = S.trip, est = estimate(t, people()), s = settle(t), per = s.total / people(), cap = t.budget?.amount;
  const plan = html`<section class="card"><h2>${T('한 사람 예상 비용', 'Estimated per person')}</h2><p class="big">${money(est.total, t.currency, true)}</p>${est.total ? costBar(est) : ''}${noPrice()}
    ${cap && canEdit() ? html`<p class="sub">${est.total <= cap ? T(`예산 ${money(cap, t.currency, true)}보다 ${money(cap - est.total, t.currency, true)} 여유 있어요`, `${money(cap - est.total, t.currency, true)} under the ${money(cap, t.currency, true)} budget`) : T(`예산 ${money(cap, t.currency, true)}을 ${money(est.total - cap, t.currency, true)} 넘어요`, `${money(est.total - cap, t.currency, true)} over the ${money(cap, t.currency, true)} budget`)}</p>` : ''}
    ${Object.keys(t.rates || {}).length ? html`<p class="sub">${Object.entries(t.rates).map(([c, r]) => rateText(c, r, t.currency)).join(' · ')}</p>` : ''}${priceBar('', { quiet: true })}</section>`;
  if (!canEdit()) return html`${topbar()}<section class="hero small"><h1>${T('돈', 'Money')}</h1></section>${plan}`;
  return html`${topbar()}<section class="hero small"><p>${T('지금까지 함께 쓴 돈', 'Spent together so far')}</p><h1>${money(s.total, t.currency)}</h1>${s.total ? html`<p>${T(`한 사람 ${money(per, t.currency, true)}`, `${money(per, t.currency, true)} each`)}</p>` : ''}</section>
  ${t.members.length < 1 ? html`<section class="card"><p>${T('정산하려면 일행 이름이 필요해요.', 'Add people to split costs.')}</p><button class="btn" data-act="share">${icon('users')}${T('일행 추가', 'Add people')}</button></section>` : ''}
  ${t.expenses.length ? html`<section class="card"><h2>${T('이렇게 주고받으면 끝', 'To settle up')}</h2>${s.transfers.length ? html`<ul class="pay">${s.transfers.map(x => html`<li>${face(x.from)}<span>${nameOf(x.from)}</span>${icon('next')}${face(x.to)}<span>${nameOf(x.to)}</span><b>${money(x.amount, t.currency)}</b></li>`)}</ul>` : html`<p class="sub">${T('서로 줄 돈이 없어요', 'Nobody owes anything')}</p>`}${s.unknown ? html`<p class="hot">${T(`환율이 없어서 ${s.unknown}건은 빠졌어요`, `${s.unknown} left out: no exchange rate`)}</p>` : ''}</section>` : ''}
  <div class="acts"><button class="btn main" data-act="spend">${icon('plus')}${T('쓴 돈 적기', 'Add spending')}</button></div>
  ${t.expenses.length ? html`<section class="card"><h2>${T('쓴 내역', 'Spending')}</h2><ul class="exp">${t.expenses.map(e => html`<li><button data-expense="${e.id}">${face(e.paidBy)}<span><strong>${e.title}</strong><small>${e.date ? fmtDate(e.date) : ''}</small></span><b>${money(e.amount, e.currency)}</b></button></li>`)}</ul></section>` : ''}
  ${plan}<p class="fine">${icon('lock')}${T('쓴 돈과 예산은 고칠 수 있는 링크를 가진 사람에게만 보여요.', 'Spending and budget are visible only with the edit link.')}</p>`;
}

// ---------- Records ----------
export function records() {
  const t = S.trip, by = t.days.map((d, i) => ({ d, i, list: t.journal.filter(j => j.day === d.id) })),
    lost = t.journal.filter(j => !t.days.some(d => d.id === j.day)), has = t.journal.length > 0;
  // The plan may lose a day later; what people wrote on it must not disappear with it.
  if (lost.length) by.push({ d: { city: T('날짜 없음', 'No day') }, i: null, list: lost });
  return html`${topbar()}<section class="hero small"><p>${T('사진 한 장, 한 줄이면 충분해요', 'One photo and one line is enough')}</p><h1>${T('기록', 'Records')}</h1></section>
  ${has ? html`<button class="card tap line" data-act="studio">${icon('image')}<strong>${T('여행 카드 만들기', 'Make trip cards')}</strong>${icon('next')}</button>` : ''}
  ${!has ? empty('camera', T('여행하면서 하나씩 남겨 보세요. 끝나면 SNS에 올릴 카드로 만들어 드려요.', 'Leave one each day. Afterwards they become cards you can post.')) : ''}
  ${canEdit() ? html`<div class="acts"><button class="btn" data-act="record" data-day="${phase() === 'during' ? dayAt(now().date) : phase() === 'after' ? t.days.length - 1 : 0}">${icon('camera')}${T('기록 남기기', 'Add a record')}</button></div>` : ''}
  <div class="prints">${by.flatMap(({ d, i, list }) => list.map(j => html`<button class="print" data-journal="${j.id}">${j.photos?.length ? html`<span class="ph" style="aspect-ratio:${+j.photos[0].w || 4}/${+j.photos[0].h || 5}"><img data-photo="${j.photos[0].id}" alt="">${j.photos.length > 1 ? html`<em>+${j.photos.length - 1}</em>` : ''}</span>` : ''}<small class="pd">${i == null ? '' : html`${T(`${i + 1}일째`, `Day ${i + 1}`)} · `}${d.city || d.title || fmtDate(d.date)}</small><span class="cap">${j.text}</span><small>${face(j.by, 'xs')}${nameOf(j.by)}${j.private ? icon('lock') : ''}</small></button>`))}</div>`;
}

// ---------- More ----------
export function more() {
  const t = S.trip, packed = t.packing.filter(p => p.done).length, row = (act, ic, label, sub) => html`<li><button data-act="${act}">${icon(ic)}<span><strong>${label}</strong>${sub ? html`<small>${sub}</small>` : ''}</span>${icon('next')}</button></li>`;
  return html`${topbar()}<section class="hero small"><h1>${T('더보기', 'More')}</h1></section>
  <section class="card"><ul class="rows">${row('share', 'users', T('일행과 공유', 'People and sharing'), t.members.map(m => m.name).join(', '))}
    ${row('bookings', 'ticket', T('예약', 'Bookings'), t.bookings.length ? T(`${t.bookings.filter(b => b.done).length}/${t.bookings.length} 완료`, `${t.bookings.filter(b => b.done).length} of ${t.bookings.length} done`) : '')}
    ${row('packing', 'bag', T('준비물', 'Packing'), t.packing.length ? T(`${packed}/${t.packing.length} 챙김`, `${packed} of ${t.packing.length} packed`) : '')}
    ${t.phrases.length ? row('phrases', 'talk', T('보여 주는 한마디', 'Phrases to show')) : ''}
    ${t.stays.length || t.flights.length ? row('stays', 'stay', T('항공과 숙소', 'Flights and stays')) : ''}</ul></section>
  ${canEdit() ? html`<section class="card"><ul class="rows">${row('ai', 'wand', T('AI에게 고쳐 달라고 하기', 'Ask your AI to change it'), T('투표와 기록은 그대로 남아요', 'Votes and records stay'))}
    ${row('history', 'undo', T('바뀐 것과 되돌리기', 'Changes and undo'))}</ul></section>` : ''}
  <section class="card"><ul class="rows">${row('sources', 'book', T('참고한 자료', 'Sources'), t.sources.length ? T(`${t.sources.length}곳`, `${t.sources.length}`) : '')}${row('settings', 'globe', T('언어, 백업, 저장 방식', 'Language, backup, storage'))}</ul></section>`;
}
export { empty };
export const nextDay = d => addDays(d, 1);
export { me };
