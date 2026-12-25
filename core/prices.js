// Checking prices again before booking: what to ask an AI, and what of its answer may touch the plan. Pure functions.
// Only `cost` and `tried` of a flight, a stay or a candidate are ever written, so days, votes, bookings and records stay as they are.
import { isDate, addDays, daysBetween, perPerson, num, asDate, asLink } from './format.js';
import { tickets, findFlight, findStay, stateOf, cityOf } from './booking.js';
import { undecided } from './stays.js';

export const PRICES = 'samesky-prices/1';
/** Days after which a price is worth another look. */
export const FRESH = 3;

/** A short mark of what the price is for. The answer carries it back, so a price never lands on other dates, another place or another head count. */
function mark(v) {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(JSON.stringify(v))) h = Math.imul(h ^ c, 0x01000193) >>> 0;
  return h.toString(36);
}

/** A ticket as it is priced: a flight without a price of its own belongs to the one before it ("included in the outbound fare"). */
function fares(ticket) {
  const parts = ticket.flatMap(l => l.parts), out = [];
  for (const f of parts) if (!out.length || (f.cost && out.at(-1).some(x => x.cost))) out.push([f]); else out.at(-1).push(f);
  return out;
}

/**
 * Everything whose price can still change: [{ ref, id, kind, x, parts | stay, on }]. Left out: what is booked, over, without a date
 * or not on sale yet. `x` holds the price, `on` says that the trip uses it now (not a candidate that was not chosen).
 */
export function priced(trip, { people = 1, today }) {
  const out = [], o = { people, today };
  for (const t of tickets(trip)) {
    const found = findFlight(trip, t, o); if (!found || ['date', 'early'].includes(found.why)) continue;
    for (const parts of fares(t)) {
      if (parts.some(f => stateOf(trip, f) !== 'open' || f.date < today)) continue;
      const x = parts.find(f => f.cost) || parts[0], ref = 'flight:' + x.id;
      out.push({ ref, kind: 'flight', x, parts, on: true, id: `${ref}|${mark([people, ...parts.map(f => [f.from, f.to, f.date, f.time || ''])])}` });
    }
  }
  for (const s of trip.stays || []) {
    if (stateOf(trip, s) !== 'open') continue;
    const found = findStay(trip, s, o); if (!found || found.why === 'early') continue;
    const list = !s.options ? [s] : undecided(trip, s, today) ? s.options : s.options.filter(b => b.id === s.pick);
    for (const x of list) {
      const ref = (s.options ? 'bed:' : 'stay:') + x.id;
      out.push({ ref, kind: 'stay', x, stay: s, on: !s.options || x.id === s.pick, id: `${ref}|${mark([people, x.name, s.checkin, s.checkout])}` });
    }
  }
  return out;
}

/** How much a price can be relied on now: { seen, age, old, moved, heads }. `old`: worth another look. */
export function trust(x, { people, today }) {
  const c = x.cost, seen = c?.basis === 'seen' && !c.moved, age = seen && isDate(c.checked) ? Math.max(0, daysBetween(c.checked, today)) : null;
  const heads = seen && c.people > 0 && c.people !== people ? c.people : null;
  return { seen, age, moved: !!c?.moved, heads, old: !seen || age == null || age >= FRESH || !!heads };
}

/** The change per person since the price was first read, or null when the two cannot be compared. */
export function drift(trip, cost, people) {
  const f = cost?.first;
  // `to` ties the first price to the one it was compared with: when somebody writes a new price, the old comparison is void.
  if (cost?.basis !== 'seen' || !(f?.amount > 0) || f.to !== cost.amount) return null;
  const now = perPerson(trip, cost, people), then = perPerson(trip, { ...cost, amount: f.amount }, people);
  return now == null || then == null ? null : { by: now - then, since: f.checked };
}

/** Prices of the parts the trip uses, in one glance: { count, unseen, old, oldest, by }. */
export function overview(trip, o) {
  const list = priced(trip, o), on = list.filter(p => p.on), t = on.map(p => trust(p.x, o)), dates = on.filter((p, i) => t[i].seen && isDate(p.x.cost.checked)).map(p => p.x.cost.checked).sort();
  const by = on.map(p => drift(trip, p.x.cost, o.people)).filter(Boolean);
  return { count: list.length, unseen: t.filter(x => !x.seen).length, old: t.filter(x => x.old).length, oldest: dates[0] || null, by: by.length ? by.reduce((a, b) => a + b.by, 0) : null };
}

// ---- the request ----
const MONEY = /(?:[₩$€£¥]|\b(?:KRW|USD|EUR|JPY|GBP))\s*\d[\d,.]*(?:\s*만)?|\d[\d,.]*\s*(?:만|천)?\s*(?:원|엔|유로|달러|KRW|USD|EUR|JPY|GBP)(?![A-Za-z])/gi;
const UNCHECKED = /^\s*(가격 확인 못|price not checked)/i;
/** Words that tell which flight or room it was. The old price is taken out: an AI that sees it may simply repeat it. */
const known = x => (x.cost?.offer || (UNCHECKED.test(x.note || '') ? '' : x.note) || '').replace(MONEY, '…').slice(0, 300).trim();

