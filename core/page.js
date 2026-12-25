// One small page that carries a whole trip and opens it on the site with one tap.
// For assistants that can make a file or a page but have no network: no link has to be copied by hand.
// llms.txt shows the same page; tests/core.test.mjs keeps the two in step.
export const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Same Sky</title>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;gap:20px;padding:24px;box-sizing:border-box;text-align:center;font:18px/1.5 system-ui,sans-serif;color:#1b2150;background:linear-gradient(#8cc4f2,#fbe3c4)">
<h1 id="name" style="margin:0;word-break:keep-all"></h1>
<a id="go" target="_blank" rel="noopener" style="padding:18px 30px;border-radius:99px;background:#d3432a;color:#fff;font-weight:700;text-decoration:none">BUTTON</a>
<script id="trip" type="application/json">
TRIP
</script>
<script>
(async () => {
  const trip = JSON.parse(document.getElementById('trip').textContent);
  document.getElementById('name').textContent = trip.title;
  const packed = new Blob([JSON.stringify(trip)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  let s = ''; for (const b of new Uint8Array(await new Response(packed).arrayBuffer())) s += String.fromCharCode(b);
  document.getElementById('go').href = 'SITE#i=' + btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
})();
</script>`;

export function tripPage(trip, site) {
  const json = JSON.stringify(trip, null, 1).replace(/</g, '\\u003c');
  const ko = String(trip.lang || '').startsWith('ko'), button = trip.prices ? (ko ? '새 가격 보기' : 'See the new prices') : ko ? '같은 하늘에서 여행 열기' : 'Open the trip in Same Sky';
  return PAGE.replace('SITE', () => site).replace('BUTTON', () => button).replace('TRIP', () => json);
}
