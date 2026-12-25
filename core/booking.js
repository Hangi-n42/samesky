// Links that open a booking site with the trip's own places, dates and head count filled in. Pure functions.
// Only addresses that were opened and seen to fill in correctly are here (December 2026). Sites change them without notice, and some
// quietly fall back to today, two guests or one passenger when a value is missing or out of range. So anything outside
// what was tested gets an ordinary web search instead: no filled-in dates is better than wrong ones.
import { isDate, daysBetween } from './format.js';
import { nearCity } from './cities.js';

export const LIMIT = { ahead: 360, nights: 90, flyers: 8, guests: 16, beds: 20, city: { nights: 27, guests: 8 }, expedia: 290 };

// City names people and LLMs write instead of a code. Anything else must carry its code, as llms.txt asks.
const CODES = {
  ICN: '인천 incheon', SEL: '서울 seoul', GMP: '김포 gimpo', PUS: '부산 김해 busan', CJU: '제주 jeju', TYO: '도쿄 tokyo', NRT: '나리타 narita', HND: '하네다 haneda',
  OSA: '오사카 osaka', KIX: '간사이 kansai', NGO: '나고야 nagoya', FUK: '후쿠오카 fukuoka', CTS: '삿포로 신치토세 sapporo', OKA: '오키나와 나하 okinawa naha',
  TPE: '타이베이 taipei', HKG: '홍콩 hongkong', BKK: '방콕 bangkok', SIN: '싱가포르 singapore', DAD: '다낭 danang', HAN: '하노이 hanoi', SGN: '호찌민 호치민',
  LIS: '리스본 lisbon', OPO: '포르투 porto', LON: '런던 london', PAR: '파리 paris', ROM: '로마 rome', BCN: '바르셀로나 barcelona', MAD: '마드리드 madrid', NYC: '뉴욕',
};
const BY_NAME = new Map(Object.entries(CODES).flatMap(([c, names]) => names.split(' ').map(n => [n, c])));
const CITY = [['ICN', 'GMP', 'SEL'], ['NRT', 'HND', 'TYO'], ['KIX', 'ITM', 'UKB', 'OSA'], ['LHR', 'LGW', 'STN', 'LTN', 'LCY', 'LON'], ['CDG', 'ORY', 'PAR'], ['FCO', 'CIA', 'ROM'], ['JFK', 'EWR', 'LGA', 'NYC'], ['BKK', 'DMK'], ['TPE', 'TSA']];
const metro = c => CITY.find(l => l.includes(c))?.at(-1) || c;

/** "ICN", "인천 (ICN)", "Seoul ICN" and "인천공항" -> "ICN". null when it is not certain. */
export function airport(text) {
  const s = String(text || '').trim();
  if (/^[A-Z]{3}$/i.test(s)) return s.toUpperCase();
  const inside = s.match(/[([]\s*([A-Z]{3})\s*[)\]]/);
  if (inside) return inside[1];
  const caps = s.match(/[A-Z]{2,}/g) || [];
  if (caps.length === 1 && caps[0].length === 3 && !['USA', 'UAE'].includes(caps[0])) return caps[0];
  const words = s.toLowerCase().replace(/국제공항|공항|international|airport/g, ' ').split(/[^\p{L}]+/u).filter(Boolean), codes = words.map(w => BY_NAME.get(w));
  return codes.length && codes.every(Boolean) && new Set(codes.map(metro)).size === 1 ? codes.at(-1) : null;
}

