// Choosing where to sleep: what the candidates of one stay cost, how near they are, who likes them. Pure functions.
import { distanceKm, perPerson } from './format.js';
import { cityOf, stateOf } from './booking.js';

const known = p => p?.lat != null && p.lon != null;
/** Typical distance in km, in a straight line, from a candidate to what is planned in that city; null when unknown. */
export function nearness(trip, stay, bed) {
  if (!known(bed.place)) return null;
  const city = cityOf(trip, stay), days = trip.days.filter(d => stay.checkin <= d.date && d.date <= stay.checkout && d.city === city);
  const km = days.flatMap(d => d.items).filter(i => i.type !== 'move' && i.type !== 'stay' && known(i.place)).map(i => distanceKm(bed.place, i.place)).sort((a, b) => a - b);
  return km.length ? km[km.length >> 1] : null;
}
/** What choosing `bed` adds per person, against the one chosen now; null when either price is missing. */
export function extra(trip, stay, bed, people) {
  const now = stay.options.find(o => o.id === stay.pick), a = perPerson(trip, now?.cost, people), b = perPerson(trip, bed.cost, people);
  return a == null || b == null ? null : b - a;
}
export const votesFor = (trip, id) => Object.keys(trip.votes[id] || {}).filter(m => trip.votes[id][m] > 0 && trip.members.some(x => x.id === m));
/** { voters, top, most }: who has voted at all, and the candidates with the most votes. Two or more in `top`: the group is split. */
export function tally(trip, stay) {
  const list = stay.options.map(o => ({ o, v: votesFor(trip, o.id) })), most = Math.max(0, ...list.map(x => x.v.length));
  return { voters: new Set(list.flatMap(x => x.v)).size, most, top: most ? list.filter(x => x.v.length === most).map(x => x.o) : [] };
}
/** Candidates are still open while the stay lies ahead and is not booked. */
export const undecided = (trip, stay, date) => stay.options?.length > 1 && stay.checkin >= date && stateOf(trip, stay) !== 'booked';

const FAR = 1;
/**
 * The days were timed around another candidate than the one chosen, far enough apart to matter:
 * { from: that candidate, km } with km null when a position is missing. null when the times still hold.
 */
export function offPlan(stay) {
  const from = stay.planned && stay.planned !== stay.pick && stay.options?.find(o => o.id === stay.planned);
  if (!from) return null;
  const km = known(from.place) && known(stay.place) ? distanceKm(from.place, stay.place) : null;
  return km != null && km < FAR ? null : { from, km };
}
export const stayDays = (stay, date) => stay.checkin <= date && date <= stay.checkout;
/** The chosen place for a stop at "the hotel": one without a place of its own, or with the place of any candidate. */
export function hotelAt(trip, day, it) {
  if (it.type !== 'stay') return null;
  const here = trip.stays.filter(s => s.options && stayDays(s, day.date)), p = it.place;
  if (!p) return here.length === 1 ? here[0] : null; // on a day between two cities it could be either
  return here.find(s => s.options.some(o => (p.name && (p.name === o.name || p.name === o.place?.name)) || (known(p) && known(o.place) && distanceKm(p, o.place) < 0.05))) || null;
}
