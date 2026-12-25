// A trip is a bag of small records, each with its own clock. The newest version of a record wins,
// and every device publishes only what it wrote itself, so two people editing at once never erase each other.
import { normalize, FORMAT } from './format.js';

// record: { k: 'item:d1-1', v: {...} | null, t: clock in ms, by: device id, who: member id }
const LISTS = { stays: 'stay', flights: 'flight', bookings: 'booking', dateOptions: 'option', packing: 'pack', phrases: 'phrase', sources: 'source', members: 'member' };
const PRIVATE = new Set(['expense', 'budget']);
export const kindOf = k => k.split(':')[0];
export const isPrivate = r => PRIVATE.has(kindOf(r.k)) || !!r.v?.private;

const newer = (a, b) => a.t - b.t || (a.v ? 1 : 0) - (b.v ? 1 : 0) || (a.by > b.by ? 1 : a.by < b.by ? -1 : 0);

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
  const { days, budget, ...meta } = t;
  for (const [list, kind] of Object.entries(LISTS)) {
    t[list].forEach(({ id, ...v }, i) => { out[`${kind}:${id}`] = { ...v, n: i }; });
    delete meta[list];
  }
  out.meta = meta;
  if (budget) out.budget = budget;
  for (const { id, items, ...v } of days) {
    out['day:' + id] = v;
    items.forEach(({ id: iid, ...it }, i) => { out['item:' + iid] = { ...it, day: id, n: i }; });
  }
  return out;
}

/** The records to write so that the map matches the trip file. What people added on the site stays. */
export function diffTrip(map, trip, by, who) {
  const next = tripToValues(trip), t = clock(map), out = [];
  const planKinds = new Set(['meta', 'day', 'item', ...Object.values(LISTS)]);
  for (const [k, v] of Object.entries(next)) {
    const have = map.get(k);
    // Whether something is booked or packed is decided by people, not by a re-plan.
    const keep = have?.v && ['booking', 'pack'].includes(kindOf(k)) ? { ...v, done: have.v.done } : v;
    // Things added on the site carry no position; gaining one in a round trip is not a change.
    if (have?.v && have.v.n === undefined) delete keep.n;
    if (!have?.v || !same(have.v, keep)) out.push({ k, v: keep, t, by, who });
  }
  for (const [k, r] of map) {
    const kind = kindOf(k);
    if (r.v && planKinds.has(kind) && !(k in next) && kind !== 'member') out.push({ k, v: null, t, by, who });
  }
  return out;
}

const byOrder = (a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || a.id.localeCompare(b.id);
const byTime = (a, b) => (a.time && b.time ? a.time.localeCompare(b.time) : 0) || byOrder(a, b);

/** The bag of records -> one nested object the screens can read. */
export function toTrip(map) {
  const g = {};
  for (const [k, r] of map) {
    if (!r.v) continue;
    const at = k.indexOf(':');
    const kind = at < 0 ? k : k.slice(0, at);
    (g[kind] ||= []).push({ ...r.v, id: at < 0 ? k : k.slice(at + 1), _t: r.t, _who: r.who });
  }
  const { id, _t, _who, ...meta } = g.meta?.[0] || {};
  const trip = { ...meta };
  for (const [list, kind] of Object.entries(LISTS)) trip[list] = (g[kind] || []).sort(byOrder);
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
  trip.budget = g.budget?.[0] || null;
  trip.votes = {};
  for (const v of g.vote || []) { const [item, member] = v.id.split('~'); (trip.votes[item] ||= {})[member] = v.v; }
  return trip;
}

/** Back to a clean trip file: for the LLM round trip, backups and the CLI. */
export function toFile(trip, { withPrivate = false } = {}) {
  const strip = ({ _t, _who, n, day, ...v }) => v;
  const { days, journal, expenses, votes, budget, ...rest } = trip;
  const out = { format: FORMAT, ...rest };
  for (const list of Object.keys(LISTS)) { out[list] = trip[list].map(strip); if (!out[list].length) delete out[list]; }
  out.days = days.map(({ items, ...d }) => ({ ...strip(d), items: items.map(strip) }));
  if (withPrivate && budget) { const { id, ...b } = strip(budget); out.budget = b; }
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
  return { open, priv };
}

export function chunk(records, max = 60000) {
  const out = [[]];
  let size = 0;
  for (const r of records) {
    const n = JSON.stringify(r).length;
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
