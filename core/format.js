// The trip file: what an LLM writes and what the site shows. Pure functions, used by the site, the CLI and the tests.

export const FORMAT = 'samesky/1';
export const ITEM_TYPES = ['move', 'food', 'sight', 'activity', 'shop', 'rest', 'stay'];
export const MOVE_MODES = ['walk', 'transit', 'train', 'bus', 'car', 'taxi', 'flight', 'ferry', 'bike'];
export const BASIS = ['seen', 'estimate'];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const CURRENCY = /^[A-Z]{3}$/;
const DAY_MS = 86400000;

export const dateMs = d => Date.parse(d + 'T00:00:00Z');
export const isDate = d => DATE.test(d || '') && !Number.isNaN(dateMs(d)) && new Date(dateMs(d)).toISOString().slice(0, 10) === d;
export const addDays = (d, n) => new Date(dateMs(d) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((dateMs(b) - dateMs(a)) / DAY_MS);
export const minutes = t => +t.slice(0, 2) * 60 + +t.slice(3);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

export function distanceKm(a, b) {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Pull a trip out of whatever was pasted: raw JSON, a fenced block, or a whole chat answer. */
export function extractTrip(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const tries = [src];
  const page = src.match(/<script id="trip"[^>]*>([\s\S]*?)<\/script>/);   // the page from core/page.js, given as a file
  if (page) tries.push(page[1]);
  for (const m of src.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) tries.push(m[1]);
  const at = src.indexOf('{'), end = src.lastIndexOf('}');
  if (at >= 0 && end > at) tries.push(src.slice(at, end + 1));
  let cut = null;
  for (const t of tries) {
    for (const fix of [t, t.replace(/[\u201C\u201D]/g, '"').replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const v = JSON.parse(fix);
        if (isObj(v)) return { trip: isObj(v.trip) && !v.days ? v.trip : v };
      } catch (e) { cut = e; }
    }
  }
  if (at < 0) return { error: 'no-json' };
  const open = (src.match(/{/g) || []).length, close = (src.match(/}/g) || []).length;
  return { error: open > close ? 'cut-off' : 'bad-json', detail: cut?.message };
}

const num = v => (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(+v.replace(/,/g, '')) ? +v.replace(/,/g, '') : v);

/** Fill in ids and tolerate small slips, so a nearly right file still opens. Never invents content. */
export function normalize(input) {
  const t = structuredClone(input);
  t.format ??= FORMAT;
  t.currency = typeof t.currency === 'string' ? t.currency.toUpperCase() : t.currency;
  for (const k of ['days', 'stays', 'flights', 'bookings', 'dateOptions', 'packing', 'phrases', 'sources', 'members']) {
    t[k] = Array.isArray(t[k]) ? t[k] : [];
  }
  t.packing = t.packing.map(p => (typeof p === 'string' ? { title: p } : p));
  t.members = t.members.map(p => (typeof p === 'string' ? { name: p } : p));
  t.sources = t.sources.map(p => (typeof p === 'string' ? { url: p } : p));
  const used = new Set();
  const give = (o, base) => {
    if (!isObj(o)) return;
    let id = typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    o.id = id;
  };
  t.days.forEach((d, i) => {
    if (!isObj(d)) return;
    give(d, 'd' + (i + 1));
    d.items = Array.isArray(d.items) ? d.items : [];
    d.items.forEach((it, j) => {
      give(it, `${d.id}-${j + 1}`);
      if (!isObj(it)) return;
      for (const k of ['time', 'end']) if (typeof it[k] === 'string' && /^\d:\d\d$/.test(it[k])) it[k] = '0' + it[k];
      if (isObj(it.cost)) it.cost.amount = num(it.cost.amount);
      if (isObj(it.place)) { it.place.lat = num(it.place.lat); it.place.lon = num(it.place.lon); }
    });
  });
  for (const [k, p] of [['stays', 's'], ['flights', 'f'], ['bookings', 'b'], ['dateOptions', 'o'], ['packing', 'k'], ['phrases', 'h'], ['sources', 'r'], ['members', 'm']]) {
    t[k].forEach((o, i) => give(o, p + (i + 1)));
  }
  return t;
}

const LIMIT_KMH = { walk: 6.5, bike: 22, transit: 60, bus: 90, car: 110, taxi: 110, train: 300, ferry: 70, flight: 950 };

/** Returns { errors, warnings }. Errors stop the import; warnings are shown and can be sent back to the LLM. */
export function check(input) {
  const errors = [], warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  if (!isObj(input)) { err('', 'The file must be one JSON object.'); return { errors, warnings }; }
  if (input.format !== FORMAT) err('format', `Must be "${FORMAT}".`);
  const t = normalize(input);
  const text = (v, path, max = 2000) => {
    if (v == null) return;
    if (typeof v !== 'string') err(path, 'Must be text.');
    else if (v.length > max) err(path, `Too long (max ${max} characters).`);
  };
  const link = (v, path) => {
    if (v == null || v === '') return;
    if (typeof v !== 'string' || !/^https?:\/\//.test(v)) err(path, 'Must be a full http(s) link.');
  };
  const cost = (c, path) => {
    if (c == null) return;
    if (!isObj(c)) return err(path, 'Must be { "amount": 12, "currency": "EUR", "basis": "seen" | "estimate" }.');
    if (typeof c.amount !== 'number' || !Number.isFinite(c.amount) || c.amount < 0) err(path + '.amount', 'Must be a number, 0 or more.');
    if (!CURRENCY.test(c.currency || '')) err(path + '.currency', 'Must be a 3-letter code such as "EUR".');
    else if (c.currency !== t.currency && !(isObj(t.rates) && t.rates[c.currency] > 0)) {
      err(path + '.currency', `No exchange rate. Add rates.${c.currency} (how many ${t.currency} one ${c.currency} is worth).`);
    }
    if (!BASIS.includes(c.basis)) warn(path + '.basis', 'Say "seen" (read on a page) or "estimate".');
    if (c.basis === 'seen' && !c.source) warn(path + '.source', 'A price marked "seen" needs the page it was read on.');
    if (c.basis === 'seen' && !isDate(c.checked)) warn(path + '.checked', 'A price marked "seen" needs the date it was read.');
    link(c.source, path + '.source');
  };
  const place = (p, path) => {
    if (p == null) return;
    if (!isObj(p)) return err(path, 'Must be { "name", "lat", "lon" }.');
    text(p.name, path + '.name', 200);
    if ((p.lat == null) !== (p.lon == null)) err(path, 'Give both lat and lon, or neither.');
    if (p.lat != null && !(Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180)) err(path, 'lat/lon out of range.');
  };

  if (!t.title || typeof t.title !== 'string') err('title', 'Missing.');
  text(t.title, 'title', 80);
  if (!CURRENCY.test(t.currency || '')) err('currency', 'The travellers’ own currency, such as "KRW".');
  if (!isObj(t.destination) || !t.destination.name) err('destination.name', 'Missing.');
  else place(t.destination, 'destination');
  if (t.rates != null && !isObj(t.rates)) err('rates', 'Must be an object such as { "EUR": 1700 }.');
  const start = t.dates?.start, end = t.dates?.end;
  if (!isDate(start) || !isDate(end)) err('dates', 'Needs start and end as YYYY-MM-DD.');
  else if (daysBetween(start, end) < 0) err('dates', 'end is before start.');
  else if (daysBetween(start, end) > 366) err('dates', 'Longer than a year.');
  const datesOk = !errors.some(e => e.path === 'dates');

  if (!t.days.length) err('days', 'At least one day is needed.');
  const seen = new Set();
  t.days.forEach((d, i) => {
    const p = `days[${i}]`;
    if (!isObj(d)) return err(p, 'Must be an object.');
    if (!isDate(d.date)) return err(p + '.date', 'Must be YYYY-MM-DD.');
    if (seen.has(d.date)) err(p + '.date', `${d.date} appears twice.`);
    seen.add(d.date);
    if (datesOk && (d.date < start || d.date > end)) err(p + '.date', `${d.date} is outside the trip dates.`);
    text(d.title, p + '.title', 80); text(d.city, p + '.city', 80); text(d.note, p + '.note');
    if (!d.title) warn(p + '.title', 'A short title helps people find the day.');
    let prev = null;
    d.items.forEach((it, j) => {
      const q = `${p}.items[${j}]`;
      if (!isObj(it)) return err(q, 'Must be an object.');
      if (!it.title || typeof it.title !== 'string') err(q + '.title', 'Missing.');
      text(it.title, q + '.title', 120); text(it.note, q + '.note');
      if (!ITEM_TYPES.includes(it.type)) err(q + '.type', `Must be one of: ${ITEM_TYPES.join(', ')}.`);
      for (const k of ['time', 'end']) if (it[k] != null && !TIME.test(it[k])) err(`${q}.${k}`, 'Must be HH:MM (24-hour).');
      place(it.place, q + '.place'); cost(it.cost, q + '.cost'); link(it.link, q + '.link');
      if (it.move != null) {
        if (!isObj(it.move) || !MOVE_MODES.includes(it.move.mode)) err(q + '.move.mode', `Must be one of: ${MOVE_MODES.join(', ')}.`);
        else if (it.move.minutes != null && !(it.move.minutes >= 0)) err(q + '.move.minutes', 'Must be a number of minutes.');
      }
      if (it.alt != null && (!isObj(it.alt) || !it.alt.title)) err(q + '.alt', 'Plan B needs a title.');
      if (it.closed != null) {
        if (!Array.isArray(it.closed)) err(q + '.closed', 'List weekdays (0 = Sunday) and/or dates the place is closed.');
        else if (it.closed.includes(new Date(dateMs(d.date)).getUTCDay()) || it.closed.includes(d.date)) {
          err(q, `"${it.title}" is closed on ${d.date}.`);
        }
      }
      if (!TIME.test(it.time || '')) return;
      if (prev) {
        const gap = minutes(it.time) - minutes(prev.end || prev.time);
        const travel = it.move?.minutes || 0;
        if (minutes(it.time) < minutes(prev.time)) err(q + '.time', `Starts before "${prev.title}". Put items in time order.`);
        else if (gap < 0) warn(q + '.time', `Overlaps "${prev.title}" by ${-gap} min.`);
        else if (gap < travel && it.type !== 'move') warn(q + '.time', `${gap} min after "${prev.title}", but getting there takes ${travel} min.`);
        if (prev.place?.lat != null && it.place?.lat != null && it.type !== 'move' && prev.type !== 'move') {
          const km = distanceKm(prev.place, it.place);
          if (km > 1.5 && !it.move) warn(q + '.move', `${km.toFixed(1)} km from "${prev.title}" with no "move" (how to get there).`);
          else if (it.move?.minutes && km / (it.move.minutes / 60) > (LIMIT_KMH[it.move.mode] || 300)) {
            warn(q + '.move', `${km.toFixed(1)} km in ${it.move.minutes} min by ${it.move.mode} is too fast.`);
          }
        }
      }
      if (it.end && minutes(it.end) < minutes(it.time) && it.type !== 'move') warn(q + '.end', 'Ends before it starts.');
      prev = it.end && minutes(it.end) < minutes(it.time) ? { ...it, end: '23:59' } : it;
    });
  });
  if (datesOk && t.days.length && !errors.some(e => e.path.startsWith('days'))) {
    const missing = [];
    for (let d = start; d <= end; d = addDays(d, 1)) if (!seen.has(d)) missing.push(d);
    if (missing.length) warn('days', `No entry for ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}.`);
  }

  t.stays.forEach((s, i) => {
    const p = `stays[${i}]`;
    if (!s?.name) return err(p + '.name', 'Missing.');
    if (!isDate(s.checkin) || !isDate(s.checkout) || s.checkin >= s.checkout) err(p, 'Needs checkin and a later checkout (YYYY-MM-DD).');
    place(s.place, p + '.place'); cost(s.cost, p + '.cost'); link(s.link, p + '.link'); text(s.note, p + '.note');
  });
  if (datesOk && t.stays.length && !errors.some(e => e.path.startsWith('stays'))) {
    const bare = [];
    for (let d = start; d < end; d = addDays(d, 1)) if (!t.stays.some(s => s.checkin <= d && d < s.checkout)) bare.push(d);
    if (bare.length) warn('stays', `No place to sleep on ${bare.slice(0, 5).join(', ')}.`);
  }
  t.flights.forEach((f, i) => {
    const p = `flights[${i}]`;
    if (!f?.from || !f?.to) err(p, 'Needs from and to.');
    if (f?.date != null && !isDate(f.date)) err(p + '.date', 'Must be YYYY-MM-DD.');
    cost(f?.cost, p + '.cost'); link(f?.link, p + '.link');
  });
  t.bookings.forEach((b, i) => {
    const p = `bookings[${i}]`;
    if (!b?.title) return err(p + '.title', 'Missing.');
    if (b.due != null && !isDate(b.due)) err(p + '.due', 'Must be YYYY-MM-DD.');
    else if (b.due && datesOk && b.due > end) warn(p + '.due', 'Due after the trip ends.');
    link(b.link, p + '.link'); cost(b.cost, p + '.cost');
  });
  t.dateOptions.forEach((o, i) => {
    const p = `dateOptions[${i}]`;
    if (!isDate(o?.start) || !isDate(o?.end)) return err(p, 'Needs start and end.');
    cost(o.cost, p + '.cost'); text(o.why, p + '.why');
  });
  if (t.dateOptions.length && !errors.length) {
    const picked = t.dateOptions.filter(o => o.chosen);
    if (picked.length !== 1) warn('dateOptions', 'Mark exactly one option "chosen": true.');
    else if (picked[0].start !== start || picked[0].end !== end) warn('dateOptions', 'The chosen option and "dates" differ.');
  }
  t.phrases.forEach((h, i) => { if (!h?.local || !h?.meaning) err(`phrases[${i}]`, 'Needs local and meaning.'); });
  t.packing.forEach((k, i) => { if (!k?.title) err(`packing[${i}].title`, 'Missing.'); });
  t.members.forEach((m, i) => { if (!m?.name) err(`members[${i}].name`, 'Missing.'); });
  t.sources.forEach((s, i) => link(s?.url, `sources[${i}].url`));
  if (t.budget != null && (!isObj(t.budget) || !(t.budget.amount >= 0))) err('budget', 'Must be { "amount": 2000000 } per person, in the trip currency.');
  if (!t.sources.length) warn('sources', 'List the pages you relied on, so people can check them.');
  return { errors, warnings };
}

/** Everything per person in the home currency. Costs are per person unless "for": "group". */
export function estimate(trip, people = Math.max(1, trip.request?.people || trip.members?.length || 1)) {
  const out = { flights: 0, stays: 0, food: 0, activity: 0, transport: 0, other: 0 };
  const home = c => {
    if (!c || !(c.amount >= 0)) return 0;
    const rate = c.currency === trip.currency ? 1 : trip.rates?.[c.currency] || 0;
    return c.amount * rate / (c.for === 'group' ? people : 1);
  };
  for (const f of trip.flights || []) out.flights += home(f.cost);
  for (const s of trip.stays || []) out.stays += home(s.cost);
  const bucket = { food: 'food', sight: 'activity', activity: 'activity', move: 'transport', stay: 'stays' };
  for (const d of trip.days || []) for (const it of d.items || []) out[bucket[it.type] || 'other'] += home(it.cost);
  out.total = Object.values(out).reduce((a, b) => a + b, 0);
  return out;
}
