// Trip cards for posts and stories, drawn on a canvas on the device. Nothing is uploaded to make them.
import { T, fmtRange, fmtDate, lang } from './lib.js';
import { S, photoUrl } from './state.js';
import { skyAt, hourOf } from './sky.js';
import { stats, points, projectRoute, nameOf } from './views.js';

export const SIZES = { post: [1080, 1350, T('게시물 4:5', 'Post 4:5')], story: [1080, 1920, T('스토리 9:16', 'Story 9:16')], square: [1080, 1080, T('정사각형', 'Square')] };
export const STYLES = { sticker: T('스티커', 'Sticker'), sky: T('하늘', 'Sky'), film: T('필름', 'Film') };
const FONT = '"Wanted Sans Variable", system-ui, sans-serif';
const PAPER = '#FFF9EE', INK = '#172044', CORAL = '#E4573D', SUN = '#FFCE54';

/** Which cards a trip can fill: a cover, one per day with a record, the route, the numbers. */
export function deck() {
  const t = S.trip, out = [{ kind: 'cover', id: 'cover' }];
  t.days.forEach((d, i) => {
    const notes = t.journal.filter(j => j.day === d.id && !j.private);
    if (notes.length) out.push({ kind: 'day', id: d.id, day: i, notes });
  });
  if (points().filter(p => !p.via).length > 2) out.push({ kind: 'route', id: 'route' });
  out.push({ kind: 'stats', id: 'stats' });
  return out;
}

const images = new Map();
async function img(photo) {
  if (!photo) return null;
  if (!images.has(photo.id)) images.set(photo.id, (async () => {
    const url = await photoUrl(photo);
    if (!url) { images.delete(photo.id); return null; }
    const i = new Image(); i.src = url;
    try { await i.decode(); return i; } catch { return null; }
  })());
  return images.get(photo.id);
}