// ---- where a price was read ----
const HOSTS = { google: ['google', '구글 항공권', 'Google Flights'], skyscanner: ['skyscanner', '스카이스캐너', 'Skyscanner'], naver: ['naver', '네이버', 'Naver'], kayak: ['kayak', '카약', 'Kayak'], myrealtrip: ['myrealtrip', '마이리얼트립', 'Myrealtrip'], trip: ['trip', '트립닷컴', 'Trip.com'],
  expedia: ['expedia', '익스피디아', 'Expedia'], yeogi: ['yeogi', '여기어때', 'Yeogi'], booking: ['booking', '부킹닷컴', 'Booking.com'], airbnb: ['airbnb', '에어비앤비', 'Airbnb'], agoda: ['agoda', '아고다', 'Agoda'], hotels: [null, '호텔스닷컴', 'Hotels.com'],
  koreanair: [null, '대한항공', 'Korean Air'], flyasiana: [null, '아시아나항공', 'Asiana'], jejuair: [null, '제주항공', 'Jeju Air'], jinair: [null, '진에어', 'Jin Air'], twayair: [null, '티웨이항공', 'T’way'], airbusan: [null, '에어부산', 'Air Busan'], rakuten: [null, '라쿠텐 트래블', 'Rakuten Travel'], jalan: [null, '자란넷', 'Jalan'] };
/** The site a price was read on: { id, name }. `id` only when we can open a search there. An unknown site goes by its address. */
export function siteOf(url, lang = 'en') {
  let host; try { host = new URL(url).hostname.replace(/^(www|m)\./, ''); } catch { return null; }
  const base = host.match(/([a-z0-9-]+)\.(?:com?\.[a-z]{2}|[a-z]{2,})$/)?.[1], h = Object.hasOwn(HOSTS, base || '') && HOSTS[base];
  if (base === 'google' && /hotel/.test(url)) return { id: null, name: pick(lang, '구글 호텔', 'Google Hotels') };
  return h ? { id: h[0], name: pick(lang, h[1], h[2]) } : { id: null, name: host };
}
/** The site where the price was read comes first, so that the last look before paying is at the same page. */
function seenFirst(sites, cost) {
  const id = cost?.basis === 'seen' && siteOf(cost.source)?.id, at = id ? sites.findIndex(x => x.id === id) : -1;
  return at < 0 ? sites : [{ ...sites[at], seen: true }, ...sites.filter((_, i) => i !== at)];
}

// ---- what is booked ----
/** What `booked` holds: the dates it was booked for, and which candidate if there are several. When the plan moves later, the two no longer match and the site can say so. */
export const bookedKey = x => (x.checkin ? `${x.checkin}~${x.checkout}${x.pick ? '#' + x.pick : ''}` : `${x.from}>${x.to}@${x.date || ''}`);
/** 'open', 'booked' or 'moved' (booked, then the plan changed). A ticked to-do that clearly means this flight or stay counts too. */
export function stateOf(trip, x) {
  if (x.booked) return x.booked === bookedKey(x) ? 'booked' : 'moved';
  return coveringOf(trip, x).some(b => b.done) ? 'booked' : 'open';
}
/** The to-dos that clearly stand for this flight or stay. */
export const coveringOf = (trip, x) => (trip.bookings || []).filter(b => { const c = coveredBy(trip, b); return c.sure && partsOf(c).some(p => p.id === x.id && !p.checkin === !x.checkin); });
export const partOf = (trip, ref) => { const [kind, id] = ref.split(':'); return { booking: trip.bookings, stay: trip.stays, flight: trip.flights }[kind]?.find(x => x.id === id); };
export const refOf = x => (x.checkin ? 'stay:' : 'flight:') + x.id;
export const partsOf = c => [...c.tickets.flat().flatMap(l => l.parts), ...c.stays];

// ---- flights ----
const same = (a, b) => { const x = airport(a), y = airport(b); return x && y ? metro(x) === metro(y) : String(a).trim() === String(b).trim(); };
/**
 * Flights as people buy them: there and back is one ticket (also when it returns from another city), hops in between are their own.
 * Returns [[leg, …]], where a leg is { from, to, date, parts } and `parts` are the flights of the trip it covers.
 */
