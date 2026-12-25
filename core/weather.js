// The forecast for the days of a trip, from Open-Meteo (no key; CC BY 4.0). Pure functions.
// Only real forecasts: a day outside its range has none, and nothing here falls back to averages.
import { addDays, distanceKm, minutes } from './format.js';

export const REACH = 10; // days asked for. Always the same number, so a request says nothing about when the trip is.
const FRESH = 3 * 36e5, OLD = 24 * 36e5, LIKELY = 60;
const near = (list, p) => list.map(s => ({ s, km: distanceKm(s, p) })).sort((a, b) => a.km - b.km)[0];
const has = p => p?.lat != null && p.lon != null;

/** Where a day happens: the points of its stops, or the bed, or the destination when the trip has a single city. */
function pointsOf(trip, day) {
  const p = day.items.filter(it => it.move?.mode !== 'flight' && has(it.place)).map(it => it.place);
  if (p.length) return p;
  const bed = trip.stays.find(s => s.checkin <= day.date && day.date < s.checkout && has(s.place));
  if (bed) return [bed.place];
  return has(trip.destination) && new Set(trip.days.map(d => d.city).filter(Boolean)).size < 2 ? [trip.destination] : [];
}
/** Places to ask about for the days a forecast can cover, rounded to about 10 km. Empty: nothing to ask. */
export function spotsOf(trip, today) {
  const out = [], last = addDays(today, REACH - 1);
  for (const day of trip.days) if (day.date >= today && day.date <= last) for (const p of pointsOf(trip, day)) {
    const r = { lat: +(+p.lat).toFixed(1), lon: +(+p.lon).toFixed(1) };
    if (out.length < 12 && !(near(out, r)?.km < 15)) out.push(r);
  }
  return out;
}
export const forecastUrl = spots => `https://api.open-meteo.com/v1/forecast?latitude=${spots.map(s => s.lat).join()}&longitude=${spots.map(s => s.lon).join()}&daily=weather_code,temperature_2m_max,temperature_2m_min&hourly=precipitation_probability,weather_code&timezone=auto&forecast_days=${REACH}`;

/** The answer, cut down to what is shown and kept: { at, spots: [{ lat, lon, days: { date: { code, high, low, rain: [24], codes: [24] } } }] }. */
export function readForecast(json, spots, at = Date.now()) {
  const list = [json].flat();
  if (list.length !== spots.length) throw new Error('unexpected answer');
  return { at, spots: spots.map((s, i) => {
    const { daily: d, hourly: h } = list[i], days = {};
    d.time.forEach((date, n) => {
      if (d.temperature_2m_max[n] == null || d.temperature_2m_min[n] == null) return;
      days[date] = { code: d.weather_code[n], high: Math.round(d.temperature_2m_max[n]), low: Math.round(d.temperature_2m_min[n]), rain: h.precipitation_probability.slice(n * 24, n * 24 + 24), codes: h.weather_code.slice(n * 24, n * 24 + 24) };
    });
    return { ...s, days };
  }) };
}
export const usable = (w, now = Date.now()) => !!w && now - w.at < OLD;
/** Ask again: when it has aged, or when the plan now goes somewhere the last answer does not cover. */
export const stale = (w, spots, now = Date.now()) => !w || now - w.at > FRESH || spots.some(s => !(near(w.spots, s)?.km < 15));

export const kindOfCode = c => (c >= 95 ? 'storm' : c >= 71 && c <= 77 || c === 85 || c === 86 ? 'snow' : c >= 51 ? 'rain' : c >= 2 ? 'cloud' : 'sun');
const at = (w, p, date) => { const n = near(w.spots, p); return n?.km < 25 ? n.s.days[date] : undefined; };

/** One line for a day, from hour `from` on: { high, low, kind, rain, hours: [start, end] | null }. null when there is no forecast. */
export function dayWeather(w, trip, day, from = 0) {
  if (!w) return null;
  const found = pointsOf(trip, day).map(p => at(w, p, day.date)).filter(Boolean);
  if (!found.length) return null;
  const f = [...new Set(found)].sort((a, b) => found.filter(x => x === b).length - found.filter(x => x === a).length)[0];
  // The value for 16:00 covers 15:00 to 16:00.
  const awake = f.rain.map((v, h) => ({ v: v ?? 0, h })).filter(x => x.h > Math.max(7, Math.floor(from))), wet = awake.filter(x => x.v >= LIKELY);
  let hours = null;
  if (wet.length) { let end = wet[0].h; while (wet.some(x => x.h === end + 1)) end++; hours = [wet[0].h - 1, end]; }
  return { high: f.high, low: f.low, kind: kindOfCode(f.code), rain: Math.max(0, ...awake.map(x => x.v)), hours };
}
/** Rain or snow while a stop is on: { rain, kind }, or null when it is not likely or not known. */
export function wetAt(w, it, day) {
  const f = w && it.time && has(it.place) && at(w, it.place, day.date);
  if (!f) return null;
  const a = minutes(it.time) / 60, end = it.end ? minutes(it.end) / 60 : a + 1, b = end < a ? 24 : end;
  let rain = 0, kind = 'rain';
  for (let h = Math.floor(a) + 1; h <= Math.min(23, Math.ceil(b)); h++) { rain = Math.max(rain, f.rain[h] ?? 0); const k = kindOfCode(f.codes[h]); if (k === 'snow' || k === 'storm') kind = k; }
  return rain >= LIKELY ? { rain, kind } : null;
}

const WET = /비가|비 ?오|비올|비 예보|우천|날씨|안개|바람|눈이|흐리|\b(rain\w*|wet|weather|fog\w*|mist\w*|snow\w*|storm\w*|wind\w*|cloud\w*)\b/i;
const OTHER = /줄이|쉬면|쉬는|휴무|품절|매진|동나|자리가|피곤|힘들|\b(lines?|queues?|clos\w+|sold|full|busy|crowd\w*|tired|holiday|shut)\b/i;
/** Whether a stop's plan B makes sense because of rain. "If the queue is long" does not, and neither does the stop it was swapped from. */
export function helpsInRain(it) {
  if (!it.alt?.title || it.alt.was) return false;
  const why = `${it.alt.title} ${it.alt.note || ''}`;
  return WET.test(why) || (['sight', 'activity'].includes(it.type) && !OTHER.test(why));
}

const SWAP = ['title', 'type', 'place', 'cost', 'closed', 'closes', 'link', 'note', 'move'];
/** Plan B becomes the stop and the stop becomes plan B, whole, so swapping again brings everything back. */
export function swapped(it) {
  const { title, was, ...b } = it.alt, part = Object.fromEntries(SWAP.map(k => [k, b[k]])), alt = Object.fromEntries(SWAP.filter(k => it[k] !== undefined).map(k => [k, it[k]]));
  if (!was) alt.was = true;
  return { ...part, title, type: b.type || it.type, alt };
}
