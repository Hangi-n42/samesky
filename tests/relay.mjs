// A tiny in-memory relay (WebSocket by hand, no packages) so sync can be tested offline.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

export async function startRelay(port = 0) {
  const events = new Map(), clients = new Set();
  const server = createServer((_, res) => res.end('relay'));
  server.on('upgrade', (req, sock) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const c = { sock, subs: new Map() };
    clients.add(c);
    let buf = Buffer.alloc(0), parts = [];
    c.send = v => {
      const b = Buffer.from(JSON.stringify(v));
      let h;
      if (b.length < 126) h = Buffer.from([0x81, b.length]);
      else if (b.length < 65536) h = Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
      else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(b.length), 2); }
      if (!sock.destroyed) sock.write(Buffer.concat([h, b]));
    };
    sock.on('error', () => {});
    sock.on('close', () => clients.delete(c));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        let n = buf[1] & 127, at = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
        else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + 4 + n) return;
        const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n)), op = buf[0] & 15, fin = buf[0] & 128;
        for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
        buf = buf.subarray(at + 4 + n);
        if (op === 8) { sock.end(); return; }
        if (op === 9 || op === 10) continue;
        parts.push(body);
        if (!fin) continue;
        const msg = JSON.parse(Buffer.concat(parts)); parts = [];
        handle(c, msg);
      }
    });
  });
  const match = (e, f) => (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
    && ['d', 't'].every(k => !f['#' + k] || e.tags.some(t => t[0] === k && f['#' + k].includes(t[1])));
  function handle(c, [type, a, b]) {
    if (type === 'EVENT') {
      if (JSON.stringify(a).length > 65536) return c.send(['OK', a.id, false, 'invalid: event too large']);
      const key = a.pubkey + a.tags.find(t => t[0] === 'd')[1], old = events.get(key);
      if (old && old.created_at > a.created_at) return c.send(['OK', a.id, false, 'replaced: have newer event']);
      events.set(key, a);
      c.send(['OK', a.id, true, '']);
      for (const o of clients) for (const [id, f] of o.subs) if (match(a, f)) o.send(['EVENT', id, a]);
    } else if (type === 'REQ') {
      c.subs.set(a, b);
      for (const e of events.values()) if (match(e, b)) c.send(['EVENT', a, e]);
      c.send(['EOSE', a]);
    } else if (type === 'CLOSE') c.subs.delete(a);
  }
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return {
    url: `ws://127.0.0.1:${server.address().port}`, events,
    drop() { for (const c of clients) c.sock.destroy(); },
    close() { for (const c of clients) c.sock.destroy(); server.close(); },
  };
}
if (process.argv[1]?.endsWith('relay.mjs')) console.log((await startRelay(+process.argv[2] || 7777)).url);