export function tickets(trip) {
  const flights = [...(trip.flights || [])];
  if (flights.every(f => isDate(f.date))) flights.sort((a, b) => a.date.localeCompare(b.date) || (a.time && b.time ? a.time.localeCompare(b.time) : 0));
  const legs = [];
  for (const f of flights) {
    const last = legs.at(-1);
    // A change of planes on the way: same day, or overnight with nowhere to sleep. Going straight back is not a change.
    const gap = last && isDate(f.date) && isDate(last.till) ? daysBetween(last.till, f.date) : -1;
    const bed = (trip.stays || []).some(s => s.checkin <= last?.till && last?.till < s.checkout);
    if (last && same(last.to, f.from) && !same(last.from, f.to) && (gap === 0 || (gap === 1 && trip.stays?.length && !bed))) { last.to = f.to; last.till = f.date; last.parts.push(f); }
    else legs.push({ from: f.from, to: f.to, date: f.date, till: f.date, parts: [f] });
  }
  const out = [];
  for (let rest = legs; rest.length;) {
    const [first, ...more] = rest, back = more.findIndex(l => same(l.to, first.from));
    if (back < 0) { out.push([first]); rest = more; } else { out.push([first, more[back]]); rest = [...more.slice(0, back), ...more.slice(back + 1)]; }
  }
  return out;
}

