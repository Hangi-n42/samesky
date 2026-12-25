// Running late: move the rest of a day in one go. Pure functions; nothing is written here, the caller shows the result first.
import { minutes, addDays, shortBy, closing } from './format.js';

const DAY = 1440;
const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Transport that leaves at its own time, whether we are there or not. */
export const byTimetable = it => it.type === 'move' && ['train', 'flight', 'ferry', 'bus'].includes(it.move?.mode);

/**
 * The stops of `day` from the one with id `from` on, `by` minutes later.
 * What is booked (`booked`: a set of stop ids) or runs to a timetable keeps its time, and so does what comes after it: once people
 * catch the 13:00 train, the evening is as planned. `flip`: ids the person switched, from moving to staying or back.
 * `going`: the first stop has already begun, so only its end moves. `next`: the day after, for what slips past midnight.
 * Each row: { it, held, why, time, end, day, late, closes, over, blocked }.
 */
export function shiftDay(day, { from, by, booked = new Set(), flip = new Set(), going = false, next = null }) {
  const timed = day.items.filter(it => it.time), at = Math.max(0, timed.findIndex(it => it.id === from)), rows = [];
  let moving = true, prev = null; // prev: the stop before, on a clock that runs past midnight, as it was and as it will be
  for (const [i, it] of timed.entries()) {
    const start = minutes(it.time), end = it.end ? minutes(it.end) + (minutes(it.end) < start ? DAY : 0) : null;
    if (i < at) { prev = { it, was: end ?? start, now: end ?? start }; continue; }
    const row = { it, held: false, why: null }, begun = going && i === at;
    let a = start, b = end;
    if (begun) { if (end != null) b = end + by; row.why = 'going'; }
    else {
      const why = booked.has(it.id) ? 'booked' : byTimetable(it) ? 'timetable' : moving ? null : 'after';
      row.held = flip.has(it.id) ? !why : !!why;
      if (row.held) row.why = why || 'chosen';
      moving = !row.held;
      if (moving) { a = start + by; if (end != null) b = end + by; }
    }
    // Only what this change causes is reported; a plan that was tight before is the business of the usual check.
    if (prev) { const now = shortBy(prev.now, a, it), was = shortBy(prev.was, start, it); if (now > Math.max(0, was)) row.late = { minutes: now, after: prev.it.title }; }
    const shut = closing(it);
    if (shut != null && (a !== start || b !== end)) { if (a >= shut) row.closes = 'shut'; else if (b != null && b > shut && b > (end ?? 0)) row.closes = 'early'; }
    prev = { it, was: end ?? start, now: b ?? a };
    if (a >= DAY) { row.over = true; if (next?.date === addDays(day.date, 1)) row.day = next.id; else row.blocked = true; }
    row.time = clock(a); row.end = b == null ? undefined : clock(b);
    rows.push(row);
  }
  return rows;
}

/** What to write, and what was there before. */
export const changesOf = rows => rows.filter(r => r.time !== r.it.time || r.end !== r.it.end || r.day).map(({ it, time, end, day }) => ({
  id: it.id, part: { time, end, ...(day ? { day, n: undefined } : {}) }, was: { time: it.time, end: it.end, ...(day ? { day: it.day, n: it.n } : {}) },
}));
