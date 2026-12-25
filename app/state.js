// The open trip and everything that changes it.
import * as DB from './db.js';
import { T, toast, today, lang } from './lib.js';
import { merge, clock, diffTrip, toTrip, toFile, isPrivate, fitTo, snapshot, tripToValues, restoreRecords } from '../core/records.js';
import { keysFromSecret, newSecret, b64url, unb64, unb64url, random, linkHash, sha256 } from '../core/crypto.js';
import { Sync } from '../core/sync.js';
import { spotsOf, forecastUrl, readForecast, usable, stale } from '../core/weather.js';
import { demoWeather } from './demo.js';
import { normalize, addDays, daysBetween } from '../core/format.js';

export const S = { cur: null, trip: null, sync: null, view: 'home', day: 0, demoPhase: 'before', blobs: new Map() };
const listeners = new Set();
export const onChange = f => listeners.add(f);
const emit = why => { for (const f of listeners) f(why); };
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('samesky') : null;

const uid = (p = '') => p + b64url(random(8)).replace(/[-_]/g, 'x');
export const canEdit = () => !!S.cur && (S.cur.demo || S.cur.keys.canEdit);
/** A trip can be drawn once both its days and its dates have arrived. */
export const ready = () => !!(S.trip?.days.length && S.trip.dates?.start && S.trip.dates.end);
export const me = () => S.trip?.members.find(m => m.id === S.cur?.me) || null;

let timer;
function store() {
  if (!S.cur || S.cur.demo) return;
  clearTimeout(timer);
  timer = setTimeout(saveNow, 250);
}
async function saveNow() {
  clearTimeout(timer);
  const c = S.cur;
  if (!c || c.demo) return;
  await DB.putTrip({
    id: c.id, secret: c.keys.secret, view: c.keys.canEdit ? null : { pub: c.keys.pub, open: c.keys.open }, device: c.device, me: c.me, relays: c.relays,
    records: [...c.records.values()], events: c.events, log: c.log, since: c.since, base: c.base, dirty: S.sync ? !S.sync.saved : c.dirty, uploads: c.uploads, weather: c.weather, kept: c.kept, opened: Date.now(),
    title: S.trip.title, dates: S.trip.dates,
  }).catch(() => toast(T('이 기기에 저장할 자리가 부족해요', 'This device is out of storage')));
  channel?.postMessage({ id: c.id, device: c.device });
}
addEventListener('pagehide', saveNow);

function remember(changes) {
  const c = S.cur;
  // What was already in the trip when this device first opened it is an arrival, not a change.
  changes = changes.filter(ch => ch.before || !(ch.after.t < c.since));
  for (const ch of changes) if (ch.before || ch.after.v) c.log.unshift({ k: ch.k, before: ch.before?.v || null, after: ch.after.v, t: ch.after.t, who: ch.after.who });
  c.log.length = Math.min(c.log.length, 80);
}
function apply(records, why) {
  const changes = merge(S.cur.records, records);
  if (!changes.length) return 0;
  if (why !== 'load') remember(changes);
  S.trip = toTrip(S.cur.records);
  store();
  emit(why);
  return changes.length;
}

let opening = 0;
export async function openTrip(keys, { me: who } = {}) {
  await closeTrip();
  const mine = ++opening;
  const id = keys.pub, old = await DB.getTrip(id).catch(() => null);
  if (!keys.canEdit && old?.secret) keys = { ...(await keysFromSecret(old.secret)), relays: keys.relays }; // this device already has the edit link
  if (mine !== opening) return null; // another trip was opened in the meantime
  const c = S.cur = {
    id, keys, device: old?.device || uid(), me: who || old?.me || null, relays: keys.relays || old?.relays || null,
    records: new Map((old?.records || []).map(r => [r.k, r])), events: old?.events || {}, log: old?.log || [], since: old ? old.since || 0 : Date.now(), base: old?.base || null, uploads: old?.uploads || [], weather: old?.weather || null, kept: old?.kept || [], dirty: old?.dirty,
  };
  S.trip = toTrip(S.cur.records);
  S.view = 'home'; S.day = null;
  // Late answers must never land in a trip that was opened after this one.
  const live = f => (...a) => { if (S.cur === c) f(...a); };
  S.sync = new Sync(c, { records: live(l => apply(l, 'sync')), status: live(() => emit('status')), save: live(store) });
  S.sync.start();
  if (S.cur.dirty && keys.canEdit) S.sync.changed();
  sendPhotos();
  return { fresh: !old };
}
export async function closeTrip() { if (S.cur) await saveNow(); S.sync?.stop(); S.sync = null; S.cur = null; S.trip = null; for (const u of S.blobs.values()) URL.revokeObjectURL(u); S.blobs.clear(); }

