// Talks to a handful of public relays. Each holds the same encrypted documents; any one of them is enough.
import { keysFromSecret, docTag, signEvent, verifyEvent, packJson, unpackJson, b64, unb64, seal, open, sha256 } from './crypto.js';
import { ownDocs, chunk, isPrivate, newer } from './records.js';

// All five accepted 60 kB events without an account when checked on 2026-12-25 (npm run relays checks again).
export const RELAYS = ['wss://relay.primal.net', 'wss://nos.lol', 'wss://offchain.pub', 'wss://nostr.mom', 'wss://relay.snort.social'];
const PART = 40000; // bytes per photo piece; base64 keeps it under the 64 kB event limit

export class Relay {
  constructor(url, on) { Object.assign(this, { url, on, waits: new Map(), subs: new Map(), tries: 0, closed: false }); this.connect(); }
  connect() {
    if (this.closed) return;
    clearTimeout(this.timer);
    let ws;
    try { ws = this.ws = new WebSocket(this.url); } catch { return this.retry(); }
    ws.onopen = () => { this.tries = 0; this.up = true; this.on.open(this); };
    ws.onclose = () => { if (this.ws !== ws) return; this.drop(); this.retry(); };
    ws.onerror = () => {};
    ws.onmessage = m => {
      let j; try { j = JSON.parse(m.data); } catch { return; }
      if (j[0] === 'EVENT') this.subs.get(j[1])?.event(j[2]);
      else if (j[0] === 'EOSE') this.subs.get(j[1])?.eose();
      else if (j[0] === 'CLOSED') { this.subs.get(j[1])?.eose(true); this.subs.delete(j[1]); }
      else if (j[0] === 'OK') { this.waits.get(j[1])?.({ ok: j[2], why: j[3] || '' }); this.waits.delete(j[1]); }
    };
  }
  drop() {
    this.up = false;
    for (const f of this.waits.values()) f({ ok: false, why: 'closed' });
    this.waits.clear();
    for (const s of this.subs.values()) s.eose(true);
    this.subs.clear();
    this.on.close?.(this);
  }
  retry() { if (!this.closed) this.timer = setTimeout(() => this.connect(), Math.min(60000, 1500 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6)); }
  send(v) { if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(v)); return true; } return false; }
  publish(e) {
    return new Promise(res => {
      this.waits.set(e.id, res);
      if (!this.send(['EVENT', e])) { this.waits.delete(e.id); return res({ ok: false, why: 'offline' }); }
      setTimeout(() => { if (this.waits.delete(e.id)) res({ ok: false, why: 'timeout' }); }, 12000);
    });
  }
  subscribe(id, filter, event, eose) {
    this.subs.set(id, { event, eose });
    if (!this.send(['REQ', id, filter])) eose(true);
  }
  query(filter, ms = 12000) {
    return new Promise(res => {
      const id = 'q' + Math.random().toString(36).slice(2, 9), got = [];
      const done = failed => { clearTimeout(timer); this.subs.delete(id); this.send(['CLOSE', id]); res({ events: got, failed: !!failed }); };
      const timer = setTimeout(() => done(true), ms);
      this.subscribe(id, filter, e => got.push(e), done);
    });
  }
  close() { this.closed = true; clearTimeout(this.timer); this.ws?.close(); }
}

/**
 * trip: { keys, device, relays?, records: Map, events: { [d]: signed event } }
 * hooks: records(list), status(), save()
 */
export class Sync {
  constructor(trip, hooks) {
    Object.assign(this, { trip, hooks, relays: [], pending: new Set(), heard: false, docs: {}, marks: {}, fetching: new Map(), slots: 0, line: [] });
    this.checking = this.load().catch(() => {});
    this.urls = trip.relays?.length ? trip.relays : RELAYS;
  }
  start() { this.relays = this.urls.map(u => new Relay(u, { open: r => this.opened(r), close: () => this.hooks.status() })); }
  /** Open the documents this device already holds: what was written needs no second write, and scrub() can look inside. */
  async load() {
    const { keys, device, events } = this.trip;
    this.own = new Set();
    if (keys.canEdit) for (const name of ['open', 'priv']) for (let i = 0; i < 40; i++) this.own.add(await docTag(keys, `${name}|${device}|${i}`));
    for (const [d, e] of Object.entries(events)) await this.unpack(d, e);
  }
  async unpack(d, e) {
    const { keys } = this.trip;
    let list = null, open = true;
    try { list = await unpackJson(keys.open, e.content); } catch {
      open = false;
      if (keys.priv) try { list = await unpackJson(keys.priv, e.content); } catch { /* not ours to read */ }
    }
    if (!Array.isArray(list)) list = null;
    if (open && list) this.docs[d] = { e, list }; else delete this.docs[d];
    if (list && this.own.has(d)) this.marks[d] = JSON.stringify(list);
    return list;
  }
  stop() { this.stopped = true; for (const r of this.relays) r.close(); clearTimeout(this.timer); }
  wake() { for (const r of this.relays) if (!r.up && r.ws?.readyState !== 0) { r.tries = 0; r.connect(); } }
  get online() { return this.relays.filter(r => r.up).length; }

