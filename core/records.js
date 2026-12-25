// A trip is a bag of small records, each with its own clock. The newest version of a record wins,
// and every device publishes only what it wrote itself, so two people editing at once never erase each other.
import { normalize, dress, BED, FORMAT } from './format.js';
import { bookedKey } from './booking.js';

// record: { k: 'item:d1-1', v: {...} | null, t: clock in ms, by: device id, who: member id }
const LISTS = { stays: 'stay', flights: 'flight', bookings: 'booking', dateOptions: 'option', packing: 'pack', phrases: 'phrase', sources: 'source', members: 'member' };
// What people ticked off. A changed plan from an LLM never sets or clears these.
const MARKS = { booking: 'done', pack: 'done', stay: 'booked', flight: 'booked' };
const PRIVATE = new Set(['expense', 'budget', 'receipt']);
// Anything else at the top level of a file stays out: this record is readable with a view link.
const META = ['format', 'lang', 'title', 'subtitle', 'currency', 'rates', 'ratesChecked', 'destination', 'request', 'dates'];
export const kindOf = k => k.split(':')[0];
export const isPrivate = r => PRIVATE.has(kindOf(r.k)) || !!r.v?.private;

export const newer = (a, b) => a.t - b.t || (a.v ? 1 : 0) - (b.v ? 1 : 0) || (a.by > b.by ? 1 : a.by < b.by ? -1 : 0);

/** Merge incoming records into the map. Returns the changes as { k, before, after }. */
export function merge(map, incoming) {
  const changes = [];
  for (const r of incoming) {
    if (!r || typeof r.k !== 'string' || !Number.isFinite(r.t)) continue;
    const have = map.get(r.k);
    if (have && newer(r, have) <= 0) continue;
    map.set(r.k, r);
    changes.push({ k: r.k, before: have || null, after: r });
  }
  return changes;
}

export function clock(map) {
  let t = 0;
  for (const r of map.values()) if (r.t > t) t = r.t;
  return Math.max(Date.now(), t + 1);
}

const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, sorted(v[k])]));
  return v;
}

/** Trip file -> { key: value }. */
export function tripToValues(input) {
  const t = normalize(input), out = {};
  const { days, budget } = t, meta = Object.fromEntries(META.filter(k => t[k] !== undefined).map(k => [k, t[k]]));
  for (const [list, kind] of Object.entries(LISTS)) {
    t[list].forEach(({ id, ...v }, i) => { out[`${kind}:${id}`] = { ...v, n: i }; });
  }
  // Candidates are records of their own, so two people adding one at the same moment both keep theirs. The stay only says which one it is.
  for (const { id, options, ...s } of t.stays) {
    if (!options) continue;
    const v = out['stay:' + id], was = options.find(o => o.planned);
    for (const f of BED) if (f !== 'name') delete v[f];
    delete v.options; if (was) v.planned = was.id;
    options.forEach(({ id: oid, chosen, planned, ...o }, i) => { out['bed:' + oid] = { ...o, stay: id, n: i }; });
  }
  out.meta = meta;
  if (budget) out.budget = budget;
  for (const { id, items, ...v } of days) {
    out['day:' + id] = v;
    items.forEach(({ id: iid, ...it }, i) => { out['item:' + iid] = { ...it, day: id, n: i }; });
  }
  return out;
}

/**
 * A changed plan, ready to compare with the trip it belongs to. LLMs sometimes send entries back without ids: those are matched
 * by date or name, so votes and records stay attached, and new entries never take an id that was already used.
 */