const font = (c, size, weight = 500) => { c.font = `${weight} ${size}px ${FONT}`; c.letterSpacing = `${weight >= 700 ? -size * 0.03 : -size * 0.01}px`; };
function wrap(c, text, width, max = 99) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    // Korean breaks between words too; only a word longer than the line is cut.
    for (const word of para.split(/(\s+)/)) {
      if (c.measureText(line + word).width <= width) { line += word; continue; }
      if (line.trim()) out.push(line.trim());
      line = word.trim();
      while (c.measureText(line).width > width) { let n = line.length; while (n > 1 && c.measureText(line.slice(0, n)).width > width) n--; out.push(line.slice(0, n)); line = line.slice(n); }
    }
    if (line.trim()) out.push(line.trim());
  }
  if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].replace(/.{1,2}$/, '…'); }
  return out;
}
/** Largest size at which the text fits the box. */
function fit(c, text, width, height, { from, to, weight = 850, lead = 1.08, lines = 4 }) {
  for (let s = from; ; s -= 4) {
    font(c, s, weight);
    const l = wrap(c, text, width);
    if ((l.length <= lines && l.length * s * lead <= height) || s <= to) return { size: s, lines: l.slice(0, lines), h: Math.min(l.length, lines) * s * lead, lead };
  }
}
function put(c, f, x, y, weight = 850) { font(c, f.size, weight); c.textBaseline = 'alphabetic'; f.lines.forEach((l, i) => c.fillText(l, x, y + f.size * 0.86 + i * f.size * f.lead)); return y + f.h; }
const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
function cover(c, i, x, y, w, h, r = 0) {
  c.save(); box(c, x, y, w, h, r); c.clip();
  const iw = i.naturalWidth || i.width, ih = i.naturalHeight || i.height, k = Math.max(w / iw, h / ih);
  c.drawImage(i, x + (w - iw * k) / 2, y + (h - ih * k) * 0.42, iw * k, ih * k);
  c.restore();
}
function sky(c, w, h, hour) {
  const s = skyAt(hour), g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, s.colors[0]); g.addColorStop(0.55, s.colors[1]); g.addColorStop(1, s.colors[2]);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  return s;
}
function orb(c, x, y, r, night) {
  c.save();
  const g = c.createRadialGradient(x, y, r * 0.4, x, y, r * 2.2);
  g.addColorStop(0, night ? 'rgba(255,250,225,.5)' : 'rgba(255,241,190,.85)'); g.addColorStop(1, 'rgba(255,241,190,0)');
  c.fillStyle = g; c.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
  c.fillStyle = night ? '#FFF6D8' : '#FFF1BE'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.restore();
}
function sticker(c, f, x, y, { fill = CORAL, tilt = -0.05, align = 'left', w = 0 } = {}) {
  c.save(); c.translate(x, y); c.rotate(tilt); font(c, f.size, 900);
  c.textAlign = align; c.lineJoin = 'round';
  const each = go => f.lines.forEach((l, i) => go(l, align === 'center' ? w / 2 : 0, f.size * 0.86 + i * f.size * f.lead));
  c.shadowColor = 'rgba(20,16,50,.35)'; c.shadowBlur = 26; c.shadowOffsetY = 12;
  c.strokeStyle = '#fff'; c.lineWidth = f.size * 0.3; each((l, a, b) => c.strokeText(l, a, b));
  c.shadowColor = 'transparent'; each((l, a, b) => c.strokeText(l, a, b));
  c.fillStyle = fill; each((l, a, b) => c.fillText(l, a, b));
  c.restore();
}
function pill(c, text, x, y, { size = 34, bg = '#fff', fg = INK, tilt = 0, weight = 700 } = {}) {
  c.save(); c.translate(x, y); c.rotate(tilt); font(c, size, weight);
  const w = c.measureText(text).width + size * 1.5, h = size * 1.9;
  c.fillStyle = bg; box(c, 0, 0, w, h, h / 2); c.fill();
  c.fillStyle = fg; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText(text, size * 0.75, h / 2 + size * 0.04); c.restore();
  return w;
}
function shade(c, w, h, top, bottom) {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, `rgba(12,12,40,${top})`); g.addColorStop(0.3, 'rgba(12,12,40,0)'); g.addColorStop(0.55, 'rgba(12,12,40,0)'); g.addColorStop(1, `rgba(12,12,40,${bottom})`);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
}
function filmBase(c, w, h) {
  c.fillStyle = '#15130F'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#F4EFE2';
  for (let y = 26; y < h; y += 74) { box(c, 22, y, 34, 46, 9); c.fill(); box(c, w - 56, y, 34, 46, 9); c.fill(); }
}
function edge(c, text, x, y, h) {
  c.save(); c.translate(x, y + h / 2); c.rotate(-Math.PI / 2); font(c, 24, 700); c.letterSpacing = '4px'; c.fillStyle = '#F2A33A'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 0, 0); c.restore();
}
function path(c, pts, x, y, color, width) {
  c.save(); c.translate(x, y); c.strokeStyle = color; c.lineWidth = width; c.lineJoin = c.lineCap = 'round'; c.setLineDash([2, width * 2.6]);
  c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke(); c.setLineDash([]); c.restore();
}