export async function createTrip(file, name) {
  const keys = await keysFromSecret(newSecret());
  await openTrip(keys);
  const trip = normalize(file), who = uid('m');
  // Names the LLM already knew become members; the person creating it picks or adds their own.
  const mine = name && trip.members.find(m => m.name === name);
  if (name && !mine) trip.members.push({ id: who, name });
  S.cur.me = name ? (mine?.id || who) : null;
  apply(diffTrip(S.cur.records, trip, S.cur.device, S.cur.me), 'edit');
  const back = restoreRecords(file, S.cur.device);
  if (back.length) {
    apply(back, 'edit');
    for (const p of back.flatMap(r => r.v.photos || [])) {
      const b = file.photos[p.id];
      if (typeof b === 'string') try { await DB.putPhoto(p.id, unb64(b)); S.cur.uploads.push(p); } catch { /* a damaged photo does not stop the rest */ }
    }
  }
  S.cur.log = [];
  S.sync.changed(50);
  await saveNow();
  sendPhotos();
  DB.persist();
  return linkHash(keys);
}
/** The name of a trip in a request for prices: enough to find it again on this device, no use for opening it. */
export const tagOf = async pub => b64url(await sha256(new TextEncoder().encode('samesky price ' + pub))).slice(0, 16);
export async function tripByTag(tag) { for (const t of await DB.allTrips().catch(() => [])) if (await tagOf(t.id) === tag) return t; return null; }
export function openDemo(file, extra) {
  opening++; S.sync?.stop(); S.sync = null;
  S.cur = { id: 'demo', demo: true, keys: { canEdit: true }, device: 'demo', me: 'm1', records: new Map(), events: {}, log: [], uploads: [], kept: [] };
  merge(S.cur.records, diffTrip(new Map(), file, 'demo', 'm1'));
  merge(S.cur.records, extra);
  S.trip = toTrip(S.cur.records);
  S.view = 'home'; S.day = null;
}

/** Forget the open trip on this device, photos included. */
export async function forget() {
  const id = S.cur.id, photos = S.trip.journal.flatMap(j => j.photos || []);
  await closeTrip();
  await DB.dropTrip(id);
  for (const p of photos) await DB.dropPhoto(p.id).catch(() => {});
}

