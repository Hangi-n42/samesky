import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { check, extractTrip, normalize, estimate, addDays } from '../core/format.js';
import { windows, rank } from '../core/rank.js';
import { merge, diffTrip, toTrip, toFile, settle, fitTo, snapshot, restoreRecords, ownDocs } from '../core/records.js';
import { keysFromSecret, keysFromHash, linkHash, newSecret, packLink, unpackLink, unpackJson } from '../core/crypto.js';
import { PAGE, tripPage } from '../core/page.js';
import { Sync } from '../core/sync.js';
import { startRelay } from './relay.mjs';

const tiny = () => ({
  format: 'samesky/1', title: 'Test', currency: 'KRW', rates: { EUR: 1700 }, destination: { name: 'Lisbon' },
  dates: { start: '2027-05-10', end: '2027-05-11' }, sources: [{ url: 'https://example.com' }], request: { people: 2 },
  days: [
    { date: '2027-05-10', title: 'One', items: [
      { type: 'sight', title: 'A', time: '09:00', end: '10:00', place: { name: 'A', lat: 38.7, lon: -9.1 }, cost: { amount: 10, currency: 'EUR', basis: 'estimate' } },
      { type: 'food', title: 'B', time: '12:00', cost: { amount: 40, currency: 'EUR', basis: 'estimate', for: 'group' } }] },
    { date: '2027-05-11', title: 'Two', items: [] }],
  stays: [{ name: 'Inn', checkin: '2027-05-10', checkout: '2027-05-11' }],
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(f, ms = 5000) { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return; await sleep(30); } assert.fail('timed out: ' + f); }

test('a good file passes; bad ones say where', () => {
  assert.deepEqual(check(tiny()), { errors: [], warnings: [] });
  const t = tiny();
  t.days[0].items[0].closed = [1]; // 2027-05-10 is a Monday
  t.days[0].items[1].time = '8:7';
  t.days[1].date = '2027-05-20';
  delete t.rates;
  const paths = check(t).errors.map(e => e.path);
  for (const p of ['days[0].items[0]', 'days[0].items[1].time', 'days[1].date', 'days[0].items[0].cost.currency']) assert.ok(paths.includes(p), p);
});
test('impossible moves and unsupported prices are warned about', () => {
  const t = tiny();
  Object.assign(t.days[0].items[1], { place: { name: 'Porto', lat: 41.15, lon: -8.61 }, move: { mode: 'walk', minutes: 20 }, cost: { amount: 5, currency: 'EUR', basis: 'seen' } });
  const w = check(t).warnings.map(x => x.message).join(' ');
  assert.match(w, /too fast/); assert.match(w, /needs the page/);
});
test('check never throws on junk', () => {
  for (const v of [null, 3, [], {}, { days: [null, 3, { items: [null] }] }, { format: 'samesky/1', days: 'x', stays: [null], members: [1], rates: 4 }]) assert.ok(check(v).errors.length);
});
test('finds the trip in a chat answer', () => {
  assert.equal(extractTrip('Here you go!\n```json\n{"title":"x",}\n```\nEnjoy').trip.title, 'x');
  assert.equal(extractTrip('{"title":"x","days":[{').error, 'cut-off');
  assert.equal(extractTrip('sorry').error, 'no-json');
});
test('the one-button page: same in the guide, and its link opens the same trip', async () => {
  const site = 'https://hangi-n42.github.io/samesky/', guide = await readFile(new URL('../llms.txt', import.meta.url), 'utf8');
  assert.ok(guide.includes(PAGE.replace('SITE', site).replace('BUTTON', 'Open the trip in Same Sky')));
  assert.match(tripPage({ lang: 'ko', title: 'x', prices: [] }, site), /새 가격 보기/);
  const trip = { ...tiny(), title: "A </script> & $' title" }, page = tripPage(trip, site);
  assert.deepEqual(extractTrip(page).trip, trip);
  const els = { trip: { textContent: page.match(/json">([\s\S]*?)<\/script>/)[1] }, name: {}, go: {} };
  new Function('document', page.match(/<script>([\s\S]*?)<\/script>/)[1])({ getElementById: id => els[id] });
  for (let i = 0; i < 50 && !els.go.href; i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(els.go.href.startsWith(site + '#i='));
  assert.deepEqual(JSON.parse(await unpackLink(els.go.href.slice(site.length))), trip);
});

test('costs are per person in the home currency', () => assert.equal(estimate(normalize(tiny())).total, 10 * 1700 + 20 * 1700));

test('dates: windows and ranking', () => {
  const w = windows({ from: '2027-04-01', to: '2027-04-10', nights: 7 });
  assert.equal(w.length, 3); assert.equal(w[0].end, addDays(w[0].start, 7));
  const good = { high: 23, low: 14, rain: 0.1 }, bad = { high: 36, low: 25, rain: 0.5 };
  const r = rank([{ ...w[0], price: 100, weather: bad }, { ...w[1], price: 103, weather: good }, { ...w[2], weather: good }]);
  assert.equal(r[0].start, w[1].start, 'a much better week beats a 3% saving');
  assert.deepEqual(r.at(-1).missing, ['price', 'crowd']);
});

test('re-planning keeps votes, journal, spending and what was booked', () => {
  const map = new Map(), t = tiny(); t.bookings = [{ title: 'Train' }];
  merge(map, diffTrip(map, t, 'dev1', 'm1'));
  merge(map, [{ k: 'booking:b1', v: { ...map.get('booking:b1').v, done: true }, t: Date.now() + 5, by: 'dev2' }, { k: 'journal:x', v: { text: 'hi', day: 'd1' }, t: 1, by: 'dev2' }, { k: 'member:z', v: { name: 'Z' }, t: 1, by: 'dev2' }, { k: 'vote:d1-1~z', v: { v: 1 }, t: 1, by: 'dev2' }]);
  assert.equal(diffTrip(map, toFile(toTrip(map)), 'dev1').length, 0, 'round trip changes nothing');
  const next = toFile(toTrip(map)); next.days[0].items.pop(); next.title = 'New'; next.bookings[0].done = false;
  merge(map, diffTrip(map, next, 'dev1', 'm1'));
  const out = toTrip(map);
  assert.equal(out.title, 'New'); assert.equal(out.days[0].items.length, 1); assert.equal(out.bookings[0].done, true); assert.equal(out.journal.length, 1); assert.deepEqual(JSON.parse(JSON.stringify(out.votes)), { 'd1-1': { z: 1 } });
});
test('settling up balances', () => {
  const s = settle({ currency: 'KRW', rates: { EUR: 1000 }, members: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], expenses: [{ amount: 90, currency: 'EUR', paidBy: 'a' }, { amount: 30000, currency: 'KRW', paidBy: 'b', split: ['b', 'c'] }] });
  assert.equal(s.total, 120000);
  assert.deepEqual(s.transfers, [{ from: 'c', to: 'a', amount: 45000 }, { from: 'b', to: 'a', amount: 15000 }]);
});

test('links: edit derives view, view cannot sign, import link round-trips', async () => {
  const k = await keysFromSecret(newSecret());
  const e = await keysFromHash(linkHash(k)), v = await keysFromHash(linkHash(k, { view: true }));
  assert.equal(e.pub, k.pub); assert.equal(v.pub, k.pub); assert.equal(v.canEdit, false); assert.equal(v.priv, undefined); assert.equal(v.secret, undefined);
  assert.equal(await keysFromHash('#e=broken'), null);
  assert.equal(JSON.parse(await unpackLink(await packLink({ title: '여행' }))).title, '여행');
});

function device(keys, urls, name) {
  const trip = { keys, device: name, relays: urls, records: new Map(), events: {} };
  const sync = new Sync(trip, { records: l => merge(trip.records, l), status() {}, save() {} });
  const write = (k, v) => { merge(trip.records, [{ k, v, t: Date.now(), by: name }]); sync.changed(10); };
  return { trip, sync, write, get: k => trip.records.get(k)?.v };
}
test('sync: simultaneous edits both survive, viewers read but never see money', async () => {
  const r1 = await startRelay(), r2 = await startRelay(), urls = [r1.url, r2.url];
  const keys = await keysFromSecret(newSecret());
  const a = device(keys, urls, 'A'), b = device(keys, urls, 'B'), v = device(await keysFromHash(linkHash(keys, { view: true })), urls, 'V');
  const all = [a, b, v];
  try {
    all.forEach(x => x.sync.start());
    a.write('item:1', { title: 'from A' }); b.write('item:2', { title: 'from B' }); b.write('expense:1', { amount: 5 });
    await until(() => a.get('item:2') && b.get('item:1') && a.get('expense:1') && v.get('item:1') && v.get('item:2'));
    await sleep(200);
    assert.equal(v.get('expense:1'), undefined);
    a.write('journal:j', { text: 'open' }); await until(() => v.get('journal:j') && b.get('journal:j'));
    b.write('journal:j', { text: 'hidden', private: true });
    await until(() => v.trip.records.get('journal:j')?.v === null && a.get('journal:j')?.private);
    // A relay loses everything; the next device to connect puts it back.
    r1.events.clear(); r1.drop();
    await until(() => r1.events.size >= 3, 9000);
    await until(() => a.sync.saved && b.sync.saved);
    const text = JSON.stringify([...r1.events.values()]);
    assert.ok(!text.includes('from A') && !text.includes('item'), 'relays only hold ciphertext');
    // Photos survive the trip through a relay.
    const bytes = crypto.getRandomValues(new Uint8Array(65000)), key = crypto.getRandomValues(new Uint8Array(32));
    await until(() => a.sync.online === 2 && v.sync.online === 2);
    const p = await a.sync.putPhoto('p1', key, bytes);
    assert.equal(p.kept, 2);
    assert.deepEqual(await v.sync.getPhoto({ id: 'p1', key, parts: p.parts }), bytes);
  } finally { all.forEach(x => x.sync.stop()); r1.close(); r2.close(); }
});
test('sync: offline edits go up later, forged events are ignored', async () => {
  const r = await startRelay(), keys = await keysFromSecret(newSecret());
  const a = device(keys, [r.url], 'A');
  a.write('item:1', { title: 'offline' });
  await sleep(300); assert.equal(a.sync.saved, false);
  a.sync.start();
  try {
    await until(() => a.sync.saved && r.events.size === 1);
    const [key, e] = [...r.events][0];
    r.events.set(key, { ...e, created_at: e.created_at + 99 });
    const b = device(keys, [r.url], 'B'); b.sync.start();
    await until(() => b.sync.heard); await sleep(100); b.sync.stop();
    assert.equal(b.get('item:1'), undefined);
  } finally { a.sync.stop(); r.close(); }
});

test('chat answers are read through the usual slips', () => {
  const J = JSON.stringify({ ...tiny(), title: 'He said “hi”' }, null, 2), title = 'He said “hi”';
  for (const [name, text] of Object.entries({
    prose: `Use {this}:\n${J}\nEnjoy :}`, comments: J.replace('"title"', '// the title\n"title"'), commas: J.replace(/"\n(\s*)}/g, '",\n$1}'),
    nbsp: J.replace(/ {2}/g, '\u00a0 '), wrapped: JSON.stringify({ trip: JSON.parse(J) }), second: '```json\n{"total": 3}\n```\n```json\n' + J + '\n```',
  })) assert.equal(extractTrip(text).trip?.title, title, name);
  assert.equal(extractTrip('{"title": "The "big" one", "days": []}').trip.title, 'The "big" one');
});
test('small slips are fixed or left out, and only then reported', () => {
  const t = tiny(), it = t.days[0].items;
  delete t.format; it[0].time = '9:05 AM'; it[0].link = 'www.example.com/a'; it[1].type = 'restaurant'; it[1].cost = { amount: '약 12,000원', currency: 'krw' };
  t.request = { from: '2027-05', people: '3명', budget: '200만원' }; t.dates.start = '2027.5.10';
  const { errors } = check(t), n = normalize(t);
  assert.deepEqual(errors.map(e => [e.path, e.soft]), [['format', true]]);
  assert.equal(n.days[0].items[0].time, '09:05'); assert.equal(n.days[0].items[0].link, 'https://www.example.com/a'); assert.equal(n.days[0].items[1].type, 'food');
  assert.equal(n.days[0].items[1].cost.amount, 12000); assert.deepEqual(n.request, { people: 3 }); assert.equal(n.budget.amount, 2000000);
  t.days[0].items[0].link = 'javascript:alert(1)';
  assert.equal(normalize(t).days[0].items[0].link, undefined);
  assert.deepEqual(normalize(n), n);
});
test('an AI’s answer keeps what friends changed while it was thinking', () => {
  const map = new Map(); merge(map, diffTrip(map, tiny(), 'a'));
  const given = toFile(toTrip(map)), base = snapshot(map, given), later = Date.now() + 1000;
  merge(map, [{ k: 'item:x', v: { type: 'food', title: 'Friend', day: 'd2' }, t: later, by: 'b' }, { k: 'item:d1-1', v: { ...map.get('item:d1-1').v, note: 'friend' }, t: later, by: 'b' }]);
  const answer = structuredClone(given); answer.days[0].items[0].time = '08:00'; answer.days[0].items.pop(); answer.days.pop();
  answer.days[0].items.unshift({ type: 'rest', title: 'New' }); delete answer.days[0].items[1].id; // no ids: matched by title
  merge(map, diffTrip(map, fitTo(map, answer), 'a', 'm1', { base }));
  const d = toTrip(map).days;
  assert.equal(d.length, 2, 'a day holding a friend’s stop stays'); assert.equal(d[1].items[0].title, 'Friend');
  const a = d[0].items.find(i => i.id === 'd1-1');
  assert.equal(a.time, '08:00'); assert.equal(a.note, 'friend'); assert.equal(a.title, 'A'); assert.ok(!d[0].items.some(i => i.title === 'B'));
  // The command line has no snapshot, only the moment the file was taken.
  const asOf = Date.now() - 1; assert.ok(!diffTrip(map, { ...given, asOf }, 'c').some(r => r.k === 'item:x' || r.k === 'item:d1-1'));
});
test('a backup comes back whole, and its private parts stay private', () => {
  const file = { ...tiny(), members: [{ id: 'm1', name: 'Haru' }], photos: {}, journal: [{ id: 'j1', day: 'd1', text: 'hidden', private: true, by: 'm1' }], expenses: [{ id: 'e1', title: 'dinner', amount: 5, currency: 'EUR', paidBy: 'm1' }] };
  const map = new Map(); merge(map, diffTrip(map, file, 'a')); merge(map, restoreRecords(file, 'a'));
  const t = toTrip(map), open = JSON.stringify(ownDocs(map, 'a').open);
  assert.equal(t.journal[0].text, 'hidden'); assert.equal(t.expenses[0].amount, 5); assert.ok(!/hidden|dinner/.test(open));
});
test('sync: what is made private or deleted leaves the relays, whoever wrote it', async () => {
  const r = await startRelay(), keys = await keysFromSecret(newSecret()), a = device(keys, [r.url], 'A'), b = device(keys, [r.url], 'B');
  const open = async () => (await Promise.all([...r.events.values()].map(e => unpackJson(keys.open, e.content).then(JSON.stringify, () => '')))).join();
  try {
    a.write('journal:1', { text: 'first' }); a.write('journal:2', { text: 'second' }); a.write('item:1', { title: 'stays' });
    a.sync.start(); b.sync.start();
    await until(() => b.get('journal:1') && b.get('journal:2'));
    a.sync.stop(); // the author is away
    b.write('journal:1', { text: 'first', private: true }); b.write('journal:2', null);
    await until(async () => { const s = await open(); return !s.includes('first') && !s.includes('second') && s.includes('stays'); });
  } finally { a.sync.stop(); b.sync.stop(); r.close(); }
});

test('booking links carry the plan’s own dates, places and head count, or none at all', async () => {
  const { airport, tickets, findFlight, findStay, coveredBy, finished, stateOf, bookedKey } = await import('../core/booking.js');
  for (const [s, c] of [['ICN', 'ICN'], ['인천 (ICN)', 'ICN'], ['Seoul ICN', 'ICN'], ['인천공항', 'ICN'], ['도쿄 나리타', 'NRT'], ['Lisbon', 'LIS'], ['Paris, Texas', null], ['New York, USA', null], ['SAN JOSE', null], ['', null]]) assert.equal(airport(s), c, s);
  const o = { people: 3, today: '2026-12-25', lang: 'ko' }, f = (from, to, date, more) => ({ id: from + to, from, to, date, ...more }), way = t => tickets(t).map(k => k.map(l => `${l.from}-${l.to}`).join('+'));
  const url = (t, i = 0, x = o) => findFlight(t, tickets(t)[i], x);

  // The three packed values were opened on Google Flights and showed these cities, dates and passengers.
  const round = { flights: [f('ICN', 'LIS', '2027-06-04'), f('LIS', 'ICN', '2027-06-13')] };
  assert.match(url(round).sites[0].url, /tfs=GhoSCjIwMjctMDYtMDRqBRIDSUNOcgUSA0xJUxoaEgoyMDI3LTA2LTEzagUSA0xJU3IFEgNJQ05AAUABQAFIAZgBAQ&/);
  assert.equal(url(round).sites[1].url, 'https://www.skyscanner.co.kr/transport/flights/icn/lis/270604/270613/?adultsv2=3');
  assert.match(url({ flights: [f('ICN', 'LIS', '2027-06-04')] }).sites[0].url, /tfs=GhoSCjIwMjctMDYtMDRqBRIDSUNOcgUSA0xJU0ABQAFAAUgBmAEC&/);
  const jaw = { flights: [f('ICN', 'LIS', '2027-06-04'), f('OPO', 'ICN', '2027-06-13')] };
  assert.match(url(jaw).sites[0].url, /tfs=GhoSCjIwMjctMDYtMDRqBRIDSUNOcgUSA0xJUxoaEgoyMDI3LTA2LTEzagUSA09QT3IFEgNJQ05AAUABQAFIAZgBAw&/);
  assert.equal(url(jaw).sites[1].url, 'https://www.skyscanner.co.kr/transport/d/icn/2027-06-04/lis/opo/2027-06-13/icn?adultsv2=3');

  // The other sites, as they were opened by hand.
  const link = (found, id) => found.sites.find(x => x.id === id)?.url, one = { flights: [f('ICN', 'LIS', '2027-06-04')] };
  assert.equal(link(url(round), 'kayak'), 'https://www.kayak.co.kr/flights/ICN-LIS/2027-06-04/2027-06-13/3adults');
  assert.equal(link(url(jaw), 'kayak'), 'https://www.kayak.co.kr/flights/ICN-LIS/2027-06-04/OPO-ICN/2027-06-13/3adults');
  assert.equal(link(url(round), 'myrealtrip'), 'https://air-web.myrealtrip.com/results?trip=A.ICN.A.LIS.2027-06-04%2FA.LIS.A.ICN.2027-06-13&adult=3&cabins=ECONOMY&tripType=ROUND_TRIP');
  assert.equal(link(url(round), 'trip'), 'https://kr.trip.com/flights/showfarefirst?dcity=icn&acity=lis&ddate=2027-06-04&rdate=2027-06-13&triptype=rt&class=y&quantity=3&locale=ko-KR&curr=KRW');
  assert.match(link(url(round), 'expedia'), /trip=roundtrip&leg1=from:ICN,to:LIS,departure:2027\/6\/4TANYT&leg2=from:LIS,to:ICN,departure:2027\/6\/13TANYT&passengers=adults:3,/);
  assert.match(link(url(round, 0, { ...o, lang: 'en' }), 'expedia'), /expedia\.com.*departure:6\/4\/2027TANYT/);
  assert.match(link(url(round), 'yeogi'), /tripType=RT&.*adtCount=3&.*sCity1=ICN&eCity1=LIS&date1=20270604&sCity2=LIS&eCity2=ICN&date2=20270613$/);
  assert.equal(link(url(round), 'naver'), 'https://flight.naver.com/flights/international/ICN-LIS-20270604/LIS-ICN-20270613?adult=3&fareType=Y');
  for (const t of [one, jaw, { flights: [f('GMP', 'CJU', '2027-05-04'), f('CJU', 'GMP', '2027-05-07')] }, { flights: [f('SEL', 'TYO', '2027-05-04'), f('TYO', 'SEL', '2027-05-07')] }]) assert.equal(link(url(t), 'naver'), undefined, 'never tried');
  assert.match(link(url(one), 'yeogi'), /tripType=OW&.*date1=20270604$/);
  assert.deepEqual(['trip', 'yeogi'].map(id => link(url(jaw), id)), [undefined, undefined], 'they turn several cities into another trip');
  assert.equal(link(url({ flights: [f('ICN', 'LIS', '2027-11-10')] }), 'expedia'), undefined, 'it moves far dates');
  assert.equal(link(url({ flights: [f('GMP', 'CJU', '2027-05-04')] }), 'yeogi'), undefined, 'no flights inside Korea there');

  assert.deepEqual(way({ flights: [f('ICN', 'BKK', '2027-06-04'), f('BKK', 'HAN', '2027-06-10'), f('HAN', 'SGN', '2027-06-15'), f('SGN', 'ICN', '2027-06-20')] }), ['ICN-BKK+SGN-ICN', 'BKK-HAN', 'HAN-SGN']);
  assert.deepEqual(way({ flights: [f('ICN', 'DOH', '2027-06-04'), f('DOH', 'LIS', '2027-06-04'), f('LIS', 'ICN', '2027-06-13')] }), ['ICN-LIS+LIS-ICN'], 'a change of planes is one leg');
  assert.deepEqual(way({ flights: [f('ICN', 'NRT', '2027-06-04'), f('NRT', 'ICN', '2027-06-04')] }), ['ICN-NRT+NRT-ICN'], 'a day trip is not a change of planes');

  // Nothing is filled in when something is missing, too far off, or over.
  assert.equal(url({ flights: [f('ICN', 'LIS', '2027-06-04'), f('LIS', 'ICN')] }).why, 'date');
  assert.equal(url({ flights: [f('ICN', '어딘가', '2027-06-04')] }).why, 'place');
  assert.equal(url({ flights: [f('ICN', 'LIS', '2028-06-04')] }).why, 'early');
  assert.equal(url({ flights: [f('ICN', 'LIS', '2026-12-01')] }), null);
  assert.equal(url(round, 0, { ...o, today: '2027-06-08' }).kind, 'oneway', 'during the trip only the way back is left');
  assert.equal(url(round, 0, { ...o, people: 12 }).people, 1);

  const day = (date, city, lat, lon) => ({ date, city, items: [{ type: 'sight', place: { lat, lon } }] });
  const stay = (id, checkin, checkout, place) => ({ id, name: '민트네 집', checkin, checkout, place });
  const trip = { days: [day('2027-06-09', '포르투', 41.1, -8.6), day('2027-06-10', '포르투', 41.2, -8.7), day('2027-06-12', '리스본', 38.7, -9.1)], stays: [stay('s1', '2027-06-09', '2027-06-12', { name: 'Ribeira', lat: 41.14123, lon: -8.6128 }), stay('s2', '2027-06-12', '2027-06-13')],
    bookings: [{ id: 'b1', title: '포르투 숙소' }, { id: 'b2', title: '축제날 숙소' }, { id: 'b3', title: '호텔 근처 식당' }], flights: [] };
  const got = findStay(trip, trip.stays[0], o), q = new URL(got.sites[0].url).searchParams;
  assert.deepEqual(['ss', 'latitude', 'longitude', 'checkin', 'checkout', 'group_adults'].map(k => q.get(k)), ['포르투', '41.141', '-8.613', '2027-06-09', '2027-06-12', '3']);
  assert.equal(link(got, 'agoda'), 'https://www.agoda.com/ko-kr/search?city=8738&checkIn=2027-06-09&los=3&adults=3&rooms=1&children=0');
  assert.equal(link(got, 'trip'), 'https://kr.trip.com/hotels/list?city=826&checkin=2027-06-09&checkout=2027-06-12&adult=3&crn=1&children=0&locale=ko-KR&curr=KRW');
  assert.match(link(got, 'yeogi'), /overseas-accommodations\?searchType=CITY&cityId=2686&checkIn=2027-06-09&checkOut=2027-06-12&personal=3&adults=3&rooms=1$/);
  assert.match(decodeURIComponent(link(got, 'myrealtrip')), /keyword=포르투&checkIn=2027-06-09&checkOut=2027-06-12&adultCount=3&childCount=0&isDomestic=false/);
  const other = (lat, lon, x = o) => findStay(trip, stay('x', '2027-06-09', '2027-06-12', { name: 'x', lat, lon }), x).sites.map(s => s.id);
  assert.deepEqual(other(41.5, -7.5), ['booking', 'airbnb'], 'no listed city near');
  assert.deepEqual(other(41.14, -8.61, { ...o, people: 9 }), ['booking', 'airbnb']);
  assert.deepEqual(other(41.14, -8.61, { ...o, lang: 'en' }), ['booking', 'airbnb', 'agoda', 'trip']);
  const { CITIES, nearCity } = await import('../core/cities.js');
  for (const c of CITIES) { assert.ok(/^\d+$/.test(c.agoda) && /^\d*$/.test(c.trip) && (c.korea || /^\d+$/.test(c.yeogi)) && Math.abs(c.lat) < 70 && Math.abs(c.lon) < 180, c.name); assert.equal(nearCity(c).name, c.name); }
  assert.ok(got.sites.every(s => !decodeURIComponent(s.url).includes('민트')), 'the name of a stay is not sent');
  assert.equal(new URL(findStay(trip, trip.stays[1], o).sites[0].url).searchParams.get('latitude'), '38.7', 'falls back to what is planned nearby');
  assert.equal(findStay({ ...trip, days: [] }, trip.stays[1], o).why, 'place');
  assert.equal(findStay(trip, stay('x', '2027-06-09', '2027-10-20', trip.stays[0].place), o).why, 'long');
  assert.equal(findStay(trip, trip.stays[0], { ...o, today: '2027-06-10' }), null);

  assert.deepEqual(coveredBy(trip, trip.bookings[0]).stays.map(s => s.id), ['s1']);
  assert.equal(coveredBy(trip, trip.bookings[1]).sure, false); assert.ok(coveredBy(trip, trip.bookings[2]).other);
  trip.stays[0].booked = bookedKey(trip.stays[0]);
  assert.deepEqual(finished(trip).map(b => b.id), ['b1']);
  trip.stays[0].checkin = '2027-06-10'; assert.equal(stateOf(trip, trip.stays[0]), 'moved');
});

test('a re-plan does not touch what people marked as booked', () => {
  const file = { ...tiny(), stays: [{ id: 's1', name: 'Inn', checkin: '2027-06-01', checkout: '2027-06-02' }] }, map = new Map();
  merge(map, diffTrip(map, file, 'a'));
  merge(map, [{ k: 'stay:s1', v: { ...map.get('stay:s1').v, booked: 'x' }, t: Date.now() + 5, by: 'b' }]);
  merge(map, diffTrip(map, { ...file, stays: [{ ...file.stays[0], note: 'new' }] }, 'a'));
  assert.equal(toTrip(map).stays[0].booked, 'x'); assert.equal(toTrip(map).stays[0].note, 'new');
});

test('booking details: one record per booking, found from the plan, never in the open', async () => {
  const { receiptId, receiptOf, targetsOf, stopOf, bookedStops, neededOn, paidFor } = await import('../core/receipts.js');
  const file = { ...tiny(), members: [{ id: 'm1', name: 'Haru' }, { id: 'm2', name: 'Mint' }], stays: [{ id: 's1', name: 'Inn', checkin: '2027-05-10', checkout: '2027-05-11' }],
    flights: [{ id: 'f1', from: 'ICN', to: 'LIS', date: '2027-05-10', time: '11:30' }, { id: 'f2', from: 'LIS', to: 'ICN', date: '2027-05-11' }],
    bookings: [{ id: 'b1', title: 'Flights' }, { id: 'b2', title: 'Old Tower tickets' }, { id: 'b3', title: 'Dinner cruise' }] };
  file.days[1].items = [{ id: 'x', type: 'sight', title: 'Old Tower', time: '15:00' }];
  const map = new Map(); merge(map, diffTrip(map, file, 'a'));
  const put = (k, v, by = 'a', t = Date.now() + 5) => merge(map, [{ k, v, t, by, who: 'm1' }]);
  let t = toTrip(map);
  assert.deepEqual(targetsOf(t, t.bookings[0]), [['flight:f1', 'flight:f2']], 'there and back is one booking');
  assert.equal(stopOf(t, t.bookings[1]).it.id, 'x'); assert.equal(stopOf(t, t.bookings[2]), null);
  const fly = receiptId(['flight:f1', 'flight:f2']);
  // Two people fill in the same booking at once: one record, one payment.
  for (const by of ['a', 'b']) { put('receipt:' + fly, { for: ['flight:f1', 'flight:f2'], code: 'SECRET1', name: 'ICN', private: true }, by, 9e12); put('expense:' + fly, { title: 'fares', amount: 900, currency: 'KRW', paidBy: 'm1' }, by, 9e12); }
  put('receipt:booking_b2', { for: ['booking:b2'], code: 'SECRET2', private: true }); put('receipt:stay_s1', { for: ['stay:s1'], code: 'SECRET3', private: true });
  t = toTrip(map);
  assert.equal(settle(t).total, 900); assert.equal(paidFor(t, receiptOf(t, ['flight:f2'])).amount, 900);
  assert.deepEqual(neededOn(t, '2027-05-10').map(x => x.r.code), ['SECRET1', 'SECRET3']);
  assert.deepEqual(neededOn(t, '2027-05-11').map(x => [x.r.code, x.time]), [['SECRET2', '15:00'], ['SECRET1', '']]);
  assert.equal(bookedStops(t).get('x').booked, false); put('booking:b2', { ...map.get('booking:b2').v, done: true }); assert.equal(bookedStops(toTrip(map)).get('x').booked, true);
  // Not in what a view link reads, not in what an AI gets, and still private after a backup comes back.
  const all = by => JSON.stringify(ownDocs(map, by).open);
  assert.ok(!/SECRET|receipt|fares/.test(all('a') + all('b')));
  assert.ok(!/SECRET|receipt|fares/.test(JSON.stringify([toFile(t), toFile(t, { withPrivate: true })])));
  const back = new Map(), saved = { ...toFile(t), receipts: t.receipts, expenses: t.expenses, photos: {} };
  merge(back, diffTrip(back, saved, 'c')); merge(back, restoreRecords(saved, 'c'));
  assert.equal(receiptOf(toTrip(back), ['stay:s1']).code, 'SECRET3'); assert.equal(settle(toTrip(back)).total, 900);
  assert.ok(!/SECRET|receipt|fares/.test(JSON.stringify(ownDocs(back, 'c').open)));
  // An older copy of the site knows only the `private` mark; every receipt must carry it.
  assert.ok(toTrip(back).receipts.every(r => r.private));
  // The plan loses the stay: what was written down stays.
  const less = toFile(t); delete less.stays; merge(map, diffTrip(map, less, 'a'));
  assert.equal(toTrip(map).stays.length, 0); assert.equal(toTrip(map).receipts.length, 3);
});

test('running late: what is fixed stays, trouble is named, midnight goes to the next day', async () => {
  const { shiftDay, changesOf } = await import('../core/shift.js');
  const it = (id, time, end, more) => ({ id, type: 'sight', title: id, time, end, day: 'd1', ...more });
  const day = (...items) => ({ id: 'd1', date: '2027-05-10', items }), next = { id: 'd2', date: '2027-05-11', items: [] };
  const see = rows => rows.map(r => `${r.it.id} ${r.time}${r.end ? '-' + r.end : ''}${r.held ? ' ' + r.why : ''}`);
  const d = day(it('a', '09:00', '10:00'), it('b', '10:30', '11:30'), { id: 'note', type: 'rest', title: 'any time' }, it('c', '12:00'), it('train', '13:00', '15:00', { type: 'move', move: { mode: 'train', minutes: 120 } }), it('e', '16:00', '17:00'));
  assert.deepEqual(see(shiftDay(d, { from: 'b', by: 30 })), ['b 11:00-12:00', 'c 12:30', 'train 13:00-15:00 timetable', 'e 16:00-17:00 after']);
  assert.equal(changesOf(shiftDay(d, { from: 'b', by: 30 })).length, 2);
  const far = shiftDay(d, { from: 'b', by: 90 });
  assert.deepEqual(far.find(r => r.it.id === 'train').late, { minutes: 30, after: 'c' });
  assert.deepEqual(see(shiftDay(d, { from: 'c', by: 30, booked: new Set(['c']), flip: new Set(['train']) })), ['c 12:00 booked', 'train 13:30-15:30', 'e 16:30-17:30'], 'a person can overrule');
  assert.deepEqual(see(shiftDay(d, { from: 'b', by: 30, going: true })), ['b 10:30-12:00', 'c 12:30', 'train 13:00-15:00 timetable', 'e 16:00-17:00 after'], 'what has begun only ends later');
  // A tight plan is not blamed on the delay, and travel counts.
  assert.equal(shiftDay(day(it('a', '09:00', '10:00'), it('b', '10:05', '11:00', { move: { mode: 'walk', minutes: 20 } })), { from: 'a', by: 30 })[1].late, undefined);
  const shuts = shiftDay(day(it('m', '15:00', '17:00', { closes: '18:00' }), it('n', '17:30', '18:30', { closes: '19:00' }), it('bar', '22:00', '23:30', { closes: '02:00' })), { from: 'm', by: 90 });
  assert.deepEqual(shuts.map(r => r.closes), ['early', 'shut', undefined]);
  const night = day(it('x', '22:30', '23:30'), it('y', '23:45', '00:30'));
  assert.deepEqual(shiftDay(night, { from: 'x', by: 45, next }).map(r => [r.time, r.end, r.day]), [['23:15', '00:15', undefined], ['00:30', '01:15', 'd2']]);
  assert.equal(shiftDay(night, { from: 'x', by: 45 })[1].blocked, true);
  assert.equal(shiftDay(night, { from: 'x', by: 45, next: { ...next, date: '2027-05-13' } })[1].blocked, true, 'the next entry is not the next day');
  const [c] = changesOf(shiftDay(night, { from: 'y', by: 30, next })); assert.deepEqual([c.part.day, c.was], ['d2', { time: '23:45', end: '00:30', day: 'd1', n: undefined }]);
});
test('closing times are checked, and a night out may end after midnight', () => {
  const t = tiny(), it = t.days[0].items;
  it[0].closes = '9:30'; assert.match(check(t).warnings.map(w => w.message).join(), /shuts at 09:30/);
  it[0].closes = '08:00'; assert.ok(check(t).errors.some(e => e.soft && /shuts at 08:00/.test(e.message)));
  delete it[0].closes; Object.assign(it[1], { time: '22:00', end: '01:00', closes: '02:00' }); assert.deepEqual(check(t).warnings, []);
});

test('weather: real forecasts only, rough places only, and plan B only when it is about rain', async () => {
  const W = await import('../core/weather.js');
  const it = (id, time, end, lat, lon, more) => ({ id, type: 'sight', title: id, time, end, place: { name: id, lat, lon }, ...more });
  const file = normalize({ ...tiny(), destination: { name: 'X', lat: 1, lon: 1 }, dates: { start: '2027-05-10', end: '2027-05-30' }, days: [
    { date: '2027-05-10', city: 'L', items: [it('a', '10:00', '12:00', 38.7123, -9.1391, { alt: { title: 'Museum', note: 'if it rains', place: { name: 'M', lat: '38.7', lon: -9.2 } } }), it('b', '15:00', '17:00', 38.72, -9.13)] },
    { date: '2027-05-11', city: 'P', items: [it('c', '15:00', '16:00', 41.14, -8.61)] }, { date: '2027-05-30', city: 'Q', items: [it('far', '10:00', '11:00', 50, 5)] }] });
  assert.deepEqual(W.spotsOf(file, '2027-05-10'), [{ lat: 38.7, lon: -9.1 }, { lat: 41.1, lon: -8.6 }]);
  assert.deepEqual(W.spotsOf(file, '2027-04-01'), [], 'too early: nothing is asked'); assert.deepEqual(W.spotsOf(file, '2027-06-01'), []);
  const spots = W.spotsOf(file, '2027-05-10'), url = W.forecastUrl(spots);
  assert.ok(!/2027|38\.71|start|end_/.test(url)); assert.equal(url, W.forecastUrl(W.spotsOf(file, '2027-05-09')), 'the request does not depend on the day');
  const one = rainy => ({ daily: { time: ['2027-05-10', '2027-05-11'], weather_code: [61, 1], temperature_2m_max: [20.4, 22], temperature_2m_min: [12, null] }, hourly: { precipitation_probability: Array.from({ length: 48 }, (_, h) => (rainy.includes(h) ? 80 : 5)), weather_code: Array(48).fill(61) } });
  const w = W.readForecast([one([11, 12, 18, 30]), one([])], spots, 1000);
  const d = file.days[0];
  assert.deepEqual(W.dayWeather(w, file, d), { high: 20, low: 12, kind: 'rain', rain: 80, hours: [10, 12] });
  assert.deepEqual(W.dayWeather(w, file, d, 13).hours, [17, 18]); assert.equal(W.dayWeather(w, file, d, 19).rain, 5, 'rain that is over is not announced');
  assert.equal(W.dayWeather(w, file, file.days[1]), null, 'half an answer is no forecast'); assert.equal(W.dayWeather(w, file, file.days[2]), null);
  assert.deepEqual(W.wetAt(w, d.items[0], d), { rain: 80, kind: 'rain' }); assert.equal(W.wetAt(w, d.items[1], d), null, '17:00 to 18:00 is after it ends');
  assert.throws(() => W.readForecast([one([])], spots));
  assert.ok(W.usable(w, 1000 + 23 * 36e5)); assert.ok(!W.usable(w, 1000 + 25 * 36e5)); assert.ok(!W.stale(w, spots, 2000)); assert.ok(W.stale(w, [{ lat: 50, lon: 5 }], 2000));
  const helps = (type, title, note) => W.helpsInRain({ type, alt: { title, note } });
  assert.deepEqual([helps('sight', '별장', '안개가 짙으면'), helps('activity', '걷기', '줄이 길면 20분'), helps('food', '강가 식당', '공휴일에 시장이 쉬면'), helps('shop', '박물관', '비가 오면 실내로'), helps('sight', 'Museum'), helps('food', 'Other'), helps('sight', 'Walk', 'if the queue is long')], [true, false, false, true, true, false, false]);
  const b = { ...d.items[0], ...W.swapped(d.items[0]) };
  assert.equal(b.title, 'Museum'); assert.equal(b.place.lat, 38.7); assert.equal(b.alt.title, 'a'); assert.ok(!W.helpsInRain(b), 'never talks people back into the rain');
  const again = JSON.parse(JSON.stringify({ ...b, ...W.swapped(b) })); assert.deepEqual(again, JSON.parse(JSON.stringify({ ...d.items[0], alt: { ...d.items[0].alt, type: 'sight' } })), 'and back again, whole');
});

test('places to choose from: one is chosen, prices never mix, friends’ edits survive', async () => {
  const { bookedKey, stateOf, findStay, coveredBy } = await import('../core/booking.js'), { bedOf, receiptName, neededOn } = await import('../core/receipts.js'), R = await import('../core/stays.js');
  const eur = (amount, more) => ({ amount, currency: 'EUR', basis: 'estimate', ...more });
  const file = () => ({ ...tiny(), members: [{ name: 'Ana' }, { name: 'Bo' }], bookings: [{ title: 'Hotel in Lisbon' }], stays: [{ checkin: '2027-05-10', checkout: '2027-05-11', options: [
    { name: 'Cheap Inn', style: 'value', place: { name: 'North', lat: 38.75, lon: -9.1 }, cost: eur(20) },
    { name: 'Center House', style: 'location', chosen: true, place: { name: 'Centre', lat: 38.7, lon: -9.101 }, cost: eur(100, { for: 'group' }) },
    { name: 'Bath Ryokan', style: 'odd', note: 'Price not checked: page did not open' }] }] });
  assert.deepEqual(check(file()).errors, []);
  const t0 = normalize(file()), s0 = t0.stays[0];
  assert.deepEqual([s0.name, s0.cost.amount, s0.pick, s0.options[2].style, s0.options[2].cost], ['Center House', 100, 's1-2', undefined, undefined]);
  assert.deepEqual(normalize(t0), t0, 'reading it twice changes nothing');
  assert.equal(estimate(t0, 2).total, 30 * 1700 + 50 * 1700, 'only the chosen one is counted');
  // Other ways an LLM may write it.
  const loose = o => normalize({ ...tiny(), stays: [{ name: 'Main', checkin: '2027-05-10', checkout: '2027-05-11', cost: eur(5), ...o }] }).stays[0];
  assert.deepEqual(loose({ options: [{ name: 'Other' }] }).options.map(o => [o.name, o.chosen]), [['Main', true], ['Other', undefined]]);
  assert.equal(loose({ options: [{ name: 'Main' }, 'Other'] }).cost.amount, 5);
  assert.ok(!('options' in loose({ options: [] })) && !('pick' in loose({ options: 'x', pick: 'z' })));
  assert.ok(check({ ...file(), bookings: [{ title: 'Center House room' }] }).warnings.some(w => /may choose another/.test(w.message)));
  assert.ok(check({ ...file(), stays: [{ checkin: '2027-05-10', checkout: '2027-05-11', options: [{ why: 'x' }] }] }).errors.some(e => e.path === 'stays[0].options[0].name'));

  const map = new Map(); merge(map, diffTrip(map, file(), 'a', 'm1'));
  const put = (k, v, by = 'a') => merge(map, [{ k, v, t: Math.max(...[...map.values()].map(r => r.t)) + 1, by }]);
  const now = () => toTrip(map), stay = () => now().stays[0], raw = k => map.get(k).v;
  assert.equal(diffTrip(map, toFile(now()), 'a').length, 0, 'a round trip is no change');
  assert.ok(!('pick' in toFile(now()).stays[0]) && !('name' in toFile(now()).stays[0]));
  const base = snapshot(map, toFile(now())), answer = toFile(now());

  put('stay:s1', { ...raw('stay:s1'), pick: 's1-1', name: 'Cheap Inn', planned: 's1-2' });
  assert.deepEqual([stay().name, stay().cost.amount, stay().place.lat], ['Cheap Inn', 20, 38.75]);
  assert.equal(R.offPlan(stay()).from.name, 'Center House'); assert.ok(R.offPlan(stay()).km > 5);
  assert.equal(toFile(now()).stays[0].options[1].planned, true);
  put('bed:x9', { stay: 's1', name: 'Found by Bo', place: { name: 'Found by Bo' } }, 'b');
  // The AI answers from what it was given: the choice and the new place made meanwhile stay.
  answer.title = 'Renamed'; answer.stays[0].options[2].cost = eur(70);
  merge(map, diffTrip(map, fitTo(map, answer), 'a', 'm1', { base }));
  assert.deepEqual([now().title, stay().name, stay().options.length, stay().options.find(o => o.name === 'Bath Ryokan').cost.amount], ['Renamed', 'Cheap Inn', 4, 70]);
  // Without ids it is still the same stay with the same candidates.
  const bare = toFile(now()); delete bare.stays[0].id; bare.stays[0].options.forEach(o => delete o.id);
  assert.deepEqual(fitTo(map, bare).stays[0].options.map(o => o.id), stay().options.map(o => o.id));
  // The AI adjusted the days: the mark goes away.
  const done = toFile(now()); done.stays[0].options.forEach(o => delete o.planned);
  merge(map, diffTrip(map, done, 'a', 'm1', { base: snapshot(map, toFile(now())) })); assert.equal(R.offPlan(stay()), null);

  // Votes, a split and nearness.
  for (const [b, m] of [['s1-1', 'm1'], ['s1-2', 'm1'], ['s1-2', 'm2'], ['s1-1', 'm2'], ['s1-3', 'gone']]) put(`vote:${b}~${m}`, { v: 1 });
  const y = R.tally(now(), stay()); assert.deepEqual([y.voters, y.most, y.top.map(o => o.id)], [2, 2, ['s1-1', 's1-2']]);
  assert.equal(Math.round(R.extra(now(), stay(), stay().options[1], 2)), 30 * 1700); assert.equal(R.extra(now(), stay(), stay().options.find(o => o.id === 'x9'), 2), null);

  // The search follows the choice; a booking belongs to one place.
  assert.match(findStay(now(), stay(), { people: 2, today: '2027-01-01' }).sites[0].url, /latitude=38\.75&/);
  assert.ok(coveredBy(now(), { title: 'Bath Ryokan hotel' }).sure);
  put('stay:s1', { ...raw('stay:s1'), booked: bookedKey(stay()) }); put('receipt:stay_s1', { for: ['stay:s1'], name: 'Cheap Inn', code: 'C1', private: true });
  assert.equal(stateOf(now(), stay()), 'booked'); assert.ok(!R.undecided(now(), stay(), '2027-01-01'));
  put('stay:s1', { ...raw('stay:s1'), pick: 's1-2', name: 'Center House' });
  assert.equal(stateOf(now(), stay()), 'moved'); assert.equal(receiptName(now(), now().receipts[0]), 'Cheap Inn'); assert.equal(neededOn(now(), '2027-05-10')[0].name, 'Cheap Inn'); assert.equal(bedOf(stay(), now().receipts[0]).place.lat, 38.75);
  // The chosen one disappears: another candidate stands in, whole.
  put('bed:s1-2', null); assert.deepEqual([stay().name, stay().cost.amount], ['Cheap Inn', 20]);

  // A backup keeps all of it; an old trip gains candidates and stays booked only for the same place.
  const copy = new Map(); merge(copy, diffTrip(copy, normalize(toFile(now())), 'z')); assert.deepEqual(toTrip(copy).stays[0].options.map(o => o.name), stay().options.map(o => o.name));
  for (const [name, state] of [['Inn', 'booked'], ['Else', 'moved']]) {
    const m = new Map(), old = normalize({ ...tiny(), stays: [{ ...tiny().stays[0], booked: '2027-05-10~2027-05-11' }] }); merge(m, diffTrip(m, old, 'a'));
    assert.ok(!('options' in toTrip(m).stays[0]) && !('pick' in toTrip(m).stays[0])); assert.equal(diffTrip(m, toFile(toTrip(m)), 'a').length, 0);
    const next = toFile(toTrip(m)); next.stays = [{ id: 's1', checkin: '2027-05-10', checkout: '2027-05-11', options: [{ name, chosen: true }, { name: 'New' }] }];
    merge(m, diffTrip(m, next, 'a')); assert.equal(stateOf(toTrip(m), toTrip(m).stays[0]), state, name);
  }
  // A stop at the hotel follows the choice; one at the airport hotel does not.
  const day = { date: '2027-05-10' };
  assert.equal(R.hotelAt(now(), day, { type: 'stay', title: 'Check in' }).name, 'Cheap Inn');
  assert.equal(R.hotelAt(now(), day, { type: 'stay', title: 'x', place: { name: 'Elsewhere', lat: 1, lon: 1 } }), null);
});

test('checking prices again: only prices move, and only like is compared with like', async () => {
  const { priced, priceRequest, readAnswer, writeOf, drift, overview, trust, noteAfter, failedLook, forOtherDates } = await import('../core/prices.js');
  const seen = (amount, more) => ({ amount, currency: 'KRW', basis: 'seen', source: 'https://www.kayak.co.kr/x', checked: '2027-01-01', ...more });
  const file = { ...tiny(), stays: [{ checkin: '2027-05-10', checkout: '2027-05-11', options: [{ name: 'Inn', chosen: true, cost: seen(100000), note: 'Twin room. 100,000 KRW each on Kayak.' }, { name: 'Flat', cost: seen(150000, { offer: 'Whole flat' }) }] }],
    flights: [{ from: 'ICN', to: 'LIS', date: '2027-05-10', cost: seen(900000), note: 'Direct, 11:30. 1,800,000 KRW for both.' }, { from: 'LIS', to: 'ICN', date: '2027-05-11', note: 'included in the outbound fare' }] };
  const map = new Map(); merge(map, diffTrip(map, file, 'a')); merge(map, [{ k: 'vote:s1-2~m1', v: { v: 1 }, t: 5, by: 'a' }]);
  const o = { people: 2, today: '2027-01-05' }, trip = () => toTrip(map), list = priced(trip(), o), id = ref => priced(trip(), o).find(p => p.ref === ref).id;
  assert.deepEqual(list.map(p => p.ref), ['flight:f1', 'bed:s1-1', 'bed:s1-2'], 'a round trip is one price; open candidates are all asked for');
  const text = priceRequest(trip(), list, { ...o, tag: 'T', guide: 'G', raw: 'R' });
  assert.ok(list.every(p => text.includes(p.id)) && /Direct, 11:30/.test(text)); assert.ok(!/900,?000|1,800,000|100,?000/.test(text), 'the old price is not given away');
  assert.deepEqual(overview(trip(), o), { count: 3, unseen: 0, old: 2, oldest: '2027-01-01', by: null });
  assert.equal(trust({ cost: { amount: 1, currency: 'KRW', basis: 'seen' } }, o).old, true, 'a price without a date still works');

  const put = (prices, day = o, asked) => { const rows = readAnswer(trip(), { prices }, { ...day, asked }); let t = Math.max(...[...map.values()].map(r => r.t)) + 1; merge(map, rows.map(r => [r.ref, writeOf(r, day)]).filter(x => x[1]).map(([k, w]) => { const v = JSON.parse(JSON.stringify({ ...map.get(k).v, ...w })); return { k, v, t, by: 'a' }; })); return rows; };
  const row = (ref, amount, more) => ({ id: id(ref), amount, currency: 'KRW', for: 'person', source: 'https://www.trip.com/x', checked: '2027-01-05', same: true, ...more });
  const before = new Map(map), rows = put([row('flight:f1', 880000, { offer: 'Korean Air 11:30' }), { id: id('bed:s1-1'), failed: 'sold out' }]);
  assert.equal(rows[0].by, -20000); assert.equal(rows[1].status, 'failed');
  for (const [k, r] of before) if (!['flight:f1', 'bed:s1-1'].includes(k)) assert.equal(map.get(k), r, k + ' was not touched');
  let t = trip(); assert.deepEqual(drift(t, t.flights[0].cost, 2), { by: -20000, since: '2027-01-01' }); assert.equal(t.flights[0].note, 'Direct, 11:30.');
  assert.equal(t.stays[0].cost.amount, 100000); assert.deepEqual(failedLook(t.stays[0]), { on: '2027-01-05', why: 'sold out' });
  // The first price stays the first; a later success clears the failure.
  put([row('flight:f1', 910000, { checked: '2027-01-09' }), row('bed:s1-1', 95000, { checked: '2027-01-09' })], { people: 2, today: '2027-01-09' });
  t = trip(); assert.equal(drift(t, t.flights[0].cost, 2).by, 10000); assert.equal(failedLook(t.stays[0]), null); assert.equal(t.stays[0].note, 'Twin room.');
  // Not the same thing: a new price, no comparison.
  for (const more of [{ same: false }, { for: 'group' }, { currency: 'EUR', amount: 550 }]) { const [r] = readAnswer(t, { prices: [row('bed:s1-2', 140000, { checked: '2027-01-09', ...more })] }, { people: 2, today: '2027-01-09' }); assert.equal(r.status, 'new'); assert.equal(r.by, null); assert.equal(r.cost.first, undefined); }
  const no = (more, why) => { const [r] = readAnswer(t, { prices: [row('bed:s1-2', 140000, more)] }, { people: 2, today: '2027-01-09' }); assert.deepEqual([r.status, r.why], ['failed', why]); };
  no({ source: undefined }, 'proof'); no({ checked: undefined }, 'proof'); no({ checked: '2027-02-01' }, 'proof'); no({ source: 'https://www.google.com/search?q=x' }, 'proof'); no({ currency: 'USD' }, 'rate'); no({ basis: 'estimate' }, 'guess'); no({ amount: 'about ten' }, 'guess'); no({ amount: 0 }, 'guess');
  assert.equal(readAnswer(t, { prices: [row('flight:f1', 1, { checked: '2027-01-08' })] }, { people: 2, today: '2027-01-09' })[0].status, 'older');
  assert.equal(readAnswer(t, { prices: [row('bed:s1-1', 200000, { checked: '2027-01-09' })] }, { people: 2, today: '2027-01-09' })[0].odd, true);
  // Asked for but left out of the answer.
  assert.deepEqual(readAnswer(t, { prices: [row('flight:f1', 900000, { checked: '2027-01-09' })] }, { people: 2, today: '2027-01-09', asked: [id('flight:f1'), id('bed:s1-2')] }).map(r => r.status), ['new', 'failed']);
  // The plan moved on while the AI was looking.
  const old = row('bed:s1-1', 90000, { checked: '2027-01-09' }), fly = row('flight:f1', 90000, { checked: '2027-01-09' });
  const s1 = map.get('stay:s1'), f1 = map.get('flight:f1'); let n = 1e14; const set = (k, v) => merge(map, [{ k, v, t: n++, by: 'b' }]);
  assert.equal(readAnswer(trip(), { prices: [old] }, { people: 3, today: '2027-01-09' })[0].status, 'changed', 'another head count');
  set('stay:s1', { ...s1.v, checkin: '2027-05-09' }); set('flight:f1', { ...f1.v, booked: 'ICN>LIS@2027-05-10' });
  assert.deepEqual(readAnswer(trip(), { prices: [old, fly, { id: 'bed:gone|x', amount: 1 }, null, { id: 5 }] }, { people: 2, today: '2027-01-09' }).map(r => r.status), ['changed', 'booked']);
  assert.deepEqual(priced(trip(), o).map(p => p.ref), ['bed:s1-1', 'bed:s1-2'], 'what is booked is not asked for');
  assert.deepEqual(priced(trip(), { people: 2, today: '2027-06-01' }), []);
  // A price somebody else writes later does not inherit the comparison, and new dates make it an estimate.
  const c = trip().flights[0].cost; assert.equal(drift(trip(), { ...c, amount: c.amount + 1 }, 2), null);
  const m = forOtherDates(c); assert.deepEqual([m.basis, m.moved, m.first], ['estimate', true, undefined]);
  assert.equal(noteAfter('가격 확인 못 함: 페이지가 안 열림. 대략 40만 원.', c, 2), undefined); assert.equal(noteAfter('시티택스 2유로는 현장 결제. 1인 90만 원.', { amount: 900000 }, 2), '시티택스 2유로는 현장 결제.');
  // It survives the round trip through a file, and the example of the guide reads as prices.
  const again = normalize(toFile(trip())); assert.deepEqual(again.flights[0].cost, c); assert.deepEqual(check(toFile(trip())).errors, []);
  assert.ok(extractTrip('Here:\n```json\n{"format":"samesky-prices/1","prices":[{"id":"a|b","amount":1}]}\n```').prices); assert.ok(extractTrip('{"prices":[]}').prices);
});
test('the site where a price was read is named and comes first', async () => {
  const { siteOf, findFlight, findStay, tickets } = await import('../core/booking.js');
  assert.deepEqual(['https://kr.trip.com/a', 'https://www.tripadvisor.com/', 'https://www.google.co.kr/travel/flights?q', 'https://www.google.com/travel/hotels/x', 'https://air-web.myrealtrip.com/', 'https://toyoko-inn.example.jp/a', 'nonsense'].map(u => siteOf(u, 'ko')?.name), ['트립닷컴', 'tripadvisor.com', '구글 항공권', '구글 호텔', '마이리얼트립', 'toyoko-inn.example.jp', undefined]);
  const cost = u => ({ amount: 1, currency: 'KRW', basis: 'seen', source: u, checked: '2027-01-01' }), o = { people: 2, today: '2027-01-05', lang: 'ko' };
  const t = normalize({ ...tiny(), flights: [{ from: 'ICN', to: 'FUK', date: '2027-05-10', cost: cost('https://www.kayak.co.kr/x') }, { from: 'FUK', to: 'ICN', date: '2027-05-11' }], stays: [{ name: 'Inn', checkin: '2027-05-10', checkout: '2027-05-11', place: { lat: 33.59, lon: 130.4 }, cost: cost('https://www.agoda.com/x') }] });
  const f = findFlight(t, tickets(t)[0], o).sites, s = findStay(t, t.stays[0], o).sites;
  assert.deepEqual([f[0].id, f[0].seen, f[1].id, s[0].id, s[1].id], ['kayak', true, 'google', 'agoda', 'booking']);
});