export async function draw(canvas, slide, { size, style, text = {}, credit = true }) {
  const [w, h] = SIZES[size], t = S.trip, c = canvas.getContext('2d');
  // Stories hide the top and bottom under buttons; keep words out of there.
  const top = size === 'story' ? 270 : 84, bottom = size === 'story' ? h - 360 : h - 84, L = style === 'film' ? 120 : 84, W = w - L * 2;
  const range = `${t.dates.start.slice(0, 4)}. ${fmtRange(t.dates.start, t.dates.end)}`.replace(/^(\d+)\. /, lang === 'ko' ? '$1년 ' : '') + (lang === 'ko' ? '' : ` ${t.dates.start.slice(0, 4)}`);
  const title = text.title ?? (slide.kind === 'cover' ? t.title : slide.kind === 'day' ? t.days[slide.day].title || '' : slide.kind === 'route' ? T('우리가 지나온 길', 'The way we went') : T('다녀온 만큼', 'What it added up to'));
  const line = text.line ?? (slide.kind === 'day' ? slide.notes.find(n => n.text)?.text || '' : slide.kind === 'cover' ? t.subtitle || '' : '');
  await document.fonts.load(`800 80px "Wanted Sans Variable"`, title + line + range + t.days.map(d => (d.city || '') + d.title).join('') + 'D0123456789').catch(() => {});
  const photos = slide.kind === 'cover' ? t.journal.filter(j => !j.private).flatMap(j => j.photos || []) : slide.kind === 'day' ? slide.notes.flatMap(n => n.photos || []) : [];
  const at = text.photo || 0, pics = (await Promise.all(photos.length ? [0, 1, 2].slice(0, Math.min(3, photos.length)).map(i => img(photos[(at + i * (slide.kind === 'cover' ? Math.max(1, Math.floor(photos.length / 3)) : 1)) % photos.length])) : [])).filter(Boolean);
  canvas.width = w; canvas.height = h; c.textAlign = 'left';
  const day = slide.kind === 'day' ? t.days[slide.day] : null, no = day ? `DAY ${slide.day + 1}` : '';

  if (slide.kind === 'cover' || slide.kind === 'day') {
    const hour = day ? hourOf(day.items.find(i => i.type !== 'move' && i.time)?.time || '10:00') : 18.7;
    if (style === 'sticker') {
      if (pics[0]) { cover(c, pics[0], 0, 0, w, h); shade(c, w, h, 0.28, 0.62); } else { const s = sky(c, w, h, hour); orb(c, w * 0.7, h * 0.36, 110, s.night); shade(c, w, h, 0, 0.45); }
      if (slide.kind === 'cover') {
        const f = fit(c, title, W - 40, h * 0.4, { from: 168, to: 60, weight: 900, lines: 4 });
        sticker(c, f, L + 14, bottom - f.h - (line ? 150 : 96), { tilt: -0.045 });
        pill(c, range, L, bottom - 66, { size: 36 });
      } else {
        const lf = fit(c, line, W - 72, 260, { from: 50, to: 32, weight: 700, lead: 1.35, lines: 4 }), bodyTop = bottom - lf.h - (line ? 56 : 0);
        if (line) { font(c, lf.size, 700); const bw = Math.max(...lf.lines.map(l => c.measureText(l).width)) + 72; c.fillStyle = '#fff'; box(c, L, bodyTop, bw, lf.h + 50, 34); c.fill(); c.fillStyle = INK; put(c, lf, L + 36, bodyTop + 28, 700); }
        const f = fit(c, no, W, 200, { from: 150, to: 90, weight: 900, lines: 1 });
        sticker(c, f, L + 14, bodyTop - f.h - 40, { fill: [CORAL, '#2F6FDE', '#0E8F7E', '#A8479C'][slide.day % 4], tilt: -0.05 });
        pill(c, `${fmtDate(day.date)}${day.city ? ' · ' + day.city : ''}`, L, top, { size: 32 });
      }
    } else if (style === 'sky') {
      const s = sky(c, w, h, hour), on = s.night ? '#fff' : INK;
      orb(c, w * 0.8, top + 60, 92, s.night);
      c.fillStyle = on;
      let y = top;
      if (day) { font(c, 36, 750); c.fillText(`${no}   ${fmtDate(day.date)}${day.city ? ' · ' + day.city : ''}`, L, y + 32); y += 70; }
      const f = fit(c, title, W * 0.76, h * 0.26, { from: slide.kind === 'cover' ? 142 : 100, to: 50, lines: 3 });
      y = put(c, f, L, y);
      if (!day) { font(c, 38, 650); c.fillText(range, L, y + 58); y += 76; }
      const lf = fit(c, line, W, 190, { from: 46, to: 30, weight: 600, lead: 1.36, lines: 3 }), ph = bottom - (line ? lf.h + 44 : 0) - (y + 40);
      if (pics.length) {
        c.save(); c.shadowColor = 'rgba(20,16,60,.35)'; c.shadowBlur = 60; c.shadowOffsetY = 26; c.fillStyle = '#fff'; box(c, L, y + 40, W, ph, 56); c.fill(); c.restore();
        if (pics.length > 1 && ph > 560) { const a = Math.round(ph * 0.64), g = 14; cover(c, pics[0], L, y + 40, W, a, [56, 56, 0, 0]); const n = Math.min(2, pics.length - 1), pw = (W - g * (n - 1)) / n; for (let i = 0; i < n; i++) cover(c, pics[i + 1], L + i * (pw + g), y + 40 + a + g, pw, ph - a - g, i === 0 ? (n === 1 ? [0, 0, 56, 56] : [0, 0, 0, 56]) : [0, 0, 56, 0]); } else cover(c, pics[0], L, y + 40, W, ph, 56);
      } else places(c, day || t.days[0], L, y + 90, W, on);
      if (line) { c.fillStyle = skyAt(hour).night || lum(s.colors[2]) < 0.4 ? '#fff' : INK; put(c, lf, L, bottom - lf.h, 600); }
    } else {
      filmBase(c, w, h);
      const cap = fit(c, day ? line || title : title, W, day ? 230 : 330, { from: day ? 50 : 118, to: 30, weight: day ? 600 : 850, lead: day ? 1.36 : 1.08, lines: day ? 4 : 3 });
      const sub = day ? `${fmtDate(day.date)}${day.city ? ' · ' + day.city : ''}` : range;
      const zone = bottom - cap.h - 92, n = pics.length > 1 && zone - top > 620 ? Math.min(h > 1500 ? 3 : 2, pics.length) : 1, g = 26, fh = (zone - top - g * (n - 1) - 30) / n;
      for (let i = 0; i < n; i++) {
        const y = top + i * (fh + g);
        if (pics[i]) cover(c, pics[i], L, y, W, fh, 10);
        else { c.save(); box(c, L, y, W, fh, 10); c.clip(); c.translate(L, y); const s = sky(c, W, fh, hour); orb(c, W * 0.7, fh * 0.4, 90, s.night); c.restore(); }
        edge(c, `${(day ? slide.day : i) + 1}A${n > 1 ? '' : '   SAME SKY 400'}`, 88, y, fh); edge(c, day ? no : String(t.dates.start.slice(0, 4)), w - 88, y, fh);
      }
      c.fillStyle = '#F2A33A'; font(c, 32, 700); c.fillText(sub, L, zone + 34);
      c.fillStyle = PAPER; put(c, cap, L, bottom - cap.h, day ? 600 : 850);
    }
  }

  if (slide.kind === 'route') {
    const hr = style === 'film' ? 22.5 : 20.4; const s = sky(c, w, h, hr);
    if (style === 'film') filmBase(c, w, h);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    if (style !== 'film') { c.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 90; i++) { c.beginPath(); c.arc(rnd() * w, rnd() * h * 0.5, 1 + rnd() * 2, 0, 7); c.fill(); } }
    c.fillStyle = '#fff';
    const f = fit(c, title, W, 240, { from: 104, to: 50, lines: 2 }); let y = put(c, f, L, top);
    font(c, 38, 650); c.fillStyle = 'rgba(255,255,255,.9)'; c.fillText(T(`약 ${stats().km.toLocaleString()}km (직선거리)`, `about ${stats().km.toLocaleString()} km, point to point`), L, y + 54); y += 100;
    const all = points().filter(p => !p.via), mh = bottom - y, pts = projectRoute(all, W, mh, 20, 130);
    path(c, pts, L, y, 'rgba(255,255,255,.9)', 7);
    for (const p of pts) { c.fillStyle = SUN; c.beginPath(); c.arc(L + p.x, y + p.y, 9, 0, 7); c.fill(); }
    const used = [];
    for (const city of [...new Set(all.map(p => p.city).filter(Boolean))]) {
      const g = pts.filter(p => p.city === city), cx = g.reduce((a, p) => a + p.x, 0) / g.length, cy = g.reduce((a, p) => a + p.y, 0) / g.length;
      font(c, 40, 700); const tw = c.measureText(city).width + 60;
      const lx = cx + 40 + tw > W ? cx - 40 - tw : cx + 40; let ly = cy - 38;
      while (used.some(u => Math.abs(u.y - ly) < 88 && Math.abs(u.x - lx) < 260)) ly += 90;
      used.push({ x: lx, y: ly }); pill(c, city, L + lx, y + ly, { size: 40, bg: '#fff' });
    }
  }
  if (slide.kind === 'stats') {
    if (style === 'film') filmBase(c, w, h); else sky(c, w, h, style === 'sky' ? 16.6 : 8);
    const on = style === 'film' ? PAPER : INK, s = stats();
    c.fillStyle = on;
    const f = fit(c, title, W, 240, { from: 104, to: 50, lines: 2 }); let y = put(c, f, L, top);
    font(c, 38, 650); c.fillText(`${t.title}`, L, y + 54); y += 110;
    const list = [[s.days, T('일', 'days')], [s.places, T('곳', 'places')], [s.meals, T('끼', 'meals')], [s.km.toLocaleString(), 'km'], [s.photos, T('장의 사진', 'photos')], [s.cities, T('도시', 'cities')]].filter(x => x[0] !== 0 && x[0] !== '0');
    const rows = Math.ceil(list.length / 2), names = credit && t.members.length, gh = (bottom - y - (names ? 90 : 0)) / rows, cols = ['#fff', SUN, '#F9B4A2', '#BFE3F5', '#D9D2F6', '#CFEBD9'];
    list.forEach(([n, u], i) => {
      const x = L + (i % 2) * (W / 2 + 10), yy = y + Math.floor(i / 2) * gh, bw = W / 2 - 10, bh = gh - 20;
      c.fillStyle = cols[i]; box(c, x, yy, bw, bh, 44); c.fill(); c.fillStyle = INK;
      const nf = fit(c, String(n), bw - 70, bh * 0.55, { from: 150, to: 50, weight: 900, lines: 1 }); put(c, nf, x + 36, yy + 26, 900);
      font(c, 36, 650); c.fillText(u, x + 38, yy + bh - 34);
    });
    if (names) { c.fillStyle = on; font(c, 36, 650); c.fillText(wrap(c, t.members.map(m => nameOf(m.id)).join(', '), W, 1)[0] || '', L, bottom - 12); }
  }
}
const lum = hex => [1, 3, 5].reduce((a, i, k) => a + parseInt(hex.slice(i, i + 2), 16) / 255 * [0.21, 0.72, 0.07][k], 0);
function places(c, d, x, y, w, color) {
  c.fillStyle = color;
  for (const it of d.items.filter(i => i.type !== 'move').slice(0, 5)) { font(c, 40, 700); c.fillText(it.time || '', x, y); font(c, 44, 600); c.fillText(wrap(c, it.title, w - 170, 1)[0], x + 160, y); y += 88; }
}

export const toBlob = canvas => new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.93));

// A zip with no compression: JPEGs do not shrink, and this keeps the site free of libraries.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = [];
  let at = 0;
  for (const { name, bytes } of files) {
    let crc = -1; for (const b of bytes) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8); crc = (crc ^ -1) >>> 0;
    const n = enc.encode(name), head = new DataView(new ArrayBuffer(30)), cen = new DataView(new ArrayBuffer(46));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [12, 0x21, 2], [14, crc, 4], [18, bytes.length, 4], [22, bytes.length, 4], [26, n.length, 2]].forEach(([o, v, s]) => (s === 4 ? head.setUint32(o, v, true) : head.setUint16(o, v, true)));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 0x21, 2], [16, crc, 4], [20, bytes.length, 4], [24, bytes.length, 4], [28, n.length, 2], [42, at, 4]].forEach(([o, v, s]) => (s === 4 ? cen.setUint32(o, v, true) : cen.setUint16(o, v, true)));
    parts.push(head, n, bytes); dir.push(cen, n); at += 30 + n.length + bytes.length;
  }
  const size = dir.reduce((a, d) => a + (d.byteLength ?? d.length), 0), end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, at, 4]].forEach(([o, v, s]) => (s === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}