const bytes = s => [...new TextEncoder().encode(s)];
const field = (n, b) => [n << 3 | 2, b.length, ...b];
/** Google Flights keeps a search in one packed value (`tfs`). Its other form, ?q=, makes up a return date for one-way trips. */
function tfs(legs, people, kind) {
  const b = legs.flatMap(l => field(3, [...field(2, bytes(l.date)), ...field(13, field(2, bytes(l.a))), ...field(14, field(2, bytes(l.b)))]));
  for (let i = 0; i < people; i++) b.push(8 << 3, 1); // one adult each
  b.push(9 << 3, 1, 0x98, 0x01, kind); // economy; 1 there and back, 2 one way, 3 several cities
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Codes that stand for a whole city. Myrealtrip has to be told which kind it gets.
const WHOLE = new Set('SEL TYO OSA SPK BJS LON PAR ROM MIL STO NYC WAS CHI'.split(' '));
const KOREA = new Set('SEL ICN GMP PUS CJU TAE KWJ CJJ RSU USN KUV HIN KPO WJU YNY MWX'.split(' '));
const web = words => `https://www.google.com/search?q=${encodeURIComponent(words.filter(Boolean).join(' ').slice(0, 160))}`;
const q = o => new URLSearchParams(o).toString();
const pick = (lang, ko, en) => (lang === 'ko' ? ko : en);

/**
 * How to look for one ticket: { kind, legs, people, sites: [{ id, name, url }], exact, why }. null when nothing is left to book.
 * `exact: false`: a plain web search, where the person sets the dates; `why` says what was missing.
 */
export function findFlight(trip, ticket, { people = 1, today, lang = 'en' }) {
  const open = ticket.filter(l => !l.parts.every(p => stateOf(trip, p) === 'booked') && !(isDate(l.date) && l.date < today));
  if (!open.length) return null;
  const legs = open.map(l => ({ from: l.from, to: l.to, date: l.date, a: airport(l.from), b: airport(l.to) }));
  const [x, y] = legs, kind = !y ? 'oneway' : x.a && x.a === y.b && x.b === y.a ? 'round' : 'multi';
  const why = legs.some(l => !isDate(l.date)) ? 'date' : legs.some(l => !l.a || !l.b || l.a === l.b) ? 'place' : legs.some(l => daysBetween(today, l.date) > LIMIT.ahead) ? 'early' : null;
  if (why) return { kind, legs, people, exact: false, why, sites: [{ name: 'Google', url: web([...legs.map(l => `${l.from} ${l.to}`), pick(lang, '항공권', 'flights'), ...legs.map(l => l.date)]) }] };
  // Beyond these numbers the sites silently search for fewer people, so ask for one and say so.
  const n = people > LIMIT.flyers ? 1 : people, day = d => d.slice(2).replace(/-/g, '');
  const ko = lang === 'ko', round = kind === 'round', dates = legs.map(l => l.date), at = ko ? 'kr' : 'www';
  // `book`: sells the ticket itself. The others compare prices and send people on.
  const sites = [{ id: 'google', name: pick(lang, '구글 항공권', 'Google Flights'), url: `https://www.google.com/travel/flights/search?tfs=${tfs(legs, n, { round: 1, oneway: 2, multi: 3 }[kind])}&hl=${pick(lang, 'ko', 'en')}` }];
  if (ko) {
    const path = kind === 'multi' ? `d/${legs.map(l => `${l.a}/${l.date}/${l.b}`).join('/')}` : `flights/${x.a}/${x.b}/${day(x.date)}/${y ? day(y.date) + '/' : ''}`;
    sites.push({ id: 'skyscanner', name: '스카이스캐너', url: `https://www.skyscanner.co.kr/transport/${path.toLowerCase()}?adultsv2=${n}` });
  }
  // Naver was seen to work for a return trip between two airports, one of them abroad. Its other forms were never tried.
  if (ko && round && ![x.a, x.b].some(c => WHOLE.has(c)) && !(KOREA.has(x.a) && KOREA.has(x.b)) && dates.every(d => daysBetween(today, d) <= LIMIT.expedia)) {
    sites.push({ id: 'naver', name: '네이버 항공권', url: `https://flight.naver.com/flights/international/${legs.map(l => `${l.a}-${l.b}-${l.date.replace(/-/g, '')}`).join('/')}?adult=${n}&fareType=Y` });
  }
  sites.push({ id: 'kayak', name: pick(lang, '카약', 'Kayak'), url: `https://www.kayak.${ko ? 'co.kr' : 'com'}/flights/${kind === 'multi' ? legs.map(l => `${l.a}-${l.b}/${l.date}`).join('/') : `${x.a}-${x.b}/${dates.join('/')}`}/${n}adults` });
  if (ko) {
    const code = c => `${WHOLE.has(c) ? 'C' : 'A'}.${c}`;
    sites.push({ id: 'myrealtrip', book: true, name: '마이리얼트립', url: `https://air-web.myrealtrip.com/results?${q({ trip: legs.map(l => `${code(l.a)}.${code(l.b)}.${l.date}`).join('/'), adult: n, cabins: 'ECONOMY', tripType: { round: 'ROUND_TRIP', oneway: 'ONE_WAY', multi: 'MULTI_CITY' }[kind] })}` });
  }
  // Trip.com and Yeogi turn a trip over several cities into another one without saying so.
  if (kind !== 'multi') sites.push({ id: 'trip', book: true, name: pick(lang, '트립닷컴', 'Trip.com'), url: `https://${at}.trip.com/flights/showfarefirst?${q({ dcity: x.a.toLowerCase(), acity: x.b.toLowerCase(), ddate: x.date, ...(round ? { rdate: y.date } : {}), triptype: round ? 'rt' : 'ow', class: 'y', quantity: n, ...(ko ? { locale: 'ko-KR', curr: 'KRW' } : {}) })}` });
  // Expedia moves a return more than about eleven months away to another day.
  if (dates.every(d => daysBetween(today, d) <= LIMIT.expedia)) {
    const when = d => { const [yy, m, dd] = d.split('-').map(Number); return ko ? `${yy}/${m}/${dd}` : `${m}/${dd}/${yy}`; };
    sites.push({ id: 'expedia', book: true, name: pick(lang, '익스피디아', 'Expedia'), url: `https://www.expedia.${ko ? 'co.kr' : 'com'}/Flights-Search?mode=search&trip=${{ round: 'roundtrip', oneway: 'oneway', multi: 'multi' }[kind]}&${legs.map((l, i) => `leg${i + 1}=from:${l.a},to:${l.b},departure:${when(l.date)}TANYT`).join('&')}&passengers=adults:${n},children:0,infantinlap:N&options=cabinclass:economy` });
  }
  if (ko && kind !== 'multi' && !(KOREA.has(x.a) && KOREA.has(x.b))) {
    const compact = d => d.replace(/-/g, '');
    sites.push({ id: 'yeogi', book: true, name: '여기어때', url: `https://www.yeogi.com/flight/international/srp?${q({ tripType: round ? 'RT' : 'OW', seatGrade: 'Y', adtCount: n, chdCount: 0, infCount: 0, sCity1: x.a, eCity1: x.b, date1: compact(x.date), ...(round ? { sCity2: y.a, eCity2: y.b, date2: compact(y.date) } : {}) })}` });
  }
  return { kind, legs, people: n, exact: true, sites: seenFirst(sites, open.flatMap(l => l.parts).find(f => f.cost)?.cost) };
}

// ---- places to stay ----
const nightsOf = (trip, s) => (trip.days || []).filter(d => s.checkin <= d.date && d.date < s.checkout);
/** The city of most nights; the later one on a tie, since the first day often starts somewhere else. */
export function cityOf(trip, s) {
  const count = new Map();
  for (const d of nightsOf(trip, s)) if (d.city) count.set(d.city, (count.get(d.city) || 0) + 1);
  return [...count].reduce((a, b) => (b[1] >= a[1] ? b : a), ['', 0])[0];
}
/** Where to look: the stay's own point, or the middle of what is planned in that city. */
function spot(trip, s) {
  if (s.place?.lat != null && s.place.lon != null) return s.place;
  const city = cityOf(trip, s), p = nightsOf(trip, s).filter(d => d.city === city).flatMap(d => d.items || []).filter(i => i.type !== 'move' && i.place?.lat != null && i.place.lon != null).map(i => i.place);
  const mid = k => p.map(x => x[k]).sort((a, b) => a - b)[p.length >> 1];
  return p.length ? { lat: mid('lat'), lon: mid('lon') } : null;
}
/** The same for one stay. Names are not enough for the sites ("Ribeira, 포르투" opened a town in Italy), so a point on the map is needed. */
export function findStay(trip, s, { people = 1, today, lang = 'en' }) {
  if (stateOf(trip, s) === 'booked' || !isDate(s.checkin) || !isDate(s.checkout) || s.checkin < today) return null;
  const nights = daysBetween(s.checkin, s.checkout), city = cityOf(trip, s) || s.place?.name || trip.destination?.name || '', at = spot(trip, s);
  const why = daysBetween(today, s.checkout) > LIMIT.ahead ? 'early' : nights > LIMIT.nights ? 'long' : people > LIMIT.beds ? 'many' : !at ? 'place' : null;
  if (why) return { city, people, exact: false, why, sites: [{ name: 'Google', url: web([city, pick(lang, '숙소', 'places to stay'), s.checkin, s.checkout]) }] };
  const r = v => +v.toFixed(3), lat = r(at.lat), lon = r(at.lon), high = 0.03, wide = high / Math.max(0.2, Math.cos(lat * Math.PI / 180));
  const sites = [{ id: 'booking', near: true, name: pick(lang, '부킹닷컴', 'Booking.com'), url: `https://www.booking.com/searchresults${pick(lang, '.ko', '')}.html?${q({ ss: city, latitude: lat, longitude: lon, dest_type: 'latlong', checkin: s.checkin, checkout: s.checkout, group_adults: people, no_rooms: 1, group_children: 0 })}` }];
  if (people <= LIMIT.guests && Math.abs(lat) < 80 && Math.abs(lon) < 179) {
    sites.push({ id: 'airbnb', near: true, name: pick(lang, '에어비앤비', 'Airbnb'), url: `https://www.airbnb.${pick(lang, 'co.kr', 'com')}/s/${encodeURIComponent(city.replace(/[/?#]/g, ' ').trim() || 'map')}/homes?${q({ checkin: s.checkin, checkout: s.checkout, adults: people, ne_lat: r(lat + high), ne_lng: r(lon + wide), sw_lat: r(lat - high), sw_lng: r(lon - wide), search_by_map: true, zoom: 13 })}` });
  }
  // These open a whole city, by their own number for it.
  const c = nearCity(at), ko = lang === 'ko', dates = { checkIn: s.checkin, checkOut: s.checkout };
  if (c && nights <= LIMIT.city.nights && people <= LIMIT.city.guests) {
    sites.push({ id: 'agoda', name: pick(lang, '아고다', 'Agoda'), url: `https://www.agoda.com/${ko ? 'ko-kr/' : ''}search?${q({ city: c.agoda, checkIn: s.checkin, los: nights, adults: people, rooms: 1, children: 0 })}` });
    if (c.trip) sites.push({ id: 'trip', name: pick(lang, '트립닷컴', 'Trip.com'), url: `https://${ko ? 'kr' : 'www'}.trip.com/hotels/list?${q({ city: c.trip, checkin: s.checkin, checkout: s.checkout, adult: people, crn: 1, children: 0, ...(ko ? { locale: 'ko-KR', curr: 'KRW' } : {}) })}` });
    if (ko) sites.push({ id: 'myrealtrip', name: '마이리얼트립', url: `https://accommodation.myrealtrip.com/union/products?${q({ keyword: c.name, ...dates, adultCount: people, childCount: 0, isDomestic: c.korea, roomCount: 1 })}` },
      { id: 'yeogi', name: '여기어때', url: `https://www.yeogi.com/${c.korea ? `domestic-accommodations?${q({ keyword: c.name, ...dates, personal: people })}` : `overseas-accommodations?${q({ searchType: 'CITY', cityId: c.yeogi, ...dates, personal: people, adults: people, rooms: 1 })}`}` });
  }
  return { city, area: (ko && c?.name) || city, people, exact: true, sites: seenFirst(sites, s.cost) };
}

// ---- the to-do list: a booking is only a title, so what it stands for is read from its words ----
const FLY = /항공권|항공편|비행기|\bflights?\b|\bair ?fares?\b|\bplane tickets?\b/i;
const SLEEP = /숙소|숙박|호텔|료칸|호스텔|게스트하우스|에어비앤비|\b(hotels?|hostels?|ryokans?|guest ?houses?|airbnb|accommodations?|lodging|stays?|places? to stay)\b/i;
const NOT = /식당|레스토랑|조식|석식|셔틀|픽업|주차|근처|박물관|버스|\b(restaurant|breakfast|dinner|shuttle|pick-?up|parking|transfer|museum|near|bus)\b/i;
/** { tickets, stays, sure }: what a booking covers. `sure` is false when it could be any one of several. */
export function coveredBy(trip, b) {
  const title = String(b.title || ''), none = { tickets: [], stays: [], sure: false, other: true };
  if (NOT.test(title)) return none;
  const fly = FLY.test(title), sleep = SLEEP.test(title);
  if (!fly && !sleep) return none;
  const all = fly ? tickets(trip) : [], low = title.toLowerCase(), has = w => { const x = String(w || '').trim().toLowerCase(); return x.length > 1 && low.includes(x); };
  const named = sleep ? (trip.stays || []).filter(s => has(cityOf(trip, s)) || has(s.name) || has(s.place?.name) || s.options?.some(o => has(o.name))) : [];
  const plural = /[,&+]|모두|전부|\ball\b|\band\b|stays\b|hotels\b/i.test(title);
  const stays = named.length ? named : sleep ? trip.stays || [] : [];
  return { tickets: all, stays, sure: (all.length < 2 || !sleep) && (named.length > 0 || stays.length < 2 || plural), other: false };
}
/** Search for a booking that is neither a flight nor a bed: a train, a ticket, a table. */
export const findOther = (trip, b, lang = 'en') => web([b.title, trip.destination?.name, pick(lang, '공식 예약', 'official booking')]);
/** Bookings that are finished once everything they stand for is booked. */
export function finished(trip) {
  return (trip.bookings || []).filter(b => {
    if (b.done) return false;
    const parts = partsOf(coveredBy(trip, b));
    return parts.length > 0 && parts.every(p => stateOf(trip, p) === 'booked');
  });
}
