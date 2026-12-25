#!/usr/bin/env node
// Command line for LLM agents and people. No packages to install; needs Node 22 or newer.
import { readFile, writeFile } from 'node:fs/promises';
import { check, extractTrip, normalize, addDays, isDate, estimate } from '../core/format.js';
import { windows, rank } from '../core/rank.js';
import { keysFromSecret, keysFromHash, linkHash, newSecret, packLink, b64url, random } from '../core/crypto.js';
import { tripPage } from '../core/page.js';
import { connectOnce, RELAYS, Relay } from '../core/sync.js';
import { merge, diffTrip, toTrip, toFile, fitTo } from '../core/records.js';

const HELP = `samesky <command>

Choosing dates
  windows  --from 2027-04-01 --to 2027-06-30 --nights 7 [--step 3] [--weekdays 5,6]
  climate  --lat 38.72 --lon -9.14 --from 2027-04-01 --to 2027-06-30 [--years 5]   (Open-Meteo, no key)
  holidays --country PT --from 2027-04-01 --to 2027-06-30                         (Nager.Date, no key)
  flights  --from ICN --to LIS --start 2027-05-10 --end 2027-05-17 [--adults 2] [--currency KRW]  (needs SERPAPI_KEY)
  rank     candidates.json [--ideal 23] [--weights price=4,weather=3]

Making the trip
  check    trip.json            problems to fix before sharing
  pack     trip.json            a link that carries the whole plan (works without a network)
  page     trip.json [open-trip.html]   a small page with one button that opens the trip (no network needed)
  page     prices.json                  the same for new prices (llms.txt, section 8)
  publish  trip.json            puts it online, encrypted; prints an edit link and a view link
  pull     "<edit link>" [out.json]
  push     "<edit link>" trip.json      sends a changed plan; votes, records and spending stay

  relays                        checks that the public relays accept what this app sends

Options: --site https://… (default: $SAMESKY_SITE or the public site), --relays wss://a,wss://b`;

const SITE = 'https://hangi-n42.github.io/samesky/';
const [cmd, ...rest] = process.argv.slice(2), opt = {}, args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
  else args.push(rest[i]);
}
const site = (opt.site || process.env.SAMESKY_SITE || SITE).replace(/#.*$/, '');
const relays = typeof opt.relays === 'string' ? opt.relays.split(',') : undefined;
const print = v => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const fail = m => { console.error(m); process.exit(1); };
const need = (...names) => { for (const n of names) if (opt[n] === undefined || opt[n] === true) fail(`Missing --${n}\n\n${HELP}`); };
const get = async url => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) }).catch(e => fail(`Could not reach ${new URL(url).host} (${e.cause?.code || e.message}). Use web search instead and mark the result as an estimate.`));
  const body = await r.json().catch(() => ({}));
  if (!r.ok) fail(`${new URL(url).host} answered ${r.status}: ${body.reason || body.error || ''}`);
  return body;
};

async function load(file) {
  if (!file) fail(HELP);
  const { trip, error, detail } = extractTrip(await readFile(file, 'utf8'));
  if (error) fail(`${file}: ${error}${detail ? ' – ' + detail : ''}`);
  return trip;
}
function report(trip) {
  const { errors, warnings } = check(trip);
  for (const e of errors) console.error(`ERROR   ${e.path || '(file)'}: ${e.message}`);
  for (const w of warnings) console.error(`warning ${w.path}: ${w.message}`);
  return errors.length;
}
/** What the site would not accept in an answer to "check prices again" (llms.txt, section 8). */
function priceProblems({ trip, prices }) {
  const out = trip ? [] : ['ERROR   trip: Copy it from the request.'];
  prices.forEach((p, i) => { if (!/^(flight|stay|bed):.+\|/.test(p?.id || '')) out.push(`ERROR   prices[${i}].id: Copy it exactly from the request.`); else if (!p.failed && !(p.amount > 0 && /^[A-Z]{3}$/.test(p.currency || '') && /^https?:/.test(p.source || '') && isDate(p.checked))) out.push(`ERROR   prices[${i}]: Needs amount, currency, source and checked, or "failed" with the reason.`); });
  return out;
}
async function send(keys, trip, base) {
  const { trip: t, sync } = base || await connectOnce(keys, { device: b64url(random(6)), relays: keys.relays || relays });
  if (!sync.online) { sync.stop(); return 0; }
  const changes = diffTrip(t.records, fitTo(t.records, trip), t.device);
  merge(t.records, changes);
  await sync.flush();
  const end = Date.now() + 15000;
  while (!sync.saved && Date.now() < end) await new Promise(r => setTimeout(r, 200));
  await new Promise(r => setTimeout(r, 1200)); // let the slower relays finish
  const ok = sync.saved;
  sync.stop();
  return ok ? { changed: changes.length } : 0;
}