/** The request in words, and the exact shape of the answer. `tag` names the trip without giving access to it. */
export function priceRequest(trip, list, { people, lang = 'en', tag, guide, raw }) {
  const ko = lang === 'ko', T = (a, b) => (ko ? a : b), each = c => c?.for !== 'group';
  const line = (p, i) => {
    const { x, stay: s } = p, was = known(x), cur = x.cost?.currency || trip.currency, unit = p.kind === 'flight' ? '' : T('전체 숙박, ', 'whole stay, ');
    const what = s ? T(`숙소 ‘${x.name}’${cityOf(trip, s) ? ` (${cityOf(trip, s)})` : ''}, ${s.checkin} ~ ${s.checkout} (${daysBetween(s.checkin, s.checkout)}박)`, `Stay "${x.name}"${cityOf(trip, s) ? ` (${cityOf(trip, s)})` : ''}, ${s.checkin} to ${s.checkout} (${daysBetween(s.checkin, s.checkout)} nights)`)
      : `${T('항공권 ', 'Flights ')}${p.parts.map(f => `${f.from} → ${f.to} ${f.date}${f.time ? ` ${f.time}` : ''}`).join(', ')}${p.parts.length > 1 ? T(' (한 번에 끊는 값)', ' (one ticket)') : ''}`;
    return `${i + 1}. ${what}\n   id: ${p.id}\n   ${was ? T(`지난번에 고른 것: ${was}`, `Chosen last time: ${was}`) : T('어떤 편이나 방인지 적힌 게 없어. 알맞은 것 하나를 골라 offer에 적어 줘', 'No flight or room is named. Pick a sensible one and name it in offer')}\n   ${T(`적을 값: ${unit}${each(x.cost) ? '1인' : '모두 합쳐'}, ${cur}`, `Give: ${unit}${each(x.cost) ? 'per person' : 'for everyone together'}, ${cur}`)}`;
  };
  const c = list[0]?.x.cost, shape = { format: PRICES, trip: tag, title: trip.title, lang, prices: [
    { id: list[0]?.id, amount: 0, currency: c?.currency || trip.currency, for: each(c) ? 'person' : 'group', source: 'https://…', checked: 'YYYY-MM-DD', offer: T('항공사와 시각, 또는 방과 조건', 'airline and times, or room and terms'), same: true },
    { id: '…', failed: T('못 본 이유', 'why it could not be read') }] };
  return [
    T('여행을 예약하기 전에 가격을 다시 확인하려고 해. 아래 항공권과 숙소의 지금 가격을 예약 사이트에서 직접 봐 줘.', 'Before we book, please check these prices again. Read today’s prices of the flights and stays below on booking sites.'),
    T(`먼저 이 안내의 "8. Checking prices again"을 읽고 따라 줘: ${guide}`, `First read "8. Checking prices again" in this guide and follow it: ${guide}`), T(`(열 수 없으면: ${raw})`, `(If that will not open: ${raw})`), '',
    T(`어른 ${people}명, 세금과 수수료 포함.`, `${people} adult${people > 1 ? 's' : ''}, taxes and fees included.`), '',
    ...list.map(line), '',
    T('- 일정은 바꾸지 마. 가격만 알려 줘.', '- Do not change the plan. Prices only.'),
    T('- 같은 편, 같은 방을 못 찾으면 다른 것으로 채우지 말고 failed에 이유를 적어 줘. 짐작한 값은 넣지 마.', '- If the same flight or room cannot be found, do not fill in another one: say why in "failed". Never guess.'),
    T('- 다 되면 안내대로, 누르면 새 가격이 열리는 버튼으로 줘. 버튼을 만들 수 없으면 아래 모양의 json 코드 블록으로 줘.', '- When done, give me a button that opens the new prices, as the guide says. If you cannot make one, answer with a json code block in this shape.'), '',
    JSON.stringify(shape),
  ].join('\n');
}

// ---- the answer ----
/** The object with `prices` in it, or null. */
export const isPrices = v => !!v && typeof v === 'object' && Array.isArray(v.prices) && !Array.isArray(v.days);

/** What the note says about the old price goes when a new one comes in; everything else people wrote stays. */
export function noteAfter(note, cost, people) {
  if (!note || UNCHECKED.test(note)) return undefined;
  const old = cost?.amount > 0 ? [cost.amount, cost.amount * people, cost.amount / people] : [];
  const says = s => [...s.matchAll(MONEY)].some(([m]) => { const n = parseFloat(m.replace(/,/g, '').match(/\d[\d.]*/)[0]) * (/만/.test(m) ? 1e4 : /천/.test(m) ? 1e3 : 1); return old.some(o => Math.abs(n - o) <= o * 0.01); });
  return note.split(/(?<=[.!?。])\s+|\n+/).filter(s => !says(s)).join(' ').trim() || undefined;
}