  opened(relay) {
    this.hooks.status();
    const has = new Map();
    relay.subscribe('docs', { authors: [this.trip.keys.pub], kinds: [30078], '#t': ['doc'] },
      e => { const d = e.tags?.find(x => x[0] === 'd')?.[1]; if (d) { has.set(d, Math.max(has.get(d) || 0, e.created_at)); this.receive(e); } },
      async failed => {
        if (failed) return;
        await this.checking;
        this.heard = true;
        this.hooks.status();
        // Heal: hand the relay anything we hold that it lost or never got. Viewers can do this too; events are already signed.
        for (const [d, e] of Object.entries(this.trip.events)) if ((has.get(d) || 0) < e.created_at) this.put(relay, e);
        if (this.dirty) this.flush(); else this.scrub();
      });
  }
  receive(e) { this.checking = this.checking.then(() => this.read(e)).catch(() => {}); }
  async read(e) {
    const { keys, events } = this.trip, d = e.tags.find(x => x[0] === 'd')[1];
    if (events[d] && (events[d].created_at > e.created_at || events[d].id === e.id)) return;
    if (!await verifyEvent(e, keys.pub)) return;
    const doc = await this.unpack(d, e);
    if (this.stopped) return;
    if (events[d]) this.pending.delete(events[d].id);
    events[d] = e;
    if (doc) this.hooks.records(doc);
    this.hooks.save();
    // Someone cleaned our document (see scrub) or hid something we wrote: check that ours still says what it should.
    if (keys.canEdit && (this.own.has(d) || doc?.some(r => r?.v === null))) this.changed();
  }
  async put(relay, e, tries = 0) {
    const r = await relay.publish(e);
    if (r.ok || /duplicate|have newer/i.test(r.why)) { this.pending.delete(e.id); this.hooks.status(); return true; }
    if (tries < 6 && /rate|timeout/i.test(r.why)) setTimeout(() => { if (!this.stopped && Object.values(this.trip.events).includes(e)) this.put(relay, e, tries + 1); }, 15000 * (tries + 1) + Math.random() * 15000);
    return false;
  }