const commands = {
  windows() { need('from', 'to', 'nights'); print(windows({ from: opt.from, to: opt.to, nights: +opt.nights, step: +(opt.step || 1), weekdays: opt.weekdays?.split(',').map(Number) })); },

  async climate() {
    need('lat', 'lon', 'from', 'to');
    if (!isDate(opt.from) || !isDate(opt.to)) fail('Dates must be YYYY-MM-DD.');
    // Same calendar weeks in past years. This is a normal, not a forecast.
    const years = +(opt.years || 5), last = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), weeks = new Map();
    const shift = (d, n) => { const x = `${+d.slice(0, 4) - n}${d.slice(4)}`; return isDate(x) ? x : `${+d.slice(0, 4) - n}-02-28`; };
    let used = 0;
    for (let n = 1; used < years && n <= years + 2; n++) {
      if (shift(opt.to, n) > last) continue;
      used++;
      const d = (await get(`https://archive-api.open-meteo.com/v1/archive?latitude=${+opt.lat}&longitude=${+opt.lon}&start_date=${shift(opt.from, n)}&end_date=${shift(opt.to, n)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`)).daily;
      d.time.forEach((_, i) => {
        const w = addDays(opt.from, Math.floor(i / 7) * 7);
        const x = weeks.get(w) || { high: [], low: [], rain: [] };
        if (d.temperature_2m_max[i] != null) { x.high.push(d.temperature_2m_max[i]); x.low.push(d.temperature_2m_min[i]); x.rain.push(d.precipitation_sum[i] >= 1 ? 1 : 0); }
        weeks.set(w, x);
      });
    }
    const avg = a => a.reduce((p, c) => p + c, 0) / a.length;
    print({ years: used, source: 'https://open-meteo.com/', note: 'Averages of past years, not a forecast. rain = share of days with 1 mm or more.', weeks: [...weeks].filter(([, x]) => x.high.length).map(([week, x]) => ({ week, high: +avg(x.high).toFixed(1), low: +avg(x.low).toFixed(1), rain: +avg(x.rain).toFixed(2) })) });
  },

  async holidays() {
    need('country', 'from', 'to');
    const out = [];
    for (let y = +opt.from.slice(0, 4); y <= +opt.to.slice(0, 4); y++) out.push(...await get(`https://date.nager.at/api/v3/PublicHolidays/${y}/${encodeURIComponent(opt.country)}`));
    print(out.filter(h => h.date >= opt.from && h.date <= opt.to).map(h => ({ date: h.date, name: h.localName, english: h.name, nationwide: h.global })));
  },

  async flights() {
    need('from', 'to', 'start');
    const key = process.env.SERPAPI_KEY;
    if (!key) fail('No SERPAPI_KEY. Look the fare up on a flight search page instead and note the page and date.');
    const q = new URLSearchParams({ engine: 'google_flights', departure_id: opt.from, arrival_id: opt.to, outbound_date: opt.start, type: opt.end ? 1 : 2, currency: opt.currency || 'USD', adults: opt.adults || 1, api_key: key });
    if (opt.end) q.set('return_date', opt.end);
    const r = await get('https://serpapi.com/search.json?' + q);
    print({ checked: new Date().toISOString().slice(0, 10), currency: opt.currency || 'USD', note: `Total for ${opt.adults || 1} adult(s).`, page: r.search_metadata?.google_flights_url, insight: r.price_insights,
      options: [...(r.best_flights || []), ...(r.other_flights || [])].slice(0, 8).map(o => ({ price: o.price, minutes: o.total_duration, stops: o.flights.length - 1, legs: o.flights.map(f => `${f.flight_number} ${f.departure_airport.id} ${f.departure_airport.time} → ${f.arrival_airport.id} ${f.arrival_airport.time}`) })) });
  },

  async rank() {
    if (!args[0]) fail(HELP);
    const list = JSON.parse(await readFile(args[0], 'utf8'));
    const weights = opt.weights ? Object.fromEntries(opt.weights.split(',').map(p => { const [k, v] = p.split('='); return [k, +v]; })) : {};
    print(rank(Array.isArray(list) ? list : list.candidates, { weights, idealHigh: +(opt.ideal || 23) }));
  },

  async check() {
    const trip = await load(args[0]), bad = report(trip);
    if (bad) fail(`\n${bad} error(s). Fix them and run check again.`);
    const e = estimate(normalize(trip));
    print(`OK. ${trip.days.length} days, about ${Math.round(e.total).toLocaleString('en')} ${trip.currency} per person.`);
  },
  async page() {
    const { prices } = args[0] ? extractTrip(await readFile(args[0], 'utf8')) : {}, trip = prices || await load(args[0]);
    if (prices) { const bad = priceProblems(prices); if (bad.length) fail(bad.join('\n')); } else if (report(trip)) fail('Fix the errors first.');
    const out = args[1] || (prices ? 'new-prices.html' : 'open-trip.html');
    await writeFile(out, tripPage(trip, site));
    print(`Wrote ${out}. Give this file to the person: opening it and pressing its button ${prices ? 'shows the new prices' : 'opens the trip'}.`);
  },
  async pack() {
    const trip = await load(args[0]);
    if (report(trip)) fail('Fix the errors first.');
    const url = site + await packLink(trip);
    if (typeof opt.out === 'string') await writeFile(opt.out, url);
    print(url);
  },
  async publish() {
    const trip = await load(args[0]);
    if (report(trip)) fail('Fix the errors first.');
    const keys = await keysFromSecret(newSecret());
    const r = await send(keys, trip);
    if (!r) { print(`No relay could be reached from here. Give this link instead; the site puts the trip online when it is opened:\n\n${site}${await packLink(trip)}`); return; }
    print(`Edit link (for the people going):\n${site}${linkHash(keys, { relays })}\n\nView link (read only, no spending):\n${site}${linkHash(keys, { view: true, relays })}`);
  },
  async pull() {
    const keys = await keysFromHash(new URL(args[0] || fail(HELP)).hash) || fail('That is not a trip link.');
    const { trip, sync } = await connectOnce(keys, { device: 'cli', relays: keys.relays || relays });
    sync.stop();
    if (!trip.records.size) fail(sync.heard ? 'No trip found behind this link.' : 'No relay could be reached from here.');
    // `asOf` lets push tell what friends changed after this moment, and leave it alone.
    const asOf = Math.max(...[...trip.records.values()].map(r => r.t));
    const out = JSON.stringify({ ...toFile(toTrip(trip.records), { withPrivate: true }), asOf }, null, 2);
    if (args[1]) { await writeFile(args[1], out); print(`Saved ${args[1]}`); } else print(out);
  },
  async push() {
    const keys = await keysFromHash(new URL(args[0] || fail(HELP)).hash) || fail('That is not a trip link.');
    if (!keys.canEdit) fail('That is a view link. Ask for the edit link.');
    const trip = await load(args[1]);
    if (report(trip)) fail('Fix the errors first.');
    const base = await connectOnce(keys, { device: b64url(random(6)), relays: keys.relays || relays });
    if (!base.trip.records.size) { base.sync.stop(); fail('Could not read the current trip, so nothing was sent.'); }
    const r = await send(keys, trip, base);
    if (!r) fail('Not saved: no relay confirmed it.');
    print(`Saved. ${r.changed} thing(s) changed.`);
  },

  async relays() {
    const keys = await keysFromSecret(newSecret()), { signEvent, docTag } = await import('../core/crypto.js');
    let good = 0;
    for (const url of relays || RELAYS) {
      const line = await new Promise(res => {
        const t = setTimeout(() => { r.close(); res('no connection'); }, 12000);
        const r = new Relay(url, { async open() {
          const e = await signEvent(keys, { d: await docTag(keys, 'check'), type: 'doc', content: 'A'.repeat(54000) });
          const p = await r.publish(e), q = p.ok ? await r.query({ authors: [keys.pub], kinds: [30078], '#t': ['doc'] }) : null;
          clearTimeout(t); r.close(); res(p.ok && q.events.length ? 'ok' : `refused: ${p.why || 'not returned'}`);
        } });
      });
      if (line === 'ok') good++;
      print(`${url}  ${line}`);
    }
    if (good < 2) fail('Fewer than two relays work.');
  },
};
if (!commands[cmd]) { console.error(HELP); process.exit(cmd && cmd !== 'help' ? 1 : 0); }
await commands[cmd]();
process.exit(0);
