// Links are the only keys. An edit link holds one secret; everything else is derived from it.
//   edit link  -> signing key + open key + private key
//   view link  -> public key (to check signatures) + open key. It cannot sign and cannot read private records.
import { schnorr, hashes } from '../vendor/secp256k1.js';

const enc = new TextEncoder(), dec = new TextDecoder();
export const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export const unhex = s => Uint8Array.from(s.match(/../g) || [], x => parseInt(x, 16));
export function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const b64url = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64url = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/'));
export const random = n => crypto.getRandomValues(new Uint8Array(n));

export const sha256 = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
hashes.sha256Async = async m => sha256(m);
hashes.hmacSha256Async = async (k, m) => {
  const key = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, m));
};

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export const deflate = b => pipe(b, new CompressionStream('deflate-raw'));
/** Links and documents come from strangers: a small one must not unpack into gigabytes. */
export async function inflate(b, max = 40e6) {
  const from = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await from.read();
    if (done) break;
    if ((size += value.length) > max) { from.cancel().catch(() => {}); throw new Error('too large'); }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function derive(secret, label) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('samesky/1'), info: enc.encode(label) }, base, 256));
}
const aes = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(rawKey, bytes, iv = random(12)) {
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(rawKey), bytes));
  const all = new Uint8Array(12 + out.length);
  all.set(iv); all.set(out, 12);
  return all;
}
export async function open(rawKey, all) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, await aes(rawKey), all.subarray(12)));
}

export async function keysFromSecret(secret) {
  const [sign, openKey, privKey] = await Promise.all(['sign', 'open', 'private'].map(l => derive(secret, l)));
  return { secret, sign, pub: hex(schnorr.getPublicKey(sign)), open: openKey, priv: privKey, canEdit: true };
}
export const keysFromView = bytes => ({ pub: hex(bytes.subarray(0, 32)), open: bytes.slice(32, 64), canEdit: false });
export const newSecret = () => random(32);

/** '#e=…' / '#v=…', with '&r=' when the group uses its own relays. */
export function linkHash(keys, { view = false, relays } = {}) {
  const both = new Uint8Array(64);
  both.set(unhex(keys.pub)); both.set(keys.open, 32);
  const key = view || !keys.canEdit ? 'v=' + b64url(both) : 'e=' + b64url(keys.secret);
  return '#' + key + (relays?.length ? '&r=' + relays.map(encodeURIComponent).join(',') : '');
}
export async function keysFromHash(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  // Chat apps like to glue a bracket or a full stop to the end of a link.
  for (const k of ['e', 'v']) if (q.get(k)) q.set(k, q.get(k).match(/^[\w-]*/)[0]);
  const relays = q.get('r')?.split(',').filter(r => /^wss?:\/\//.test(r));
  try {
    if (q.get('e')) {
      const s = unb64url(q.get('e'));
      if (s.length === 32) return { ...(await keysFromSecret(s)), relays };
    }
    if (q.get('v')) {
      const v = unb64url(q.get('v'));
      if (v.length === 64) return { ...keysFromView(v), relays };
    }
  } catch { /* a broken link reads as no link */ }
  return null;
}

/** Relays see an opaque name for each document, never a trip, a person or a photo name. */
export const docTag = async (keys, name) => hex((await hashes.hmacSha256Async(keys.open, enc.encode(name))).subarray(0, 16));

// Nostr NIP-78 (kind 30078, "arbitrary custom app data"): a relay keeps only the newest event per author + d tag.
export const KIND = 30078;
const idOf = async e => sha256(enc.encode(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])));
export async function signEvent(keys, { d, type, content, after = 0 }) {
  const e = { pubkey: keys.pub, created_at: Math.max(Math.floor(Date.now() / 1000), after + 1), kind: KIND, tags: [['d', d], ['t', type]], content };
  const id = await idOf(e);
  return { ...e, id: hex(id), sig: hex(await schnorr.signAsync(id, keys.sign)) };
}
export async function verifyEvent(e, pub) {
  try {
    if (e.pubkey !== pub || e.kind !== KIND || typeof e.content !== 'string') return false;
    const id = await idOf(e);
    return hex(id) === e.id && await schnorr.verifyAsync(unhex(e.sig), id, unhex(pub));
  } catch { return false; }
}

export const packJson = async (key, v) => b64(await seal(key, await deflate(enc.encode(JSON.stringify(v)))));
export const unpackJson = async (key, s) => JSON.parse(dec.decode(await inflate(await open(key, unb64(s)))));

/** Import links carry the whole plan, for LLMs that cannot reach a relay. */
export const packLink = async trip => '#i=' + b64url(await deflate(enc.encode(JSON.stringify(trip))));
export const unpackLink = async hash => dec.decode(await inflate(unb64url(hash.match(/#i=([\w-]+)/)[1])));