export function fitTo(map, file) {
  const trip = toTrip(map), taken = new Set([...map.keys()].map(k => k.slice(k.indexOf(':') + 1)));
  const match = (list, old, fits) => {
    const used = new Set(list.map(o => o?.id));
    for (const o of list) {
      if (!o || typeof o !== 'object' || o.id) continue;
      const hit = old.find(x => !used.has(x.id) && fits(o, x));
      if (hit) { o.id = hit.id; used.add(hit.id); }
    }
  };
  const alike = (a, b) => ['title', 'name', 'local', 'url'].some(k => a[k] && a[k] === b[k])
    || (!!a.start && a.start === b.start && a.end === b.end) || (!!a.from && a.from === b.from && a.to === b.to && a.date === b.date);
  return normalize(file, { taken, adopt(t) {
    match(t.days, trip.days, (a, b) => a.date === b.date);
    match(t.days.flatMap(d => d?.items || []), trip.days.flatMap(d => d.items), alike);
    for (const list of Object.keys(LISTS)) match(t[list], trip[list], alike);
    match(t.stays, trip.stays, (a, b) => !!a.options && a.checkin === b.checkin && a.checkout === b.checkout);
    for (const s of t.stays) if (s?.options) match(s.options, trip.stays.find(x => x.id === s.id)?.options || [], alike);
  } });
}

/** What an LLM was given: the values, and the clock each record had. Keep it until the answer comes back. */
export function snapshot(map, file) {
  return { values: tripToValues(file), at: Object.fromEntries([...map].map(([k, r]) => [k, r.t])) };
}

/** A stay booked before it had candidates stays booked if the one chosen is that same place. */
function keepBooked(k, have, to) {
  if (kindOf(k) === 'stay' && have.booked && !have.pick && to.pick && have.name === to.name && have.booked === bookedKey(have)) to.booked = bookedKey({ ...to, checkin: have.checkin, checkout: have.checkout });
}

/** Only the fields the file changed since `was`, on top of what is there now. */
function onTop(now, was, next) {
  const out = { ...now };
  for (const f of new Set([...Object.keys(was), ...Object.keys(next)])) {
    if (same(was[f], next[f])) continue;
    if (next[f] === undefined) delete out[f]; else out[f] = next[f];
  }
  return out;
}

/**
 * The records to write so that the map matches the trip file. What people added on the site stays.
 * `base`: the snapshot the LLM was given. With it, only what the LLM changed is applied, so edits friends made meanwhile survive.
 * `asOf`: the clock when the file was taken; without a base, anything newer is left alone.
 */
export function diffTrip(map, trip, by, who, { base, asOf = trip.asOf } = {}) {
  const next = tripToValues(trip), t = clock(map), out = [];
  const planKinds = new Set(['meta', 'day', 'item', 'bed', ...Object.values(LISTS)]);
  const later = r => !base && asOf > 0 && r.t > asOf;
  if (base) {
    for (const [k, v] of Object.entries(next)) {
      const have = map.get(k), was = base.values[k];
      if (was && same(was, v)) continue;
      const to = have?.v && was ? onTop(have.v, was, v) : v;
      if (have?.v && MARKS[kindOf(k)]) { const m = MARKS[kindOf(k)]; delete to[m]; if (have.v[m]) to[m] = have.v[m]; keepBooked(k, have.v, to); }
      if (!have?.v || !same(have.v, to)) out.push({ k, v: to, t, by, who });
    }
  } else for (const [k, v] of Object.entries(next)) {
    const have = map.get(k);
    if (have && later(have)) continue;
    // Whether something is booked or packed is decided by people, not by a re-plan.
    const mark = MARKS[kindOf(k)], keep = have?.v && mark ? { ...v, [mark]: have.v[mark] } : v;
    if (keep !== v) keepBooked(k, have.v, keep);
    // Things added on the site carry no position; gaining one in a round trip is not a change.
    if (have?.v && have.v.n === undefined) delete keep.n;
    if (!have?.v || !same(have.v, keep)) out.push({ k, v: keep, t, by, who });
  }
  const gone = new Set();
  for (const [k, r] of map) {
    const kind = kindOf(k);
    if (!r.v || !planKinds.has(kind) || k in next || kind === 'member' || kind === 'meta' || later(r)) continue;
    if (base && (!(k in base.values) || base.at[k] !== r.t)) continue; // added or edited since
    gone.add(k);
  }
  // A day that still holds something a friend added stays, or that stop would vanish with it.
  for (const [k, r] of map) if (kindOf(k) === 'item' && r.v && !gone.has(k) && !(k in next)) gone.delete('day:' + r.v.day);
  for (const k of gone) out.push({ k, v: null, t, by, who });
  return out;
}

