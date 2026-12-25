// What is known about a finished booking: its code, a note, and which part of the plan it belongs to. Pure functions.
// The money paid is an ordinary `expense` with the same id as the receipt, so it exists once and settles up once.
import { dress } from './format.js';
import { tickets, coveredBy, partsOf, stateOf, refOf, partOf } from './booking.js';

/** One id per booking, the same on every device, so two people filling it in at once write the same record. */
export const receiptId = refs => refs[0].replace(':', '_');
export const receiptOf = (trip, refs) => (trip.receipts || []).find(r => r.for?.some(x => refs.includes(x))) || null;
export const paidFor = (trip, r) => (r && trip.expenses.find(e => e.id === r.id)) || null;

/** What a to-do's receipts hang on: each ticket and stay it clearly stands for, or the to-do itself. */
export function targetsOf(trip, b) {
  const c = coveredBy(trip, b);
  return c.sure && partsOf(c).length ? [...c.tickets.map(t => t.flatMap(l => l.parts).map(refOf)), ...c.stays.map(s => [refOf(s)])] : [['booking:' + b.id]];
}
/** A round trip is one booking: the flight tapped, plus the ones bought with it. */
export const ticketOf = (trip, f) => (tickets(trip).find(t => t.some(l => l.parts.includes(f))) || []).flatMap(l => l.parts).map(refOf);

export function nameOfRefs(trip, refs) {
  const list = refs.map(r => partOf(trip, r)).filter(Boolean), x = list[0];
  if (!x) return '';
  return x.title || x.name || [x.from, ...list.map(f => f.to)].join(' → ');
}

/** The place a receipt was written for. When the group has chosen another one since, the old code must not appear under the new name. */
export const bedOf = (stay, r) => { const o = stay.options?.find(x => x.name === r.name && x.id !== stay.pick); return o ? dress(stay, o) : stay; };
export function receiptName(trip, r) {
  const s = r.for[0]?.startsWith('stay:') && partOf(trip, r.for[0]);
  return (s ? bedOf(s, r).name : nameOfRefs(trip, r.for)) || r.name || '';
}

// ---- which stop of a day a booking is for ----
const EXTRA = /예약|예매|입장권|입장료|티켓|시간|사전|온라인|좌석|[()[\]·,.:]|\b(tickets?|booking|reservations?|timed|entry|seats?|reserve|book|for|the|a|to|at)\b/gi;
const plain = s => String(s || '').toLowerCase().replace(EXTRA, ' ').replace(/(^|\s)표(?=\s|$)/g, ' ').replace(/\s+/g, '');
/** The one stop a to-do such as "Pena Palace, timed ticket" is about; null when none or several fit. */
export function stopOf(trip, b) {
  const want = plain(b.title);
  if (want.length < 2 || !coveredBy(trip, b).other) return null;
  const hits = trip.days.flatMap(day => day.items.filter(it => it.type !== 'stay' && [it.title, it.place?.name].map(plain).some(x => x.length > 1 && (x.includes(want) || (x.length > 3 && want.includes(x))))).map(it => ({ it, day })));
  return hits.length === 1 ? hits[0] : null;
}
/** Stops that belong to a booking: Map of stop id -> { refs, booked }. */
export function bookedStops(trip) {
  const out = new Map();
  for (const b of trip.bookings || []) { const s = stopOf(trip, b); if (s) out.set(s.it.id, { refs: ['booking:' + b.id], booked: !!b.done }); }
  for (const day of trip.days) {
    const fly = (trip.flights || []).filter(f => f.date === day.date), rows = day.items.filter(it => it.type === 'move' && it.move?.mode === 'flight');
    if (fly.length === 1 && rows.length === 1) out.set(rows[0].id, { refs: ticketOf(trip, fly[0]), booked: stateOf(trip, fly[0]) === 'booked' });
  }
  return out;
}

/** The receipts needed on one date: [{ r, time, stay }], in the order of the day. A bed counts on every night it is used. */
export function neededOn(trip, date) {
  const out = [];
  for (const r of trip.receipts || []) {
    const parts = r.for.map(x => ({ ref: x, x: partOf(trip, x) })).filter(p => p.x);
    const fly = parts.find(p => p.ref.startsWith('flight:') && p.x.date === date), bed = parts.find(p => p.ref.startsWith('stay:') && p.x.checkin <= date && date < p.x.checkout);
    const todo = parts.find(p => p.ref.startsWith('booking:')), stop = todo && stopOf(trip, todo.x), day = todo && (r.day ? trip.days.find(d => d.id === r.day) : stop?.day);
    if (fly) out.push({ r, time: fly.x.time || bookedTime(trip, date) || '', name: `${fly.x.from} → ${fly.x.to}` });
    else if (bed) out.push({ r, time: '', stay: bed.x, first: bed.x.checkin === date, name: bedOf(bed.x, r).name });
    else if (day?.date === date) out.push({ r, time: (stop?.day === day && stop.it.time) || '', name: todo.x.title });
  }
  return out.sort((a, b) => !!a.stay - !!b.stay || (a.time || '99').localeCompare(b.time || '99'));
}
const bookedTime = (trip, date) => trip.days.find(d => d.date === date)?.items.find(it => it.type === 'move' && it.move?.mode === 'flight')?.time;