/** Write one record. v = null deletes it. */
export function write(k, v, quiet) {
  if (!canEdit()) return;
  const c = S.cur;
  apply([{ k, v, t: clock(c.records), by: c.device, who: c.me }], quiet ? 'quiet' : 'edit');
  S.sync?.changed();
}
/** Change some fields and keep the rest as they are now. `was`: the values the form opened with; fields left as they were are not written. */
export const patch = (k, part, was) => write(k, onto(k, part, was));
function onto(k, part, was) {
  const v = { ...S.cur.records.get(k)?.v };
  for (const f of Object.keys(part)) if (!was || JSON.stringify(part[f] || null) !== JSON.stringify(was[f] || null)) v[f] = part[f];
  for (const f of Object.keys(v)) if (v[f] === undefined || v[f] === '') delete v[f];
  return v;
}
/** Several patches as one change: [[key, part], …]. They share a clock, so "Changes and undo" can show and take them back together. */
export function patchAll(list) {
  if (!canEdit() || !list.length) return;
  const c = S.cur, t = clock(c.records);
  apply(list.map(([k, part]) => ({ k, v: onto(k, part), t, by: c.device, who: c.me })), 'edit');
  S.sync?.changed();
}
/** Puts back what `parts` changed, field by field, unless someone has changed that field since. */
export function unpatch(list) {
  const get = k => S.cur.records.get(k)?.v, eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  patchAll(list.map(([k, part, was]) => [k, Object.fromEntries(Object.keys(part).filter(f => eq(get(k)?.[f], part[f])).map(f => [f, was[f]]))]).filter(([k, p]) => get(k) && Object.keys(p).length));
}
export const newId = () => uid();
export const add = (kind, v) => { const id = uid(); write(`${kind}:${id}`, v); return id; };
export function replan(file) {
  const c = S.cur, list = planChanges(file);
  // The AI may answer again in the same chat; it then starts from what it just sent.
  if (c.base && !file.asOf) c.base = { values: tripToValues(file), at: { ...c.base.at, ...Object.fromEntries(list.map(r => [r.k, r.t])) } };
  apply(list, 'edit'); S.sync?.changed();
  return list.length;
}
export const planChanges = file => diffTrip(S.cur.records, file, S.cur.device, S.cur.me, { base: file.asOf ? null : S.cur.base });
/** `file`, with the ids of this trip. */
export const fit = file => fitTo(S.cur.records, file);
/** The plan to paste into an AI. What it was given is remembered, so that friends' edits made meanwhile are not undone by the answer. */
export function planForAi() { const f = planFile(); S.cur.base = snapshot(S.cur.records, f); store(); return f; }
export function undo(entry) { write(entry.k, entry.before); }
/** Takes back times that were moved together. Only the times: other edits to those stops stay, and so does a stop whose time changed again. */
export function undoTogether(list) {
  const pick = v => ({ time: v.time, end: v.end, day: v.day, n: v.n }), now = e => S.cur.records.get(e.k)?.v;
  patchAll(list.filter(e => now(e) && JSON.stringify(pick(now(e))) === JSON.stringify(pick(e.after))).map(e => [e.k, pick(e.before)]));
}
export function join(id, name) {
  if (!id) id = add('member', { name });
  S.cur.me = id; store(); emit('edit');
}
export const planFile = opts => toFile(S.trip, opts);

/** A new edit link for the same trip. The old link stops receiving changes. */
export async function rotate() {
  const from = S.cur.id, relays = S.cur.relays, old = [...S.cur.records.values()], meId = S.cur.me, photos = S.trip.journal.flatMap(j => j.photos || []);
  const bytes = (await Promise.all(photos.map(async p => ({ p, b: await photoBytes(p) })))).filter(x => x.b);
  const keys = { ...await keysFromSecret(newSecret()), relays };
  await openTrip(keys, { me: meId });
  const t = Date.now();
  apply(old.map(r => ({ ...r, by: S.cur.device, t: Math.max(r.t, t) })), 'edit');
  S.cur.uploads = bytes.map(x => x.p);
  S.sync.changed(50);
  await saveNow();
  await DB.dropTrip(from); // or the list would show the trip twice, and edits could go to the old link
  sendPhotos();
  return linkHash(keys, { relays });
}

// ---- time ----
export function now() {
  const t = S.trip;
  if (S.cur?.demo && t) {
    if (S.demoPhase === 'before') return { date: addDays(t.dates.start, -128), hour: 10 };
    if (S.demoPhase === 'after') return { date: addDays(t.dates.end, 3), hour: 20 };
    return { date: addDays(t.dates.start, 2), hour: 12.9 };
  }
  const zone = t?.destination?.timezone;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour + p.minute / 60 };
  } catch { const d = new Date(); return { date: today(), hour: d.getHours() + d.getMinutes() / 60 }; }
}
export function phase() {
  const n = now(), d = S.trip.dates || {};
  return n.date < d.start ? 'before' : n.date > d.end ? 'after' : 'during';
}
export const dayNumber = d => daysBetween(S.trip.dates.start, d) + 1;