const byOrder = (a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || a.id.localeCompare(b.id);
const byTime = (a, b) => (a.time && b.time ? a.time.localeCompare(b.time) : 0) || byOrder(a, b);

/** The bag of records -> one nested object the screens can read. */
export function toTrip(map) {
  const g = Object.create(null);
  for (const [k, r] of map) {
    if (!r.v) continue;
    const at = k.indexOf(':');
    const kind = at < 0 ? k : k.slice(0, at);
    (g[kind] ||= []).push({ ...r.v, id: at < 0 ? k : k.slice(at + 1), _t: r.t, _who: r.who });
  }
  const { id, _t, _who, ...meta } = g.meta?.[0] || {};
  const trip = { ...meta };
  for (const [list, kind] of Object.entries(LISTS)) trip[list] = (g[kind] || []).sort(byOrder);
  const beds = (g.bed || []).sort(byOrder);
  trip.stays = trip.stays.map(s => {
    const options = beds.filter(b => b.stay === s.id); if (!options.length) return s;
    const on = options.find(o => o.id === s.pick) || options.find(o => o.name === s.name) || options[0];
    return { ...dress(s, on), pick: on.id, options };
  });
  trip.days = (g.day || []).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const days = new Map(trip.days.map(d => [d.id, d]));
  for (const d of trip.days) d.items = [];
  for (const it of g.item || []) days.get(it.day)?.items.push(it);
  for (const d of trip.days) {
    // Untimed items keep their place in the written order; timed ones are sorted.
    const written = d.items.sort(byOrder), timed = written.filter(i => i.time).sort(byTime);
    d.items = written.map(i => (i.time ? timed.shift() : i));
  }
  trip.journal = (g.journal || []).sort((a, b) => (a.at || a._t) - (b.at || b._t));
  trip.expenses = (g.expense || []).sort((a, b) => String(b.date).localeCompare(String(a.date)) || b._t - a._t);
  trip.receipts = (g.receipt || []).filter(r => Array.isArray(r.for)).sort((a, b) => a.id.localeCompare(b.id));
  trip.budget = g.budget?.[0] || null;
  trip.votes = Object.create(null);
  for (const v of g.vote || []) { const [item, member] = v.id.split('~'); (trip.votes[item] ||= Object.create(null))[member] = v.v; }
  return trip;
}

/** Back to a clean trip file: for the LLM round trip, backups and the CLI. */
export function toFile(trip, { withPrivate = false } = {}) {
  const strip = ({ _t, _who, n, day, ...v }) => v;
  const { days, budget } = trip, out = { format: FORMAT };
  for (const k of META) if (trip[k] !== undefined) out[k] = trip[k];
  for (const list of Object.keys(LISTS)) { out[list] = trip[list].map(strip); if (!out[list].length) delete out[list]; }
  // The chosen candidate says it all; writing it on the stay as well would only give an LLM two places to change.
  out.stays = out.stays?.map((s, i) => {
    const { pick, planned, options, ...v } = s; if (!options) return v;
    for (const f of BED) delete v[f];
    return { ...v, options: options.map(o => { const { stay, ...b } = strip(o); return { ...b, ...(o.id === pick ? { chosen: true } : o.id === planned ? { planned: true } : {}) }; }) };
  });
  if (!out.stays) delete out.stays;
  out.days = days.map(({ items, ...d }) => ({ ...strip(d), items: items.map(strip) }));
  if (withPrivate && budget) { const { id, ...b } = strip(budget); out.budget = b; }
  return out;
}

/** Records, spending, booking details and votes from a backup file ("Save as a file"), for a new trip. Only known fields get through. */
export function restoreRecords(file, by, t = Date.now()) {
  const out = [], id = v => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : undefined), str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  if (!file.photos || typeof file.photos !== 'object') return out; // only backups carry this; an LLM's file does not
  const add = (kind, v, who) => out.push({ k: kind, v: JSON.parse(JSON.stringify(v)), t, by, who });
  for (const j of Array.isArray(file.journal) ? file.journal : []) {
    if (!id(j?.id)) continue;
    const photos = (Array.isArray(j.photos) ? j.photos : []).filter(p => id(p?.id) && /^[\w-]{43}$/.test(p.key)).map(p => ({ id: p.id, key: p.key, w: +p.w || 4, h: +p.h || 5, parts: +p.parts || 1 }));
    add('journal:' + j.id, { day: id(j.day), text: str(j.text, 2000) || '', photos, private: j.private ? true : undefined, by: id(j.by), at: Number.isFinite(j.at) ? j.at : undefined }, id(j.by));
  }
  // The money of a booking has the id of its receipt, which is a little longer than others.
  const long = v => typeof v === 'string' && /^[\w-]{1,60}$/.test(v);
  for (const r of Array.isArray(file.receipts) ? file.receipts : []) {
    const refs = (Array.isArray(r?.for) ? r.for : []).filter(x => typeof x === 'string' && /^(booking|flight|stay):[\w-]{1,40}$/.test(x));
    if (long(r?.id) && refs.length) add('receipt:' + r.id, { for: refs, name: str(r.name, 200), code: str(r.code, 200), note: str(r.note, 2000), day: id(r.day), private: true });
  }
  for (const e of Array.isArray(file.expenses) ? file.expenses : []) {
    if (!long(e?.id) || !(e.amount > 0) || !id(e.paidBy)) continue;
    add('expense:' + e.id, { title: str(e.title, 200) || '', amount: +e.amount, currency: str(e.currency, 3), paidBy: e.paidBy, split: Array.isArray(e.split) ? e.split.filter(id) : undefined, date: str(e.date, 10) }, e.paidBy);
  }
  for (const [item, votes] of Object.entries(file.votes || {})) for (const m of Object.keys(votes || {})) if (id(item) && id(m)) add(`vote:${item}~${m}`, { v: 1 }, m);
  return out;
}

