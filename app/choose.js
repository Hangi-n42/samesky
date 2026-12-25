// Choosing where to sleep, together: the candidates of one stay, the votes, and what follows from the choice.
import { T, html, icon, safeUrl, fmtRange, money } from './lib.js';
import { S, canEdit, now } from './state.js';
import { people, face, costText } from './views.js';
import { priceBar, priceNote } from './prices.js';
import { estimate, perPerson } from '../core/format.js';
import { stateOf, cityOf } from '../core/booking.js';
import { nearness, extra, votesFor, tally, undecided, offPlan, hotelAt } from '../core/stays.js';

const STYLE = { value: T('가성비', 'Good value'), location: T('위치 좋은 곳', 'Great location'), special: T('특별한 곳', 'Something special') };
const far = km => (km < 0.95 ? `${Math.max(50, Math.round(km * 20) * 50)}m` : `${km < 10 ? km.toFixed(1) : Math.round(km)}km`);
/** 로 or 으로, by the last letter of a Korean name. */
export const ro = s => { const c = s.trim().charCodeAt(s.trim().length - 1) - 0xAC00; return c >= 0 && c < 11172 && c % 28 && c % 28 !== 8 ? '으로' : '로'; };
export const signed = v => `${v < 0 ? '−' : '+'}${money(Math.abs(v), S.trip.currency, true)}`;
const cityLine = s => { const c = cityOf(S.trip, s); return `${c && S.trip.stays.length > 1 ? `${c} · ` : ''}${fmtRange(s.checkin, s.checkout)}`; };
export const isOpen = s => undecided(S.trip, s, now().date);

/** Chosen places without a price: the total would look cheaper than it is. */
const unpriced = () => S.trip.stays.filter(s => s.options && perPerson(S.trip, s.cost, people()) == null);
export const noPrice = () => {
  const [x] = unpriced();
  return x ? html`<p class="hot">${T(`‘${x.name}’ 가격을 몰라서 빠져 있어요. 실제로는 더 들어요.`, `Leaves out “${x.name}”: no price yet. The real total is higher.`)}</p>` : '';
};