// ---- weather ----
/** The last forecast, also without a network; one that is a day old is no forecast any more. */
export const weather = () => (S.cur?.demo ? (S.demoPhase === 'during' ? demoWeather(S.trip) : null) : usable(S.cur?.weather) ? S.cur.weather : null);
let asking = false, askAgain = 0;
/** Asks only while the trip is near, with places rounded to about 10 km. Failing is fine: the screens just show no weather. */
export async function freshWeather() {
  const c = S.cur;
  if (!c || c.demo || asking || Date.now() < askAgain || navigator.onLine === false || !ready()) return;
  const spots = spotsOf(S.trip, now().date);
  if (!spots.length || !stale(c.weather, spots)) return;
  asking = true;
  try {
    const r = await fetch(forecastUrl(spots), { credentials: 'omit', signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(String(r.status));
    c.weather = readForecast(await r.json(), spots);
    if (S.cur === c) { store(); emit('weather'); }
  } catch { askAgain = Date.now() + 10 * 6e4; } finally { asking = false; }
}
/** "Keep the plan": do not suggest this stop's plan B again on this device. */
export function keepPlan(id) { S.cur.kept.push(id); store(); emit('weather'); }

// ---- photos ----
/** Shrinks a photo and draws it afresh, which also drops its location and camera data. */
export async function preparePhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  let side = 1440, blob;
  const c = document.createElement('canvas');
  for (let q = 0.86; ; q -= 0.1) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // JPEG has no transparency
    g.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (blob.size <= 230000 || side < 900) break;
    if (q < 0.6) { side = Math.round(side * 0.8); q = 0.86; }
  }
  bmp.close?.();
  const bytes = new Uint8Array(await blob.arrayBuffer()), id = uid('p');
  await DB.putPhoto(id, bytes);
  return { id, key: b64url(random(32)), w: c.width, h: c.height, parts: Math.ceil((bytes.length + 28) / 40000) };
}
export function queuePhotos(list) { if (S.cur.demo) return; S.cur.uploads.push(...list); store(); sendPhotos(); }
let sending = false;
async function sendPhotos() {
  if (sending || !S.cur?.uploads?.length || !S.sync) return;
  sending = true;
  const c = S.cur, sync = S.sync;
  try {
    for (let tries = 0; c.uploads.length && S.cur === c && tries < 40;) {
      if (!sync.online) { await new Promise(r => setTimeout(r, 2500)); tries++; continue; }
      const p = c.uploads[0], bytes = await DB.getPhoto(p.id);
      const r = bytes ? await sync.putPhoto(p.id, unb64url(p.key), bytes) : { kept: 1 };
      if (r.kept) { c.uploads.shift(); store(); emit('status'); tries = 0; } else { tries++; await new Promise(x => setTimeout(x, 6000)); }
    }
  } finally { sending = false; if (S.cur && S.cur !== c) sendPhotos(); }
}
export async function photoBytes(p) {
  if (p.src && S.cur.demo) return new Uint8Array(await (await fetch(p.src)).arrayBuffer());
  const have = await DB.getPhoto(p.id).catch(() => null);
  if (have) return have;
  const got = await S.sync?.getPhoto({ ...p, key: unb64url(p.key) }).catch(() => null);
  if (got) await DB.putPhoto(p.id, got).catch(() => {});
  return got;
}
export async function photoUrl(p) {
  if (p.src && S.cur.demo) return p.src;
  if (S.blobs.has(p.id)) return S.blobs.get(p.id);
  const b = await photoBytes(p);
  if (!b) return null;
  const u = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
  S.blobs.set(p.id, u);
  return u;
}

channel && (channel.onmessage = async e => {
  if (e.data.id !== S.cur?.id) return;
  const t = await DB.getTrip(e.data.id);
  if (t && S.cur) { Object.assign(S.cur.events, Object.fromEntries(Object.entries(t.events).filter(([d, ev]) => !(S.cur.events[d]?.created_at >= ev.created_at)))); const n = merge(S.cur.records, t.records); if (n.length) { S.trip = toTrip(S.cur.records); emit('sync'); } }
});
addEventListener('online', () => { askAgain = 0; S.sync?.wake(); freshWeather(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { S.sync?.wake(); sendPhotos(); emit('time'); } });
export { DB, isPrivate, lang };