  /** Call after every local change. Waits a moment so a burst of edits becomes one write. */
  changed(wait = 700) { this.dirty = true; this.hooks.status(); clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), wait); }
  async flush() {
    if (!this.trip.keys.canEdit || this.flushing) { if (this.flushing) this.again = true; return; }
    this.flushing = true; this.dirty = false;
    try {
      const { keys, device, events, records } = this.trip, docs = ownDocs(records, device);
      for (const [name, key] of [['open', keys.open], ['priv', keys.priv]]) {
        const parts = chunk(docs[name]);
        for (let i = 0; i < 40; i++) {
          const d = await docTag(keys, `${name}|${device}|${i}`), old = events[d];
          if (i >= parts.length && !old) break;
          const list = parts[i] || [];
          if (!list.length && !old) continue;
          const mark = JSON.stringify(list);
          if (this.marks[d] === mark) continue;
          const e = await signEvent(keys, { d, type: 'doc', content: await packJson(key, list), after: old?.created_at });
          if (name === 'open') this.docs[d] = { e, list };
          this.marks[d] = mark;
          this.replace(d, e);
        }
      }
      await this.scrub();
      this.hooks.save();
    } finally {
      this.flushing = false; this.hooks.status();
      if (this.again) { this.again = false; this.flush(); }
    }
  }
  replace(d, e) {
    const { events } = this.trip;
    if (events[d]) this.pending.delete(events[d].id);
    events[d] = e; this.pending.add(e.id);
    for (const r of this.relays) if (r.up) this.put(r, e);
  }
  /**
   * When something is made private or deleted, the document of the device that first wrote it still holds the old text, and a view
   * link could decrypt it. Every editor can sign, so whoever notices takes the old text out.
   */
  async scrub() {
    const { keys, records } = this.trip;
    if (!keys.canEdit) return;
    for (const [d, doc] of Object.entries(this.docs)) {
      if (this.own.has(d)) continue; // flush() writes our own
      const list = doc.list.filter(r => { const now = records.get(r?.k); return !(r?.v && now && newer(now, r) > 0 && (!now.v || isPrivate(now))); });
      if (list.length === doc.list.length) continue;
      const e = await signEvent(keys, { d, type: 'doc', content: await packJson(keys.open, list), after: doc.e.created_at });
      if (this.docs[d] !== doc) continue; // a newer one arrived meanwhile and is looked at next time
      this.docs[d] = { e, list };
      this.replace(d, e);
      this.hooks.save();
    }
  }
  get saved() { return !this.dirty && !this.flushing && !this.pending.size; }

  /** Photos travel as encrypted pieces under a key that sits in the journal record. */
  async putPhoto(id, key, bytes) {
    // The key belongs to this one photo, so a fixed nonce is safe, and pieces from two attempts fit together.
    const sealed = await seal(key, bytes, (await sha256(bytes)).subarray(0, 12)), list = [];
    for (let i = 0, n = 0; i < sealed.length; i += PART, n++) {
      list.push(await signEvent(this.trip.keys, { d: await docTag(this.trip.keys, `photo|${id}|${n}`), type: 'pic', content: b64(sealed.subarray(i, i + PART)) }));
    }
    const each = await Promise.all(this.relays.map(async r => {
      for (const e of list) if (!r.up || !(await r.publish(e)).ok) return false;
      return true;
    }));
    return { parts: list.length, kept: each.filter(Boolean).length };
  }
  getPhoto(p) {
    if (!this.fetching.has(p.id)) this.fetching.set(p.id, this.turn(() => this.fetchPhoto(p)).finally(() => this.fetching.delete(p.id)));
    return this.fetching.get(p.id);
  }
  /** Relays refuse a connection that asks for dozens of things at once. */
  async turn(f) {
    if (this.slots >= 4) await new Promise(r => this.line.push(r)); else this.slots++;
    try { return await f(); } finally { const go = this.line.shift(); if (go) go(); else this.slots--; }
  }
  async fetchPhoto({ id, key, parts }) {
    if (!(parts >= 1 && parts <= 60)) return null;
    const tags = await Promise.all(Array.from({ length: parts }, (_, i) => docTag(this.trip.keys, `photo|${id}|${i}`)));
    const have = new Map();
    const join = async from => {
      if (from.size < tags.length) return null;
      const all = new Uint8Array(tags.reduce((n, t) => n + from.get(t).length, 0));
      let at = 0;
      for (const t of tags) { all.set(from.get(t), at); at += from.get(t).length; }
      return open(key, all).catch(() => null);
    };
    for (const r of this.relays) {
      if (!r.up || this.stopped) continue;
      const { events } = await r.query({ authors: [this.trip.keys.pub], kinds: [30078], '#d': tags }), here = new Map();
      for (const e of events) if (await verifyEvent(e, this.trip.keys.pub)) here.set(e.tags.find(x => x[0] === 'd')[1], unb64(e.content));
      for (const [t, b] of here) if (!have.has(t)) have.set(t, b);
      const got = await join(here) || await join(have);
      if (got) return got;
    }
    return null;
  }
}

/** One-shot use without a browser (the CLI): connect, read everything, optionally write. */
export async function connectOnce(keys, { device, relays, wait = 9000 } = {}) {
  const trip = { keys, device, relays, records: new Map(), events: {} };
  const { merge } = await import('./records.js');
  const sync = new Sync(trip, { records: l => merge(trip.records, l), status() {}, save() {} });
  sync.start();
  const until = Date.now() + wait;
  let done = 0;
  const count = () => sync.relays.filter(r => r.up).length;
  while (Date.now() < until) { await new Promise(r => setTimeout(r, 250)); if (sync.heard && count() >= Math.min(2, sync.relays.length)) { if (++done > 4) break; } }
  await sync.checking;
  return { trip, sync };
}
export { keysFromSecret };
