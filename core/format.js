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

/** Minutes missing between the end of one stop and the start of the next, with the way there. Negative: time to spare. Both on one clock. */
export const shortBy = (prevEnd, start, it) => prevEnd - start + (it.type === 'move' ? 0 : it.move?.minutes || 0);
/** When a stop shuts, in minutes on the clock of its day; "01:00" for a bar means the night after. null when unknown. */
export const closing = it => { if (!TIME.test(it.closes || '')) return null; const m = minutes(it.closes); return m <= 360 ? m + 1440 : m; };

export function distanceKm(a, b) {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Reads one JSON object starting at src[at] and repairs what chat answers usually break: comments, trailing commas,
 * curly quotes, line breaks and bare quotes inside text, odd spaces from copying. Returns { text, end }, or null when it never closes.
 */
function readObject(src, at) {
  let out = '', depth = 0, quote = '';
  const blank = /[\s\u00A0\u200B-\u200F\u2060\uFEFF]/;
  const next = i => { while (i < src.length && blank.test(src[i])) i++; return i; };
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') {
        const n = src[++i];
        if (n === undefined) return null;
        out += 'bfnrtu"\\/'.includes(n) ? c + n : n;
      } else if (c === '"' || (quote !== '"' && /[\u201C\u201D]/.test(c))) {
        const n = next(i + 1);
        if (n >= src.length || ',:}]'.includes(src[n]) || /^\/[/*]/.test(src.slice(n, n + 2))) { out += '"'; quote = ''; }
        else out += c === '"' ? '\\"' : c;
      } else out += c === '\n' ? '\\n' : c === '\t' ? '\\t' : c < ' ' ? '' : c;
      continue;
    }
    if (c === '"' || c === '\u201C' || c === '\u201D') { quote = c; out += '"'; }
    else if (c === '/' && src[i + 1] === '/') { while (i + 1 < src.length && src[i + 1] !== '\n') i++; }
    else if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) return null; i = e + 1; }
    else if (blank.test(c)) out += ' ';
    else {
      if (c === '}' || c === ']') out = out.replace(/,\s*$/, '');
      out += c;
      if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) return { text: out, end: i + 1 };
    }
  }
  return null;
}

// ---- a stay with candidates ----
/** What belongs to a place to sleep itself. The rest of a stay (its dates, whether it is booked) holds whichever candidate is chosen. */
export const BED = ['name', 'place', 'note', 'link', 'cost', 'why', 'style', 'tried'];
export const STYLES = ['value', 'location', 'special'];
/** The stay as it is with one candidate chosen. The candidate is the only source of name, place and price, so they never mix. */
export function dress(stay, bed) {
  const out = { ...stay };
  for (const k of BED) if (bed[k] === undefined) delete out[k]; else out[k] = bed[k];
  return out;
}

const unwrap = v => (Array.isArray(v.days) ? v : Object.values(v).find(x => isObj(x) && Array.isArray(x.days)) || v);

/** An answer to "check the prices again" (core/prices.js) is told apart from a trip by its list of prices. */
const found = v => (Array.isArray(v.days) ? { trip: v } : Array.isArray(v.prices) ? { prices: v } : null);

/** Pull a trip, or new prices, out of whatever was pasted: raw JSON, a fenced block, a page, or a whole chat answer. */
export function extractTrip(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  try { const v = JSON.parse(src); if (isObj(v)) return found(unwrap(v)) || { trip: unwrap(v) }; } catch { /* look closer */ }
  let other = null, bad = null, cut = false;
  for (let at = src.indexOf('{'), n = 0; at >= 0 && n < 200; n++) {
    let end = at + 1;
    if (/^\{\s*["\u201C\u201D}/]/.test(src.slice(at, at + 40).replace(/[\u00A0\u200B-\u200F\u2060\uFEFF]/g, ' '))) {
      const got = readObject(src, at);
      if (!got) { cut = true; break; }
      end = got.end;
      try {
        const v = unwrap(JSON.parse(got.text));
        if (found(v)) return found(v);
        other ||= v;
      } catch (e) { bad = e; }
    }
    at = src.indexOf('{', end);
  }
  if (cut) return { error: 'cut-off' };
  if (bad) return { error: 'bad-json', detail: bad.message };
  return other ? { trip: other } : { error: 'no-json' };
}

export const num = v => {
  if (typeof v !== 'string') return v;
  if (/^\s*(free|무료)\s*$/i.test(v)) return 0;
  if (/\d\s*(천|억|k\b)/i.test(v)) return v; // better asked again than read wrong
  if (/\d\s*만/.test(v)) { const n = num(v.replace('만', '')); return typeof n === 'number' ? n * 10000 : v; }
  const m = v.replace(/,(?=\d{3})/g, '').match(/^[^\d.-]*(-?\d+(?:\.\d+)?)[^\d]*$/);
  return m ? +m[1] : v;
};
export const asDate = v => {
  const m = typeof v === 'string' && v.trim().match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?!\d)/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : v;
};
const asTime = v => {
  const m = typeof v === 'string' && v.trim().match(/^(오전|오후|am|pm)?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return v;
  const half = (m[1] || m[4] || '').toLowerCase();
  let h = +m[2];
  if (/오후|pm/.test(half) && h < 12) h += 12;
  if (/오전|am/.test(half) && h === 12) h = 0;
  return h === 24 && m[3] === '00' ? '23:59' : `${String(h).padStart(2, '0')}:${m[3]}`;
};
export const asLink = v => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().replace(/^\[[^\]]*\]\((\S+?)\)$/, '$1').replace(/^<(.*)>$/, '$1');
  if (/^https?:\/\//i.test(s)) return URL.canParse(s) ? s.replace(/^https?/i, x => x.toLowerCase()) : undefined;
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(s) && URL.canParse('https://' + s) ? 'https://' + s : undefined;
};
const TYPE_WORDS = { restaurant: 'food', meal: 'food', cafe: 'food', drink: 'food', breakfast: 'food', lunch: 'food', dinner: 'food', transport: 'move', transit: 'move', travel: 'move', flight: 'move', train: 'move', sightseeing: 'sight', attraction: 'sight', museum: 'sight', shopping: 'shop', break: 'rest', free: 'rest', relax: 'rest', hotel: 'stay', accommodation: 'stay', checkin: 'stay', 'check-in': 'stay', experience: 'activity', tour: 'activity' };
const MODE_WORDS = { walking: 'walk', foot: 'walk', 'on foot': 'walk', subway: 'transit', metro: 'transit', tram: 'transit', public: 'transit', 'public transport': 'transit', 'public transit': 'transit', rail: 'train', coach: 'bus', drive: 'car', driving: 'car', rental: 'car', uber: 'taxi', plane: 'flight', air: 'flight', boat: 'ferry', bicycle: 'bike', cycling: 'bike' };
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], WEEKDAYS_KO = '일월화수목금토';
const TEXT = new Set(['title', 'subtitle', 'city', 'note', 'name', 'why', 'local', 'say', 'meaning', 'lang', 'country', 'timezone']);

/** A copy without nulls, empty strings and keys that could reach a prototype; numbers in text fields become text. */
function tidy(v, depth = 0) {
  if (depth > 12) return undefined;
  if (Array.isArray(v)) return v.filter(x => x != null && x !== '').map(x => tidy(x, depth + 1)).filter(x => x !== undefined);
  if (!isObj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x == null || x === '' || k === '__proto__' || (TEXT.has(k) && (isObj(x) || typeof x === 'boolean'))) continue;
    const y = TEXT.has(k) && typeof x === 'number' ? String(x) : TEXT.has(k) && Array.isArray(x) ? x.filter(z => typeof z !== 'object').join(', ') || undefined : tidy(x, depth + 1);
    if (y !== undefined) out[k] = y;
  }
  return out;
}

/**
 * Fill in ids and tolerate small slips, so a nearly right file still opens. Never invents content.
 * `note(path, message)` hears about anything that had to be left out. `taken`: ids a new entry must not reuse.
 * `adopt(trip)`: a last chance to give entries the ids they had.
 */
export function normalize(input, { note = () => {}, taken = new Set(), adopt = () => {} } = {}) {
  const t = tidy(isObj(input) ? input : {});
  t.format ??= FORMAT;
  t.currency = typeof t.currency === 'string' ? t.currency.trim().toUpperCase() : t.currency;
  for (const k of ['days', 'stays', 'flights', 'bookings', 'dateOptions', 'packing', 'phrases', 'sources', 'members']) {
    t[k] = Array.isArray(t[k]) ? t[k] : [];
  }
  for (const [k, f] of [['packing', 'title'], ['bookings', 'title'], ['members', 'name'], ['sources', 'url']]) t[k] = t[k].map(p => (typeof p === 'string' ? { [f]: p } : p));
  if (typeof t.destination === 'string') t.destination = { name: t.destination };
  if (typeof t.budget === 'number' || typeof t.budget === 'string') t.budget = { amount: t.budget };
  if (isObj(t.budget)) t.budget.amount = num(t.budget.amount);
  if (isObj(t.rates)) t.rates = Object.fromEntries(Object.entries(t.rates).map(([c, r]) => [c.toUpperCase(), num(r)]));

  const drop = (o, k, path, message) => { delete o[k]; note(`${path}.${k}`, message); };
  const date = (o, k, path) => { if (o[k] === undefined) return; o[k] = asDate(o[k]); if (!isDate(o[k])) drop(o, k, path, 'Must be YYYY-MM-DD. Left out.'); };
  const link = (o, k, path) => { if (o[k] === undefined) return; o[k] = asLink(o[k]); if (!o[k]) drop(o, k, path, 'Must be a full http(s) link. Left out.'); };
  const place = (o, path) => {
    if (typeof o.place === 'string') o.place = { name: o.place };
    if (o.place !== undefined) if (isObj(o.place)) spot(o.place, path + '.place'); else drop(o, 'place', path, 'Must be { "name", "lat", "lon" }. Left out.');
  };
  const spot = (p, path) => {
    p.lon ??= p.lng; delete p.lng; if (p.lon === undefined) delete p.lon;
    if (p.lat === undefined && p.lon === undefined) return;
    p.lat = num(p.lat); p.lon = num(p.lon);
    if (Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && !(p.lat === 0 && p.lon === 0)) return;
    delete p.lat; delete p.lon; note(path, 'Needs both lat and lon, in range. Left out.');
  };
  const cost = (o, path) => {
    if (typeof o.cost === 'number') o.cost = { amount: o.cost, currency: t.currency, basis: 'estimate' };
    if (!isObj(o.cost)) return;
    o.cost.amount = num(o.cost.amount);
    if (typeof o.cost.currency === 'string') o.cost.currency = o.cost.currency.trim().toUpperCase();
    date(o.cost, 'checked', path + '.cost'); link(o.cost, 'source', path + '.cost');
    if (o.cost.offer !== undefined && typeof o.cost.offer !== 'string') delete o.cost.offer;
    if (o.cost.first !== undefined && !(o.cost.first?.amount > 0)) delete o.cost.first;
  };
  /** The last look at this price failed: { on, why }. */
  const tried = o => { if (o.tried !== undefined && !isDate(o.tried?.on)) delete o.tried; else if (o.tried) o.tried = { on: o.tried.on, ...(typeof o.tried.why === 'string' ? { why: o.tried.why.slice(0, 300) } : {}) }; };
  /** Exactly one candidate is `chosen`, and the stay shows it. `planned` marks the one the days were timed around, if that is another. */
  const candidates = (s, p) => {
    delete s.pick; delete s.planned;
    const list = s.options = (Array.isArray(s.options) ? s.options : []).map(o => (typeof o === 'string' ? { name: o } : o)).filter(isObj);
    if (!list.length) { delete s.options; return; }
    list.forEach((o, j) => {
      const q = `${p}.options[${j}]`; place(o, q); cost(o, q); link(o, 'link', q); tried(o);
      o.style = String(o.style ?? '').toLowerCase().trim(); if (!STYLES.includes(o.style)) delete o.style;
    });
    let on = list.find(o => o.chosen === true) || list.find(o => o.name && o.name === s.name);
    // Some write the chosen place on the stay and only the others as options.
    if (!on && s.name) list.unshift(on = Object.fromEntries(BED.filter(k => s[k] !== undefined).map(k => [k, s[k]])));
    on ||= list[0];
    if (!s.name || s.name === on.name) for (const k of BED) if (on[k] === undefined && s[k] !== undefined) on[k] = s[k];
    const was = list.find(o => o.planned === true && o !== on);
    for (const o of list) { delete o.chosen; delete o.planned; }
    on.chosen = true; if (was) was.planned = true;
    Object.assign(s, dress(s, on)); for (const k of BED) if (on[k] === undefined) delete s[k];
  };

  if (isObj(t.destination)) spot(t.destination, 'destination');
  if (isObj(t.dates)) for (const k of ['start', 'end']) t.dates[k] = asDate(t.dates[k]);
  if (isObj(t.request)) {
    const r = t.request;
    for (const k of ['from', 'to']) { r[k] = asDate(r[k]); if (!isDate(r[k])) delete r[k]; }
    if (r.people !== undefined) { r.people = Math.round(num(r.people)); if (!(r.people >= 1 && r.people <= 500)) delete r.people; }
    // The request is readable with a view link; the budget is not meant to be.
    const b = num(r.budget); delete r.budget;
    if (!t.budget && typeof b === 'number' && b >= 0) t.budget = { amount: b };
  } else delete t.request;
  if (t.ratesChecked !== undefined) date(t, 'ratesChecked', '');

  t.days.forEach((d, i) => {
    if (!isObj(d)) return;
    const p = `days[${i}]`;
    d.date = asDate(d.date);
    d.items = Array.isArray(d.items) ? d.items : [];
    d.items.forEach((it, j) => {
      if (!isObj(it)) return;
      const q = `${p}.items[${j}]`;
      for (const k of ['time', 'end', 'closes']) if (it[k] !== undefined) { it[k] = asTime(it[k]); if (!TIME.test(it[k])) drop(it, k, q, 'Must be HH:MM (24-hour). Left out.'); }
      const kind = String(it.type ?? '').toLowerCase().trim(), known = ITEM_TYPES.includes(kind) ? kind : TYPE_WORDS[kind];
      if (!known) note(q + '.type', `Must be one of: ${ITEM_TYPES.join(', ')}. Shown as "activity".`);
      it.type = known || 'activity';
      if (typeof it.move === 'string') it.move = { mode: it.move };
      if (it.move !== undefined) {
        const mode = String(it.move?.mode ?? '').toLowerCase().trim(), way = MOVE_MODES.includes(mode) ? mode : MODE_WORDS[mode];
        if (!way) drop(it, 'move', q, `"mode" must be one of: ${MOVE_MODES.join(', ')}. Left out.`);
        else {
          it.move.mode = way; it.move.minutes = num(it.move.minutes);
          if (!(it.move.minutes >= 0)) delete it.move.minutes;
        }
      }
      if (typeof it.alt === 'string') it.alt = { title: it.alt };
      if (it.alt !== undefined && !it.alt?.title) drop(it, 'alt', q, 'Plan B needs a title. Left out.');
      if (isObj(it.alt)) {
        // A plan B may be a whole stop of its own; after a swap it holds the original.
        const b = it.alt, r = q + '.alt';
        place(b, r); cost(b, r); link(b, 'link', r);
        if (b.closes !== undefined) { b.closes = asTime(b.closes); if (!TIME.test(b.closes)) delete b.closes; }
        if (b.type !== undefined && !ITEM_TYPES.includes(b.type)) delete b.type;
        if (b.move !== undefined && !MOVE_MODES.includes(b.move?.mode)) delete b.move;
        if (b.closed !== undefined && !Array.isArray(b.closed)) delete b.closed;
      }
      if (it.closed !== undefined) {
        it.closed = [it.closed].flat().map(x => {
          if (typeof x !== 'string') return x;
          const w = WEEKDAYS.indexOf(x.trim().slice(0, 3).toLowerCase()), k = /^[일월화수목금토](요일)?$/.test(x.trim()) ? WEEKDAYS_KO.indexOf(x.trim()[0]) : -1;
          return /^[0-6]$/.test(x) ? +x : w >= 0 ? w : k >= 0 ? k : asDate(x);
        }).filter(x => isDate(x) || (Number.isInteger(x) && x >= 0 && x <= 6));
        if (!it.closed.length) delete it.closed;
      }
      place(it, q); cost(it, q); link(it, 'link', q);
    });
  });
  t.stays.forEach((s, i) => { if (!isObj(s)) return; const p = `stays[${i}]`; s.checkin = asDate(s.checkin); s.checkout = asDate(s.checkout); place(s, p); cost(s, p); link(s, 'link', p); tried(s); candidates(s, p); });
  t.flights.forEach((f, i) => { if (!isObj(f)) return; const p = `flights[${i}]`; date(f, 'date', p); if (f.time !== undefined) f.time = String(asTime(f.time)); for (const k of ['from', 'to']) if (isObj(f[k])) f[k] = f[k].name || f[k].code; cost(f, p); link(f, 'link', p); tried(f); });
  t.bookings.forEach((b, i) => { if (!isObj(b)) return; const p = `bookings[${i}]`; date(b, 'due', p); cost(b, p); link(b, 'link', p); });
  t.dateOptions.forEach(o => { if (!isObj(o)) return; o.start = asDate(o.start); o.end = asDate(o.end); o.score = num(o.score); if (!Number.isFinite(o.score)) delete o.score; cost(o, 'dateOptions'); });
  t.sources.forEach((s, i) => { if (!isObj(s)) return; date(s, 'checked', `sources[${i}]`); link(s, 'url', `sources[${i}]`); });
  t.sources = t.sources.filter(s => !isObj(s) || s.url || s.title);
  if (!t.dates) {
    const on = t.days.map(d => d?.date).filter(isDate).sort();
    if (on.length) t.dates = { start: on[0], end: on.at(-1) };
  }

  t.days.forEach(d => { if (isObj(d)) for (const it of d.items) if (isObj(it) && typeof it.id !== 'string') delete it.id; });
  adopt(t);
  // Ids that were given come first, so a new entry can never take the id (and the votes) of an old one.
  const lists = [...[['stays', 's'], ['flights', 'f'], ['bookings', 'b'], ['dateOptions', 'o'], ['packing', 'k'], ['phrases', 'h'], ['sources', 'r'], ['members', 'm']].map(([k, p]) => [t[k], i => p + (i + 1)])];
  const all = [[t.days, i => 'd' + (i + 1)], ...lists], items = [...t.days.filter(isObj).map(d => [d.items, j => `${d.id}-${j + 1}`]), ...t.stays.filter(s => isObj(s) && s.options).map(s => [s.options, j => `${s.id}-${j + 1}`])];
  const used = new Set();
  for (const [list] of [...all, ...items]) for (const o of list) {
    if (!isObj(o)) continue;
    if (typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) && !used.has(o.id)) used.add(o.id); else delete o.id;
  }
  for (const [list, name] of [...all, ...items]) list.forEach((o, i) => {
    if (!isObj(o) || o.id) return;
    const base = name(i);
    let id = base;
    for (let n = 2; used.has(id) || taken.has(id); n++) id = `${base}-${n}`;
    used.add(id); o.id = id;
  });
  for (const s of t.stays) if (isObj(s) && s.options) s.pick = s.options.find(o => o.chosen).id;
  return t;
}

const LIMIT_KMH = { walk: 6.5, bike: 22, transit: 60, bus: 90, car: 110, taxi: 110, train: 300, ferry: 70, flight: 950 };

/**
 * Returns { errors, warnings }. The command line asks for every error to be fixed. The site also opens a file whose errors
 * are all `soft`: the plan is readable, and what is wrong is shown and can be sent back to the LLM.
 */
export function check(input) {
  const errors = [], warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const soft = (path, message) => errors.push({ path, message, soft: true });
  const warn = (path, message) => warnings.push({ path, message });
  if (!isObj(input)) { err('', 'The file must be one JSON object.'); return { errors, warnings }; }
  if (input.format !== FORMAT) (input.format == null || /^samesky/i.test(input.format) ? soft : err)('format', `Must be "${FORMAT}".`);
  const t = normalize(input, { note: soft });
  const text = (v, path, max = 2000) => {
    if (v == null) return;
    if (typeof v !== 'string') err(path, 'Must be text.');
    else if (v.length > max) (v.length > 20000 ? err : soft)(path, `Too long (max ${max} characters).`);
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
    if (seen.has(d.date)) soft(p + '.date', `${d.date} appears twice.`);
    seen.add(d.date);
    if (datesOk && (d.date < start || d.date > end)) soft(p + '.date', `${d.date} is outside the trip dates.`);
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
      else if (it.alt) cost(it.alt.cost, q + '.alt.cost');
      if (it.closed != null) {
        if (!Array.isArray(it.closed)) err(q + '.closed', 'List weekdays (0 = Sunday) and/or dates the place is closed.');
        else if (it.closed.includes(new Date(dateMs(d.date)).getUTCDay()) || it.closed.includes(d.date)) {
          soft(q, `"${it.title}" is closed on ${d.date}.`);
        }
      }
      if (!TIME.test(it.time || '')) return;
      const shut = closing(it), late = it.end && minutes(it.end) <= 360 && minutes(it.time) >= 1080; // a night out may end after midnight
      if (shut != null && minutes(it.time) >= shut) soft(q + '.time', `"${it.title}" shuts at ${it.closes}.`);
      else if (shut != null && it.end && minutes(it.end) + (late ? 1440 : 0) > shut) warn(q + '.end', `"${it.title}" shuts at ${it.closes}, before this ends.`);
      if (prev) {
        const gap = minutes(it.time) - minutes(prev.end || prev.time), travel = it.move?.minutes || 0, short = shortBy(minutes(prev.end || prev.time), minutes(it.time), it);
        if (minutes(it.time) < minutes(prev.time)) soft(q + '.time', `Starts before "${prev.title}". Put items in time order.`);
        else if (gap < 0) warn(q + '.time', `Overlaps "${prev.title}" by ${-gap} min.`);
        else if (short > 0) warn(q + '.time', `${gap} min after "${prev.title}", but getting there takes ${travel} min.`);
        if (prev.place?.lat != null && it.place?.lat != null && it.type !== 'move' && prev.type !== 'move') {
          const km = distanceKm(prev.place, it.place);
          if (km > 1.5 && !it.move) warn(q + '.move', `${km.toFixed(1)} km from "${prev.title}" with no "move" (how to get there).`);
          else if (it.move?.minutes && km / (it.move.minutes / 60) > (LIMIT_KMH[it.move.mode] || 300)) {
            warn(q + '.move', `${km.toFixed(1)} km in ${it.move.minutes} min by ${it.move.mode} is too fast.`);
          }
        }
      }
      if (it.end && minutes(it.end) < minutes(it.time) && !late && it.type !== 'move') warn(q + '.end', 'Ends before it starts.');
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
    if (!s?.name && !s?.options) return err(p + '.name', 'Missing.');
    if (!isDate(s.checkin) || !isDate(s.checkout) || s.checkin >= s.checkout) err(p, 'Needs checkin and a later checkout (YYYY-MM-DD).');
    if (!s.options) { place(s.place, p + '.place'); cost(s.cost, p + '.cost'); link(s.link, p + '.link'); text(s.note, p + '.note'); return; }
    const names = new Set();
    s.options.forEach((o, j) => {
      const q = `${p}.options[${j}]`;
      if (!o.name || typeof o.name !== 'string') return err(q + '.name', 'Missing.');
      if (names.has(o.name)) warn(q + '.name', `"${o.name}" is listed twice.`);
      names.add(o.name);
      place(o.place, q + '.place'); cost(o.cost, q + '.cost'); link(o.link, q + '.link');
      text(o.name, q + '.name', 120); text(o.why, q + '.why'); text(o.note, q + '.note');
      // The group may choose another one, and then a stop or a to-do with this name in it is wrong.
      const says = x => typeof x?.title === 'string' && o.name.length > 3 && x.title.includes(o.name);
      t.days.forEach((d, a) => d?.items?.forEach((it, b) => { if (says(it)) warn(`days[${a}].items[${b}].title`, `Names "${o.name}", but the group may choose another place to stay.`); }));
      t.bookings.forEach((b, a) => { if (says(b)) warn(`bookings[${a}].title`, `Names "${o.name}", but the group may choose another place to stay.`); });
    });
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

/** One cost per person in the home currency. Costs are per person unless "for": "group". null when there is no price or no rate. */
export function perPerson(trip, c, people) {
  const rate = c?.currency === trip.currency ? 1 : trip.rates?.[c?.currency];
  return c?.amount >= 0 && rate > 0 ? c.amount * rate / (c.for === 'group' ? people : 1) : null;
}

/** Everything per person in the home currency. */
export function estimate(trip, people = Math.max(1, trip.request?.people || trip.members?.length || 1)) {
  const out = { flights: 0, stays: 0, food: 0, activity: 0, transport: 0, other: 0 };
  const home = c => perPerson(trip, c, people) || 0;
  for (const f of trip.flights || []) out.flights += home(f.cost);
  for (const s of trip.stays || []) out.stays += home(s.cost);
  const bucket = { food: 'food', sight: 'activity', activity: 'activity', move: 'transport', stay: 'stays' };
  for (const d of trip.days || []) for (const it of d.items || []) out[bucket[it.type] || 'other'] += home(it.cost);
  out.total = Object.values(out).reduce((a, b) => a + b, 0);
  return out;
}
