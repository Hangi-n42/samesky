import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { check, extractTrip, normalize, estimate, addDays } from '../core/format.js';
import { windows, rank } from '../core/rank.js';
import { merge, diffTrip, toTrip, toFile, settle } from '../core/records.js';
import { keysFromSecret, keysFromHash, linkHash, newSecret, packLink, unpackLink } from '../core/crypto.js';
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
  assert.equal(out.title, 'New'); assert.equal(out.days[0].items.length, 1); assert.equal(out.bookings[0].done, true); assert.equal(out.journal.length, 1); assert.deepEqual(out.votes, { 'd1-1': { z: 1 } });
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