function verdict(s, open) {
  const t = S.trip, { voters, top, most } = tally(t, s);
  if (t.members.length < 2 || !open || s.options.length < 2) return '';
  if (!voters) return canEdit() ? T('마음에 드는 곳에 하트를 눌러 주세요. 여러 곳에 눌러도 돼요.', 'Tap the heart on the ones you like. More than one is fine.') : '';
  if (top.length > 1) return T(`${top.map(o => `‘${o.name}’`).join(', ')}, 표가 똑같아요. 이야기해 보고 고르세요.`, `${top.map(o => `“${o.name}”`).join(' and ')} are level. Talk it over, then choose.`);
  return top[0].id === s.pick ? T(`고른 숙소가 표도 가장 많아요 (${most}표).`, `The chosen place also has the most votes (${most}).`) : T(`‘${top[0].name}’에 표가 가장 많아요 (${most}표).`, `“${top[0].name}” has the most votes (${most}).`);
}
/** One candidate. Price, distance and votes always sit in the same place, so the eye can run down the list. */
function bed(s, o, { open, booked }) {
  const t = S.trip, n = people(), on = o.id === s.pick, edit = canEdit() && open, each = perPerson(t, o.cost, n), more = on ? null : extra(t, s, o, n), km = nearness(t, s, o);
  const likes = votesFor(t, o.id), mine = likes.includes(S.cur.me), rough = o.cost?.basis !== 'seen';
  return html`<li class="${on ? 'on' : ''}"><span class="tags">${on ? html`<i class="picked">${icon('check')}${booked ? T('예약함', 'Booked') : T('고른 숙소', 'Chosen')}</i>` : ''}${STYLE[o.style] ? html`<i>${STYLE[o.style]}</i>` : ''}</span>
    <div class="row name"><strong>${o.name}</strong><b>${each == null ? costText(o.cost) : `${rough ? T('약 ', '~') : ''}${money(each, t.currency, true)}`}</b></div>
    <div class="row"><small>${km != null ? T(`일정까지 보통 ${far(km)}`, `${far(km)} to your plans`) : o.place?.lat == null ? T('위치 모름', 'Location unknown') : ''}</small><small>${each == null ? '' : more == null || Math.abs(more) < 1 ? T('1인, 전체 숙박', 'each, whole stay') : T(`1인 ${signed(more)}`, `${signed(more)} each`)}</small></div>
    ${o.why ? html`<p>${o.why}</p>` : ''}${!o.cost && !o.tried ? /확인 못|not checked/i.test(o.note || '') ? '' : html`<p class="proof">${T('가격 확인 못 함', 'Price not checked')}</p>` : rough && !o.tried && !o.cost?.moved ? '' : html`<p class="proof price">${priceNote(o, open && !booked)}</p>`}${rough && o.note && !(o.tried && /^\s*(가격 확인 못|price not checked)/i.test(o.note)) ? html`<p class="proof">${o.note}</p>` : ''}
    <div class="row do"><button class="vote ${mine ? 'on' : ''}" data-act="like" data-id="${o.id}" aria-pressed="${String(mine)}" aria-label="${T(`${o.name}에 투표`, `Vote for ${o.name}`)}" ${edit ? '' : 'disabled'}>${icon('heart')}${likes.length ? html`<span>${likes.slice(0, 5).map(m => face(m, 'xs'))}</span>` : edit ? T('투표', 'Vote') : ''}</button>
      <span>${edit ? html`<button class="round" data-editbed="${o.id}" aria-label="${T(`${o.name} 고치기`, `Edit ${o.name}`)}">${icon('edit')}</button>` : ''}${safeUrl(o.link) ? html`<a class="btn sm" href="${o.link}" target="_blank" rel="noopener noreferrer" aria-label="${T(`${o.name} 링크 열기`, `Open the link to ${o.name}`)}">${T('보기', 'View')}</a>` : ''}${on ? (booked || !open ? '' : html`<button class="btn sm main" data-tobook>${T('예약하러 가기', 'Go and book')}</button>`) : edit ? html`<button class="btn sm" data-pick="${o.id}">${T('이 숙소로', 'Choose this')}</button>` : ''}</span></div></li>`;
}
export function chooser(s) {
  const t = S.trip, est = estimate(t, people()).total, cap = canEdit() && t.budget?.amount, booked = stateOf(t, s) === 'booked', open = s.checkin >= now().date;
  const { voters } = tally(t, s), group = t.members.length > 1, word = booked ? '' : verdict(s, open);
  return html`<div class="tally"><p>${cityLine(s)}${group && voters ? T(` · ${t.members.length}명 중 ${voters}명 투표`, ` · ${voters} of ${t.members.length} voted`) : ''}</p>${word ? html`<p class="word">${word}</p>` : ''}</div>
    <ol class="beds">${s.options.map(o => bed(s, o, { open, booked }))}</ol>
    ${priceBar('stay:' + s.id)}
    ${offNote(s)}
    ${canEdit() && open ? html`<button class="btn" data-newbed="${s.id}">${icon('plus')}${T('다른 후보 넣기', 'Add another place')}</button>` : ''}
    <div class="fact"><b>${T('1인 ', '')}${money(est, t.currency, true)}${T('', ' each')}</b><span>${T('고른 숙소로 계산한 여행 전체 비용', 'The whole trip with the chosen place')}${cap ? html` · <span class="${est > cap ? 'hot' : ''}">${est > cap ? T(`예산보다 ${money(est - cap, t.currency, true)} 많아요`, `${money(est - cap, t.currency, true)} over budget`) : T(`예산보다 ${money(cap - est, t.currency, true)} 적어요`, `${money(cap - est, t.currency, true)} under budget`)}</span>` : ''}</span>${noPrice()}</div>
    <p class="fine">${s.options.some(o => o.cost && o.cost.basis !== 'seen') ? T('‘약’이 붙은 가격은 어림한 값이니 예약 전에 확인하세요. ', 'Prices with “~” are estimates: check before booking. ') : ''}${T('거리는 직선으로 재요.', 'Distances are in a straight line.')}</p>`;
}
/** Travel times still belong to the place the days were planned around. Said where people would act on them. */
export function offNote(s) {
  const off = offPlan(s); if (!off) return '';
  return html`<div class="off"><p>${off.km == null ? T(`일정의 이동 시간은 아직 ‘${off.from.name}’ 기준이에요. 새 숙소의 위치를 몰라서 얼마나 달라지는지 알 수 없어요.`, `Travel times still assume “${off.from.name}”. The new place has no location, so the difference is unknown.`)
    : T(`일정의 이동 시간은 아직 ‘${off.from.name}’ 기준이에요. 새 숙소는 거기서 ${far(off.km)} 떨어져 있어서 아침 첫 이동과 돌아오는 길이 달라져요.`, `Travel times still assume “${off.from.name}”. The new place is ${far(off.km)} away, so the first trip of the day and the way back will differ.`)}</p>
    ${canEdit() ? html`<div class="chips"><button class="chip" data-refit="${s.id}">${icon('wand')}${T('AI에게 맞춰 달라고 하기', 'Ask your AI to adjust')}</button><button class="chip" data-fits="${s.id}">${T('이대로 괜찮아요', 'Fine as it is')}</button></div>` : ''}</div>`;
}
/** On the home screen until it is booked: the group finds the question where it opens the trip. */
export function whereToSleep() {
  const t = S.trip, list = t.stays.filter(isOpen), group = t.members.length > 1; if (!list.length) return '';
  return html`<section class="card"><h2>${T('어디서 잘까요?', 'Where to sleep?')}</h2><ul class="rows">${list.slice(0, 4).map(s => {
    const { voters } = tally(t, s), waiting = group && canEdit() && !s.options.some(o => votesFor(t, o.id).includes(S.cur.me));
    return html`<li><button data-act="choose" data-v="${s.id}">${icon('stay')}<span><strong>${s.name}</strong><small>${cityLine(s)}</small><small class="${waiting ? 'hot' : ''}">${T(`후보 ${s.options.length}곳`, `${s.options.length} candidates`)}${waiting ? T(' · 내 표를 기다려요', ' · waiting for your vote') : group && voters ? T(` · ${t.members.length}명 중 ${voters}명 투표`, ` · ${voters} of ${t.members.length} voted`) : ''}</small></span>${icon('next')}</button></li>`;
  })}</ul>${list.length > 4 ? html`<button class="more" data-act="stays">${T(`숙소 ${list.length}곳 모두 보기`, `All ${list.length} stays`)}</button>` : ''}</section>`;
}
/** A stop at the hotel follows the chosen place. */
export function atHotel(it, day) {
  const s = hotelAt(S.trip, day, it);
  return s ? { ...it, place: { ...s.place, name: s.place?.name || s.name } } : it;
}