/**
 * The answer against the plan as it is now: [{ p, status, cost, by, odd, why }].
 * 'new': a price to put in; `by` is the change per person since the last one, null when the two are not the same thing.
 * 'failed': could not be read, the old price stays. 'older': the plan already has a newer one. 'changed', 'booked': no longer what was asked.
 * `asked`: the ids that were sent, when this device knows; what the answer leaves out then counts as failed.
 */
export function readAnswer(trip, answer, { people, today, asked = [] }) {
  const now = priced(trip, { people, today }), rows = [], done = new Set(), str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  for (const a of answer.prices.slice(0, 200)) {
    const id = str(a?.id, 120), ref = id.split('|')[0], p = now.find(x => x.id === id); if (!id || done.has(ref)) continue;
    done.add(ref);
    if (!p) { const x = holder(trip, ref); if (x) rows.push({ ref, name: x.name, status: x.booked ? 'booked' : 'changed' }); continue; }
    rows.push({ p, ref, ...one(trip, p, a, { people, today, str }) });
  }
  for (const id of asked) { const p = now.find(x => x.id === id); if (p && !done.has(p.ref) && rows.length) rows.push({ p, ref: p.ref, status: 'failed', why: '' }); }
  return rows;
}
function holder(trip, ref) {
  const [kind, id] = ref.split(':'), f = kind === 'flight' && trip.flights.find(x => x.id === id), s = kind === 'stay' && trip.stays.find(x => x.id === id), of = kind === 'bed' && trip.stays.find(x => x.options?.some(o => o.id === id)), x = f || s || of;
  return x ? { name: f ? `${f.from} → ${f.to}` : of ? of.options.find(o => o.id === id).name : s.name, booked: stateOf(trip, x) === 'booked' } : null;
}
function one(trip, p, a, { people, today, str }) {
  const v = a.cost && typeof a.cost === 'object' ? { ...a, ...a.cost } : a, was = p.x.cost, fail = why => ({ status: 'failed', why });
  if (v.failed) return fail(str(v.failed, 300));
  const amount = num(v.amount), currency = str(v.currency, 3).toUpperCase(), source = asLink(v.source), checked = asDate(v.checked);
  if (!(typeof amount === 'number' && amount > 0 && amount < 1e12) || v.basis === 'estimate') return fail('guess');
  if (currency !== trip.currency && !(trip.rates?.[currency] > 0)) return fail('rate');
  // Without a page and a day it is hearsay. A search result page is not where a price is sold.
  if (!source || /^https?:\/\/(www\.)?(google\.[a-z.]+\/search|bing\.com\/search|duckduckgo\.com)/.test(source) || !isDate(checked) || checked > addDays(today, 1)) return fail('proof');
  const cost = { amount, currency, basis: 'seen', source, checked, people, ...(v.for === 'group' ? { for: 'group' } : {}) }, offer = str(v.offer, 300);
  if (offer) cost.offer = offer; else if (v.same === true && was?.offer) cost.offer = was.offer;
  if (was?.basis === 'seen' && isDate(was.checked) && was.checked > checked) return { status: 'older' };
  const a1 = perPerson(trip, cost, people), a0 = perPerson(trip, was, people), out = { status: 'new', cost, by: null, odd: a0 > 0 && (a1 / a0 >= 1.8 || a1 / a0 <= 0.55) };
  const like = v.same === true && was?.basis === 'seen' && !was.moved && was.currency === currency && (was.for === 'group') === (cost.for === 'group') && (was.people || trip.request?.people || people) === people && !!known(p.x);
  if (like) {
    const f = was.first?.to === was.amount && was.first.amount > 0 ? was.first : { amount: was.amount, checked: was.checked };
    cost.first = { amount: f.amount, ...(f.checked ? { checked: f.checked } : {}), to: amount };
    out.by = a1 - a0;
  }
  return out;
}

/** What to write for one row: the new price, or that it could not be read. Nothing for the rest. */
export function writeOf(row, { people, today }) {
  if (row.status === 'new') return { cost: row.cost, tried: undefined, note: noteAfter(row.p.x.note, row.p.x.cost, people) };
  return row.status === 'failed' ? { tried: { on: today, ...(row.why ? { why: row.why } : {}) } } : null;
}
/** A failed look is worth mentioning until a later one succeeds. */
export const failedLook = x => (x.tried && !(x.cost?.basis === 'seen' && x.cost.checked > x.tried.on) ? x.tried : null);
/** The price belongs to other dates now. It still helps as an estimate, and says so. */
export const forOtherDates = cost => { if (!cost) return cost; const { first, people, ...c } = cost; return { ...c, basis: 'estimate', moved: true }; };