/** What this device should publish, split into the document everyone reads and the one only editors read. */
export function ownDocs(map, by) {
  const open = [], priv = [];
  for (const r of map.values()) {
    if (r.by !== by) continue;
    if (isPrivate(r)) {
      priv.push(r);
      if (!PRIVATE.has(kindOf(r.k))) open.push({ k: r.k, v: null, t: r.t, by: r.by }); // viewers see it disappear
    } else open.push(r);
  }
  // A fixed order, so two tabs of one device write the same documents.
  const order = (a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0);
  return { open: open.sort(order), priv: priv.sort(order) };
}

const utf8 = new TextEncoder();
/** Counted in bytes, so that a chunk fits a 64 kB event even in Korean and even if it hardly compresses. */
export function chunk(records, max = 46000) {
  const out = [[]];
  let size = 0;
  for (const r of records) {
    const n = utf8.encode(JSON.stringify(r)).length;
    if (size + n > max && out.at(-1).length) { out.push([]); size = 0; }
    out.at(-1).push(r); size += n;
  }
  return out;
}

/** Who owes whom, in the home currency, with as few transfers as the greedy method finds. */
export function settle(trip) {
  const ids = trip.members.map(m => m.id), bal = Object.fromEntries(ids.map(i => [i, 0]));
  let total = 0, unknown = 0;
  for (const e of trip.expenses) {
    const rate = e.currency === trip.currency ? 1 : trip.rates?.[e.currency];
    if (!rate) { unknown++; continue; }
    const amount = e.amount * rate, split = (e.split?.length ? e.split : ids).filter(i => i in bal);
    if (!split.length || !(e.paidBy in bal)) { unknown++; continue; }
    total += amount;
    bal[e.paidBy] += amount;
    for (const i of split) bal[i] -= amount / split.length;
  }
  const owe = [], get = [];
  for (const [id, v] of Object.entries(bal)) (v < 0 ? owe : get).push({ id, v: Math.abs(v) });
  const big = (a, b) => b.v - a.v, transfers = [];
  while (owe.length && get.length) {
    owe.sort(big); get.sort(big);
    const v = Math.min(owe[0].v, get[0].v);
    if (v >= 0.5) transfers.push({ from: owe[0].id, to: get[0].id, amount: v });
    owe[0].v -= v; get[0].v -= v;
    if (owe[0].v < 0.5) owe.shift();
    if (get[0].v < 0.5) get.shift();
  }
  return { total, transfers, unknown };
}
