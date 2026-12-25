// Choosing the dates. An LLM collects the facts; this does the arithmetic the same way every time.
import { addDays, daysBetween, isDate, dateMs } from './format.js';

/** Every start date in [from, to] that leaves room for the stay. `weekdays` limits the departure day (0 = Sunday). */
export function windows({ from, to, nights, step = 1, weekdays }) {
  if (!isDate(from) || !isDate(to) || !(nights >= 1)) throw new Error('windows needs from, to (YYYY-MM-DD) and nights');
  const out = [];
  for (let s = from; addDays(s, nights) <= to; s = addDays(s, step)) {
    if (!weekdays || weekdays.includes(new Date(dateMs(s)).getUTCDay())) out.push({ start: s, end: addDays(s, nights) });
  }
  return out;
}

const clamp = v => Math.max(0, Math.min(1, v));

/** 0..1 for how pleasant a day is outdoors. `ideal` is the high temperature the group likes. */
export function weatherScore({ high, low, rain }, ideal = 23) {
  const heat = clamp(1 - Math.max(0, Math.abs(high - ideal) - 3) / 15);
  const cold = low == null ? 1 : clamp(1 - Math.max(0, 5 - low) / 20);
  const wet = clamp(1 - (rain || 0) / 0.6); // rain = share of days with rain, 0..1
  return heat * 0.45 + cold * 0.1 + wet * 0.45;
}

/**
 * candidates: [{ start, end, price?, weather?: {high, low, rain}, crowd?: 0..1, daysOff?, fit?: 0..1 }]
 * Missing facts are left out of that candidate's average and reported, never guessed.
 */
export function rank(candidates, { weights = {}, idealHigh = 23 } = {}) {
  const w = { price: 4, weather: 3, crowd: 1.5, daysOff: 1, fit: 2, ...weights };
  const range = k => {
    const v = candidates.map(c => c[k]).filter(Number.isFinite);
    return { min: Math.min(...v), max: Math.max(...v) };
  };
  const price = range('price'), off = range('daysOff');
  const lower = (v, r) => (r.max === r.min ? 1 : 1 - (v - r.min) / (r.max - r.min));
  return candidates.map(c => {
    const parts = {};
    // The spread also counts: a 3% saving should not beat a much better week.
    if (Number.isFinite(c.price)) parts.price = clamp(1 - (c.price / price.min - 1) / 0.6);
    if (c.weather && Number.isFinite(c.weather.high)) parts.weather = weatherScore(c.weather, idealHigh);
    if (Number.isFinite(c.crowd)) parts.crowd = clamp(1 - c.crowd);
    if (Number.isFinite(c.daysOff)) parts.daysOff = lower(c.daysOff, off);
    if (Number.isFinite(c.fit)) parts.fit = clamp(c.fit);
    const known = Object.keys(parts), sum = known.reduce((a, k) => a + w[k], 0);
    const score = sum ? known.reduce((a, k) => a + parts[k] * w[k], 0) / sum : 0;
    const missing = ['price', 'weather', 'crowd'].filter(k => !(k in parts));
    return { ...c, nights: daysBetween(c.start, c.end), score: Math.round(score * 100), parts, missing };
  }).sort((a, b) => a.missing.includes('price') - b.missing.includes('price') || b.score - a.score || a.start.localeCompare(b.start));
}
