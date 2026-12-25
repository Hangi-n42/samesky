import { T, html, icon, $, $$, morph, toast, sheet, copy, shareText, saveFile, setLang, lang, money, fmtDate, fmtRange, safeUrl, today, calm } from './lib.js';
import * as M from './state.js';
import { S, canEdit, me, now, phase } from './state.js';
import { setSky, hourOf } from './sky.js';
import * as V from './views.js';
import { chooser, atHotel, signed, ro } from './choose.js';
import * as P from './prices.js';
import { deck, draw, toBlob, zip, SIZES, STYLES } from './cards.js';
import { demoData } from './demo.js';
import { check, extractTrip, normalize, estimate, ITEM_TYPES, BED, addDays } from '../core/format.js';
import { keysFromHash, linkHash, unpackLink } from '../core/crypto.js';
import { swapped } from '../core/weather.js';
import { priceRequest, readAnswer, writeOf, forOtherDates } from '../core/prices.js';
import { shiftDay, changesOf } from '../core/shift.js';
import { kindOf } from '../core/records.js';
import { RELAYS } from '../core/sync.js';
import { tickets, bookedKey, stateOf, coveredBy, coveringOf, partsOf, finished, refOf, partOf } from '../core/booking.js';
import { receiptId, receiptOf, receiptName, targetsOf, nameOfRefs, stopOf, bookedStops } from '../core/receipts.js';

const app = $('#app'), dock = $('#dock'), BASE = location.href.replace(/[#?].*$/, '');
const VIEWS = { home: ['house', T('홈', 'Home')], days: ['days', T('일정', 'Days')], money: ['money', T('돈', 'Money')], records: ['camera', T('기록', 'Records')], more: ['more', T('더보기', 'More')] };
let landing = false;

// ---------- drawing the page ----------
function paint() {
  if (landing) return;
  here = location.href;
  app.innerHTML = V[S.view === 'money' ? 'moneyView' : S.view]();
  dock.hidden = false;
  if (!dock.children.length) dock.innerHTML = html`<i class="blob"></i>${Object.entries(VIEWS).map(([k, [ic, l]]) => html`<button data-go="${k}">${icon(ic)}<span>${l}</span></button>`)}`;
  Object.keys(VIEWS).forEach((k, i) => { dock.children[i + 1].setAttribute('aria-current', k === S.view ? 'page' : 'false'); if (k === S.view) dock.style.setProperty('--at', i); });
  document.title = `${S.trip.title || T('여행', 'Trip')} · Same Sky`;
  fillPhotos(app);
  skyForView();
  if (S.view === 'home' || S.view === 'days') M.freshWeather();
  const on = $('.strip [aria-current=true]'); if (on) on.parentNode.scrollLeft = on.offsetLeft - on.parentNode.clientWidth / 2 + 24;
}
async function fillPhotos(root) {
  const all = new Map(S.trip.journal.flatMap(j => j.photos || []).map(p => [p.id, p]));
  for (const el of $$('img[data-photo]', root)) {
    const p = all.get(el.dataset.photo); if (!p || el.src) continue;
    M.photoUrl(p).then(u => { if (u) el.src = u; else { el.closest('.ph, .print')?.classList.add('wait'); } });
  }
}
function skyForView() {
  if (S.view === 'days') return skyByScroll(true);
  const p = phase();
  if (S.view === 'home' && p === 'before') return setSky(8.6, false, 17.8);
  setSky(S.view === 'home' ? (p === 'before' ? 8.6 : p === 'after' ? 19.9 : now().hour) : { money: 11, records: 17.4, more: 14 }[S.view], false, S.view === 'home' ? undefined : 18.4);
}
/** On the day page the sky follows whichever stop is in the middle of the screen. */
let ticking = false;
function skyByScroll() {
  ticking = false;
  if (landing || S.view !== 'days') return;
  const mid = innerHeight * 0.45, all = $$('[data-hour]', app);
  if (!all.length) return setSky(12);
  let best = null, gap = 1e9;
  if (scrollY < 40) best = all[0];
  else if (scrollY + innerHeight > document.documentElement.scrollHeight - 30) best = all.at(-1);
  else for (const el of all) { const r = el.getBoundingClientRect(), g = Math.abs(r.top + r.height / 2 - mid); if (g < gap) { gap = g; best = el; } }
  setSky(+best.dataset.hour);
}
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(skyByScroll); } }, { passive: true });

function go(view, { day, push = true } = {}) {
  const change = () => { S.view = view; if (day != null) S.day = day; paint(); scrollTo(0, 0); };
  if (push) visit({ view, day: S.day });
  morph(change);
}
let here = location.href; // the address of what is on the screen
// Every open sheet has a step of its own in the history, so Back on a phone closes the sheet instead of leaving the site.
let held = false; // on such a step now
const gone = new Set(); // links replaced on this device
addEventListener('sheet', () => { if (!history.state?.guard) history.pushState({ ...history.state, guard: true }, ''); held = true; });
/** A new page in the history. It takes the place of a sheet's step, so that Back never lands on a closed sheet. */
function visit(state, url = '') { history[history.state?.guard ? 'replaceState' : 'pushState'](state, '', url); held = false; }
addEventListener('popstate', e => {
  if (gone.has(location.hash)) history.replaceState(e.state, '', here);
  const left = held, view = e.state?.view || 'home', same = location.href === here && (landing || !S.trip || view === S.view), top = $$('dialog[open]').at(-1);
  held = !!e.state?.guard;
  if (top) {
    if (!same) history.pushState({ view: S.view, day: S.day }, '', here);
    top.dispatchEvent(new Event('cancel', { cancelable: true })); // half-written text keeps its sheet open
    if (!held && $$('dialog[open]').some(d => !d.leaving)) dispatchEvent(new Event('sheet'));
    return;
  }
  if (left && !held && same) return history.back(); // the step of a sheet closed by hand: this press is for the page before
  if (!S.trip || landing) return;
  morph(() => { S.view = view; if (e.state?.day != null) S.day = e.state.day; paint(); });
});

let repaint, lists = []; // lists in open sheets, redrawn with the page
M.onChange(why => {
  if (landing || !S.trip) return;
  const bar = $('#sync');
  if (why === 'status') { if (bar) { const [ic, l] = V.syncText(); bar.innerHTML = html`${icon(ic)}<span>${l}</span>`; } return; }
  lists = lists.filter(l => l.d.isConnected); lists.forEach(l => l.fill());
  clearTimeout(repaint);
  repaint = setTimeout(() => { if (S.trip && !landing) { if (!M.ready()) waiting(); else { const y = scrollY; paint(); scrollTo(0, y); welcome(); } } }, why === 'sync' ? 120 : 0);
});

function waiting() {
  dock.hidden = true;
  app.innerHTML = html`<section class="center"><h1>${T('여행을 불러오고 있어요', 'Opening the trip')}</h1><p id="wait">${T('처음 여는 기기라서 잠깐 걸려요.', 'First time on this device, one moment.')}</p></section>`;
  setSky(6.4);
  setTimeout(() => {
    if (!$('#wait') || landing || M.ready()) return;
    $('#wait').innerHTML = html`${S.sync?.online ? T('이 링크로 저장된 여행을 아직 찾지 못했어요. 링크를 보낸 사람이 사이트를 한 번 열면 다시 올라와요.', 'Nothing found behind this link yet. If the sender opens the site once, it will come back.') : T('인터넷 연결을 확인해 주세요. 연결되면 바로 열려요.', 'Check your connection. It opens as soon as you are online.')}`;
    $('.center').insertAdjacentHTML('beforeend', String(html`<button class="btn" data-act="trips">${T('처음으로', 'Start page')}</button>`));
  }, 9000);
}

let greeted = false;
/** The whole sign-up: say who you are. */
function welcome() {
  if (greeted || !canEdit() || S.cur.demo || me() || !M.ready() || $('dialog[open]')) return;
  greeted = true;
  const d = sheet(html`<h2>${T('이름만 알려 주세요', 'Just your name')}</h2><p>${T('가입은 없어요. 누가 적었는지 알아보려고 써요.', 'No account. It only shows who added what.')}</p>
    ${S.trip.members.length ? html`<div class="chips">${S.trip.members.map(m => html`<button class="chip" data-me="${m.id}">${V.face(m.id, 'xs')}${m.name}</button>`)}</div>` : ''}
    <form class="inline"><input name="name" maxlength="20" autocomplete="given-name" placeholder="${S.trip.members.length ? T('목록에 없으면 이름 적기', 'Not listed? Type your name') : T('이름', 'Name')}" aria-label="${T('이름', 'Name')}" required><button class="btn main">${T('시작', 'Start')}</button></form>`);
  d.addEventListener('click', e => { const b = e.target.closest('[data-me]'); if (b) { M.join(b.dataset.me); d.shut(); toast(T('이제 같이 고칠 수 있어요', 'You can edit now')); } });
  $('form', d).onsubmit = e => { e.preventDefault(); const n = e.target.name.value.trim(); if (!n) return; M.join(null, n); d.shut(); toast(T('이제 같이 고칠 수 있어요', 'You can edit now')); };
}

// ---------- the start page ----------
const LIKES = {
  stays: T('호텔,료칸·전통 숙소,집 전체 빌리기,호스텔,온천·대욕장,역에서 가까운 곳,조식', 'Hotel,Traditional inn,A whole flat,Hostel,Spa or bath,Near a station,Breakfast').split(','),
  meals: T('현지 골목 식당,시장 음식,해산물,고기,디저트와 카페,채식,술 한잔,한 번은 근사하게', 'Neighbourhood places,Markets,Seafood,Meat,Cafés and desserts,Vegetarian,Drinks,One fancy meal').split(','),
  activities: T('걷기 좋은 동네,전망과 노을,미술관,자연과 등산,바다,온천과 휴식,축제와 공연,쇼핑,체험과 수업,아이와 함께', 'Walkable areas,Views and sunsets,Museums,Nature and hikes,Beaches,Spas and rest,Festivals and shows,Shopping,Classes,With kids').split(','),
};
const PACE = [T('느긋하게', 'Slow'), T('적당히', 'Balanced'), T('꽉 차게', 'Packed')];
const draft = Object.assign({ to: '', from: '', origin: '', start: '', end: '', nights: 6, people: 2, budget: '', meals: [], activities: [], stays: [], pace: PACE[1], notes: '' }, JSON.parse(sessionStorage.getItem('draft') || '{}'));

async function start() {
  landing = true; dock.hidden = true;
  await M.closeTrip();
  document.title = T('같은 하늘 · 여행을 같이 짜고 남기는 곳', 'Same Sky · plan and keep a trip together');
  const trips = (await M.DB.allTrips().catch(() => [])).filter(t => t.title).sort((a, b) => b.opened - a.opened);
  const wait = asked.get();
  if (!draft.start) { draft.start = addDays(today(), 60).slice(0, 7) + '-01'; draft.end = addDays(addDays(today(), 150).slice(0, 7) + '-01', -1); }
  app.innerHTML = html`<header class="top"><span class="brand">${T('같은 하늘', 'Same Sky')}</span><button class="glass pill" data-act="lang">${lang === 'ko' ? 'English' : '한국어'}</button></header>
  ${trips.length ? html`<section class="mine"><h2>${T('내 여행', 'My trips')}</h2>${trips.map(t => html`<button class="card tap line" data-open="${t.id}"><span><strong>${t.title}</strong><small>${t.dates ? fmtRange(t.dates.start, t.dates.end) : ''}${t.secret ? '' : ` · ${T('보기 전용', 'view only')}`}</small></span>${icon('next')}</button>`)}</section>` : ''}
  ${wait ? html`<section class="card wait"><h2>${T(`AI가 ${wait.to} 여행을 짜고 있어요`, `Your AI is planning ${wait.to}`)}</h2>
    <p>${T('답에 ‘여행 열기’ 버튼이나 링크가 있으면 그것만 누르세요. 여기로 바로 이어져요.', 'If the answer has a button or link that opens the trip, press it. It brings you straight back here.')}</p>
    <p>${T('글로만 답했다면 답을 복사한 뒤 아래를 누르세요.', 'If it only answered in text, copy the answer and press this.')}</p>
    <button class="btn main big" data-act="clip">${icon('paste')}${T('복사한 답으로 여행 만들기', 'Make the trip from what I copied')}</button>
    <div class="duo"><button class="btn" data-act="paste">${T('파일로 받았어요', 'I got a file')}</button><button class="btn" data-act="again">${T('다시 부탁하기', 'Ask again')}</button></div></section>` : ''}
  <form class="ask" id="ask" autocomplete="off"><h1 class="mad">
    <input name="to" value="${draft.to}" placeholder="${T('리스본', 'Lisbon')}" aria-label="${T('여행지', 'Destination')}" required>${T('에', '')}<br>
    ${T('', 'between ')}<input type="date" name="start" value="${draft.start}" aria-label="${T('가장 빠른 날', 'Earliest day')}" required>${T('부터', ' and ')}<br><input type="date" name="end" value="${draft.end}" aria-label="${T('가장 늦은 날', 'Latest day')}" required>${T('사이에', ',')}<br>
    <span class="step"><button type="button" data-step="nights,-1" aria-label="${T('줄이기', 'Fewer')}">−</button><input id="nights" inputmode="numeric" maxlength="3" value="${draft.nights}" aria-label="${T('며칠 밤', 'Nights')}"><button type="button" data-step="nights,1" aria-label="${T('늘리기', 'More')}">+</button></span>${T('박,', ' nights,')}<br>
    <span class="step"><button type="button" data-step="people,-1" aria-label="${T('줄이기', 'Fewer')}">−</button><input id="people" inputmode="numeric" maxlength="2" value="${draft.people}" aria-label="${T('인원', 'People')}"><button type="button" data-step="people,1" aria-label="${T('늘리기', 'More')}">+</button></span>${T('명이서.', ' people.')}</h1>
    <p class="on">${T('기간은 넓게 잡아도 돼요. 그 안에서 가격과 날씨가 가장 좋은 날을 AI가 골라요.', 'Keep the window wide. Your AI finds the days with the best price and weather inside it.')}</p>
    <div class="card"><fieldset><legend>${T('먹고 싶은 것', 'Food')}</legend><div class="chips">${LIKES.meals.map(x => html`<button type="button" class="chip" data-like="meals" aria-pressed="${String(draft.meals.includes(x))}">${x}</button>`)}</div></fieldset>
      <fieldset><legend>${T('하고 싶은 것', 'Things to do')}</legend><div class="chips">${LIKES.activities.map(x => html`<button type="button" class="chip" data-like="activities" aria-pressed="${String(draft.activities.includes(x))}">${x}</button>`)}</div></fieldset>
      <fieldset><legend>${T('자고 싶은 곳', 'Where to sleep')}</legend><div class="chips">${LIKES.stays.map(x => html`<button type="button" class="chip" data-like="stays" aria-pressed="${String(draft.stays.includes(x))}">${x}</button>`)}</div></fieldset>
      <fieldset><legend>${T('하루의 속도', 'Pace')}</legend><div class="chips">${PACE.map(x => html`<button type="button" class="chip" data-pace aria-pressed="${String(draft.pace === x)}">${x}</button>`)}</div></fieldset>
      <div class="two"><label>${T('출발하는 곳', 'Leaving from')}<input name="origin" value="${draft.origin}" placeholder="${T('서울', 'Seoul')}"></label><label>${T('1인 예산', 'Budget each')}<input name="budget" value="${draft.budget}" placeholder="${T('200만 원', '$1,500')}"></label></div>
      <label>${T('꼭 지켜 줬으면 하는 것', 'Anything it must respect')}<textarea name="notes" rows="2" placeholder="${T('무릎이 약한 사람이 있어요. 해산물 알레르기.', 'Someone has a bad knee. Shellfish allergy.')}">${draft.notes}</textarea></label></div>
    <button class="btn main big">${icon('wand')}${T('AI에게 맡기기', 'Hand it to your AI')}</button>
    ${wait ? '' : html`<button type="button" class="btn have" data-act="paste">${T('AI의 답을 이미 받았어요', 'I already have an answer')}</button>`}</form>
  <button class="card demo tap" data-act="demo"><img src="examples/scenes/bridge.svg" alt="" width="1080" height="1350"><span><small>${T('가입 없이 둘러보기', 'Look around, no sign-up')}</small><strong>${T('리스본에서 포르투까지, 예시 여행', 'Lisbon to Porto, an example trip')}</strong></span></button>
  <section class="how card"><h2>${T('이렇게 이어져요', 'How it goes')}</h2><ol><li><b>${T('맡기기', 'Hand over')}</b>${T('클로드든 ChatGPT든 쓰던 AI가 이 사이트의 안내를 읽고 날짜, 가격, 일정을 조사해요.', 'Claude, ChatGPT or whichever AI you use reads this site’s guide and works out dates, prices and days.')}</li><li><b>${T('열기', 'Open')}</b>${T('AI가 준 버튼이나 링크를 누르면 일정, 지도, 예산이 담긴 우리 여행 페이지가 생겨요.', 'Press the button or link your AI gives you and your trip gets its own page, with days, maps and budget.')}</li><li><b>${T('같이 고치기', 'Edit together')}</b>${T('링크를 보내면 일행은 이름만 적고 바로 고쳐요. 가입도 키도 없어요.', 'Send a link. Friends type a name and start editing. No accounts, no keys.')}</li><li><b>${T('남기기', 'Keep')}</b>${T('여행 중 남긴 사진과 한 줄이 SNS에 올릴 카드가 돼요.', 'Photos and one-liners from the road become cards you can post.')}</li></ol></section>
  <footer class="foot"><p><a href="llms.txt">${T('AI를 위한 안내', 'Guide for AI assistants')}</a> · <a href="https://github.com/Hangi-n42/samesky" rel="noopener">GitHub</a></p><p>${T('일정은 암호화되어 저장되고, 링크를 가진 사람만 볼 수 있어요.', 'Trips are encrypted. Only people with the link can read them.')}</p></footer>`;
  here = location.href;
  const n = new Date(); const h = n.getHours() + n.getMinutes() / 60; setSky(h, true, h >= 5.5 && h < 20.6 ? 13.6 : 1.4);
  scrollTo(0, 0);
}
const LIMIT = { nights: 180, people: 20 };
function keepDraft() {
  const f = $('#ask'); if (!f) return;
  for (const k of ['to', 'start', 'end', 'origin', 'budget', 'notes']) draft[k] = f[k].value.trim();
  for (const k of ['nights', 'people']) draft[k] = f[k].value = Math.max(1, Math.min(LIMIT[k], Math.round(+f[k].value) || 1));
  sessionStorage.setItem('draft', JSON.stringify(draft));
}
function promptText() {
  const d = draft, L = T;
  return [
    L(`${d.to} 여행을 계획해 줘. 먼저 아래 안내를 읽고 그대로 따라 줘.`, `Plan a trip to ${d.to}. First read this guide and follow it.`), `${BASE}llms.txt`,
    L('(열 수 없으면: ', '(If that will not open: ') + 'https://raw.githubusercontent.com/Hangi-n42/samesky/main/llms.txt)', '',
    L(`- 가능한 기간: ${d.start} ~ ${d.end}. 이 안에서 가장 좋은 날짜를 골라 줘`, `- Window: ${d.start} to ${d.end}. Pick the best dates inside it`),
    L(`- 길이: ${d.nights}박 (하루 이틀은 달라도 돼)`, `- Length: ${d.nights} nights (a day or two either way is fine)`),
    L(`- 인원: ${d.people}명`, `- People: ${d.people}`),
    !!d.origin && L(`- 출발: ${d.origin}`, `- Leaving from: ${d.origin}`), !!d.budget && L(`- 1인 예산: ${d.budget}`, `- Budget per person: ${d.budget}`),
    d.meals.length > 0 && L(`- 먹고 싶은 것: ${d.meals.join(', ')}`, `- Food: ${d.meals.join(', ')}`), d.activities.length > 0 && L(`- 하고 싶은 것: ${d.activities.join(', ')}`, `- Things to do: ${d.activities.join(', ')}`),
    d.stays.length > 0 && L(`- 자고 싶은 곳: ${d.stays.join(', ')}`, `- Where to sleep: ${d.stays.join(', ')}`),
    L(`- 속도: ${d.pace}`, `- Pace: ${d.pace}`), !!d.notes && L(`- 꼭 지킬 것: ${d.notes}`, `- Must respect: ${d.notes}`), '',
    L('항공권과 숙소 가격은 예약 사이트에서 이 날짜와 인원으로 직접 보고, 어디서 언제 봤는지 남겨 줘. 못 본 가격은 못 봤다고 분명히 써 줘.', 'Read flight and hotel prices on booking sites for these dates and this many people, and note where and when. Say clearly which prices you could not check.'),
    L('한국어로 써 줘. 다 되면 안내의 "Hand it over"대로, 내가 누르기만 하면 여행이 열리는 링크나 버튼으로 줘.', 'Write in English. When it is done, follow "Hand it over" in the guide: give me a link or a button that opens the trip with one press.'),
  ].filter(x => x !== false).join('\n');
}
const asked = { get: () => { try { return JSON.parse(localStorage.getItem('asked')); } catch { return null; } }, set: v => { try { v ? localStorage.setItem('asked', JSON.stringify(v)) : localStorage.removeItem('asked'); } catch { /* private window */ } } };
/** The buttons that open an AI with the request already typed. A very long request does not fit in an address, so it is only copied. */
function aiButtons(text) {
  const q = encodeURIComponent(text), fits = q.length < 7000, to = u => (fits ? `${u}?q=${q}` : u);
  return html`${fits ? '' : html`<p>${T('부탁할 말이 길어서 복사해 뒀어요. AI가 열리면 붙여 넣어 주세요.', 'The request is long, so it is copied for you. Paste it when your AI opens.')}</p>`}
    <div class="llms"><a class="btn main" data-sent target="_blank" rel="noopener" href="${to('https://claude.ai/new')}">Claude</a><a class="btn main" data-sent target="_blank" rel="noopener" href="${to('https://chatgpt.com/')}">ChatGPT</a><button class="btn" data-sent data-copy>${icon('copy')}${T('다른 AI에 쓰게 복사', 'Copy for another AI')}</button></div>
    <details><summary>${T('AI에게 보낼 말 보기', 'See the request')}</summary><pre class="prompt">${text}</pre></details>`;
}
function onSent(d, text, sent) {
  $('[data-copy]', d).onclick = () => copy(text);
  d.addEventListener('click', e => { const b = e.target.closest('[data-sent]'); if (!b) return; if (b.href) navigator.clipboard?.writeText(text).catch(() => {}); sent(); setTimeout(() => d.isConnected && d.shut(), 500); });
}
function handOver() {
  const text = promptText();
  let sent = false;
  const d = sheet(html`<h2>${T('쓰던 AI를 골라 주세요', 'Which AI do you use?')}</h2><p>${T('부탁할 말은 다 적어 뒀어요. 열리면 보내기만 누르세요. 칸이 비어 있으면 붙여 넣으면 돼요.', 'Your request is written. Just press send. If the box comes up empty, paste: it is already copied.')}</p>${aiButtons(text)}`, { onclose: () => { if (sent && landing) start(); } });
  onSent(d, text, () => { sent = true; asked.set({ to: draft.to, text }); });
}

/** One tap: take the answer the person just copied. Opens the full sheet when the clipboard is out of reach or holds something else. */
async function fromClipboard(onto) {
  let text;
  try { text = await navigator.clipboard.readText(); } catch { return paste({ onto }); }
  const { prices } = await readText(text); if (prices) return takePrices(prices);
  paste({ text, onto });
}

/** What a pasted text holds, also when it is a page or a link that carries it packed. */
async function readText(raw) {
  const m = raw.match(/#i=[\w-]+/), packed = m && await unpackLink(m[0]).catch(() => null);
  return { ...extractTrip(packed || raw), m, packed };
}

/** Takes a file, a pasted chat answer or an import link; says what is wrong in words that can go back to the LLM. */
function paste({ text = '', onto } = {}) {
  const d = sheet(html`<div class="give"><h2>${onto ? T('AI가 바꾼 계획 넣기', 'Bring in the changed plan') : T('AI의 답으로 여행 만들기', 'Make a trip from the answer')}</h2><p>${T('AI가 준 답을 통째로 복사해서 아래에 넣으세요. 설명이 섞여 있어도 일정만 골라내요.', 'Copy the whole answer from your AI and put it here. Extra text is fine: only the plan is picked out.')}</p>
    <textarea class="paste" rows="5" aria-label="${T('AI의 답', 'The answer')}" placeholder="${T('여기를 길게 눌러 붙여넣기', 'Long-press here and paste')}">${text}</textarea>
    <div class="duo"><button class="btn" data-clip>${icon('paste')}${T('붙여넣기', 'Paste')}</button><label class="btn">${icon('file')}${T('파일로 받았어요', 'I got a file')}<input type="file" accept=".json,.txt,.md,.html,application/json,text/plain,text/html" hidden></label></div></div><div id="found" aria-live="polite"></div>`);
  const box = $('.paste', d), found = $('#found', d);
  let whole = ''; // a file goes here, not into the box: a backup with photos would freeze a phone
  const look = async () => {
    const raw = whole || box.value.trim();
    d.classList.remove('got');
    if (!raw) { found.innerHTML = ''; return; }
    if (!raw.includes('{') && !raw.includes('#i=') && raw.includes('llms.txt')) {
      found.innerHTML = html`<div class="bad"><strong>${T('이건 AI에게 보낼 말이에요', 'This is the request, not the answer')}</strong><p>${T('AI에게 보낸 뒤, AI가 준 답을 복사해 오세요.', 'Send it to your AI, then copy what it answers.')}</p></div>`;
      return;
    }
    let { trip, prices, error, m, packed } = await readText(raw);
    if (prices) { d.close(); d.remove(); return takePrices(prices); }
    // An AI with a network of its own answers with a finished trip's link instead of a plan.
    const link = !onto && !trip && (raw.match(/#(e=[\w-]{43}(?:&r=[\w%.:,-]+)?)/) || raw.match(/#(v=[\w-]{86}(?:&r=[\w%.:,-]+)?)/));
    if (link) {
      d.classList.add('got');
      found.innerHTML = html`<div class="good"><small>${T('AI가 짠 여행이 도착했어요', 'Your trip has arrived')}</small><strong>${T('여행 링크를 찾았어요', 'Found the link to your trip')}</strong><button class="btn main big" data-go-link>${T('여행 열기', 'Open the trip')}</button></div>`;
      $('[data-go-link]', found).onclick = () => { d.close(); d.remove(); visit({ view: 'home' }, `${BASE}#${link[1]}`); route(); };
      return;
    }
    if (error && m && !packed) error = 'cut-link';
    const words = { 'no-json': T('여기에는 일정이 없어요.', 'There is no plan in this text.'), 'cut-off': T('답이 중간에 끊겼어요.', 'The answer was cut off.'), 'cut-link': T('링크가 잘렸거나 한 글자가 틀렸어요.', 'The link was cut short or has a wrong character.'), 'bad-json': T('파일 형식이 깨졌어요.', 'The file is malformed.') };
    const { errors: all, warnings: minor } = trip ? check(trip) : { errors: [{ path: '', message: words[error] }], warnings: [] };
    // Errors that still leave a readable plan do not stand in the way; they are listed with the warnings.
    const errors = all.filter(e => !e.soft), warnings = [...all.filter(e => e.soft), ...minor];
    const noteFor = list => [...list.slice(0, 20).map(e => `- ${e.path}: ${e.message}`), `${BASE}llms.txt`].join('\n');
    if (errors.length) {
      const back = [T('여행 파일에 문제가 있어서 열리지 않아. 아래를 고쳐서 전체 파일을 다시 줘.', 'The trip file does not open. Fix the following and send the whole file again.'), error ? { 'no-json': 'No JSON object with "format": "samesky/1" was found.', 'cut-link': 'The #i= link does not unpack. Do not write it by hand: send the whole JSON in one code block, or as a file.', 'cut-off': 'The JSON ended early. If it is long, send it as a downloadable file.', 'bad-json': 'The JSON does not parse.' }[error] + `\n${BASE}llms.txt` : noteFor(errors)].join('\n');
      found.innerHTML = html`<div class="bad"><strong>${error ? words[error] : T(`고칠 곳이 ${errors.length}개 있어요`, `${errors.length} thing(s) to fix`)}</strong><p>${T('AI에게 보낼 말을 만들어 뒀어요. 복사해서 보내면 AI가 고쳐 줘요.', 'A note for your AI is ready. Copy it, send it, and your AI will fix this.')}</p><button class="btn main" data-back>${icon('copy')}${T('AI에게 보낼 말 복사', 'Copy a note for your AI')}</button></div>`;
      $('[data-back]', found).onclick = () => copy(back);
      return;
    }
    const t = onto ? M.fit(trip) : normalize(trip), est = estimate(t), changes = onto ? M.planChanges(t).length : 0;
    if (onto && !changes) {
      found.innerHTML = html`<div class="bad"><strong>${T('지금 계획과 똑같아요', 'Same as the current plan')}</strong><p>${T('AI가 준 새 답을 복사했는지 확인해 주세요.', 'Check that you copied the new answer from your AI.')}</p></div>`;
      return;
    }
    d.classList.add('got');
    found.innerHTML = html`<div class="good">${onto ? '' : html`<small>${T('AI가 짠 여행이 도착했어요', 'Your trip has arrived')}</small>`}<strong>${t.title}</strong><p>${fmtRange(t.dates.start, t.dates.end)} · ${T(`${t.days.length}일`, `${t.days.length} days`)}${est.total ? ` · ${T('1인 ', '')}${money(est.total, t.currency, true)}${T('', ' each')}` : ''}</p>
      ${warnings.length ? html`<details><summary>${T(`확인하면 좋은 점 ${warnings.length}개`, `${warnings.length} thing(s) worth a look`)}</summary><ul>${warnings.slice(0, 12).map(w => html`<li><code>${w.path}</code> ${w.message}</li>`)}</ul><button class="btn sm" data-back>${icon('copy')}${T('AI에게 고쳐 달라고 할 말 복사', 'Copy a note for your AI')}</button></details>` : ''}
      ${onto ? '' : html`<label>${T('내 이름', 'Your name')}<input name="name" maxlength="20" placeholder="${T('일행에게 보일 이름', 'Shown to your friends')}"></label>`}<button class="btn main big" data-make>${onto ? T(`${changes}곳 바꾸기`, `Apply ${changes} change(s)`) : T('여행 만들기', 'Create the trip')}</button></div>`;
    if ($('[data-back]', found)) $('[data-back]', found).onclick = () => copy([T('여행 파일에서 아래를 확인하고 고쳐서 전체 파일을 다시 줘.', 'Check and fix the following in the trip file, then send the whole file again.'), noteFor(warnings)].join('\n'));
    $('[data-make]', found).onclick = async e => {
      e.target.disabled = true;
      if (onto) { const n = M.replan(t); d.shut(); toast(T(`${n}곳을 바꿨어요`, `${n} change(s) applied`)); return; }
      asked.set(null);
      const link = await M.createTrip(t, $('[name=name]', found).value.trim());
      d.shut(); landing = false; greeted = !!S.cur.me;
      visit({ view: 'home' }, link);
      morph(paint).then(() => share(true));
    };
  };
  box.oninput = () => { whole = ''; look(); };
  $('[data-clip]', d).onclick = async () => { try { box.value = await navigator.clipboard.readText(); whole = ''; look(); } catch { box.focus(); toast(T('칸을 길게 눌러 붙여 넣어 주세요', 'Long-press the box to paste')); } };
  $('input[type=file]', d).onchange = async e => { const f = e.target.files[0]; if (f) { whole = (await f.text()).trim(); box.value = ''; box.placeholder = f.name; look(); } };
  if (text) look();
}

// ---------- sheets ----------
const editLink = () => BASE + linkHash(S.cur.keys, { relays: S.cur.relays });
const viewLink = () => BASE + linkHash(S.cur.keys, { view: true, relays: S.cur.relays });
function share(fresh) {
  if (S.cur.demo) return demoOnly();
  const t = S.trip, d = sheet(html`<h2>${fresh === true ? T('여행이 준비됐어요', 'Your trip is ready') : T('일행과 공유', 'People and sharing')}</h2>
    ${canEdit() ? html`<div class="sharebox"><strong>${T('같이 갈 사람에게', 'For the people going')}</strong><p>${T('열면 바로 같이 고칠 수 있어요. 쓴 돈도 보여요.', 'They can edit right away and see the spending.')}</p><button class="btn main big" data-e>${icon('share')}${T('고칠 수 있는 링크 보내기', 'Send the edit link')}</button></div>` : ''}
    <div class="sharebox"><strong>${T('구경만 할 사람에게', 'For anyone else')}</strong><p>${T('일정과 기록만 보여요. 쓴 돈과 비공개 기록은 안 보여요.', 'Plan and records only. No spending, no private records.')}</p><button class="btn big" data-v>${icon('eye')}${T('보기만 하는 링크 보내기', 'Send the view link')}</button></div>
    <h3>${T('일행', 'People')}</h3><ul class="members">${t.members.map(m => html`<li>${V.face(m.id)}<span>${m.name}${m.id === S.cur.me ? T(' (나)', ' (you)') : ''}</span></li>`)}</ul>
    ${canEdit() ? html`<form class="inline"><input name="name" maxlength="20" placeholder="${T('이름 추가', 'Add a name')}" aria-label="${T('이름', 'Name')}"><button class="btn">${T('추가', 'Add')}</button></form>
    <details><summary>${T('링크가 새어 나갔다면', 'If a link got out')}</summary><p>${T('새 링크를 만들면 예전 링크에는 더 이상 새 내용이 가지 않아요. 이미 본 내용까지 지울 수는 없고, 일행에게 새 링크를 다시 보내야 해요.', 'A new link stops the old one from getting anything new. It cannot erase what was already seen, and you will need to send the new link to everyone.')}</p><button class="btn" data-rotate>${T('새 링크로 바꾸기', 'Replace the links')}</button></details>` : ''}`, { onclose: () => { if (fresh === true) welcome(); } });
  const title = t.title;
  if ($('[data-e]', d)) $('[data-e]', d).onclick = () => shareText({ title, text: T(`${title}, 같이 짜자. 열고 이름만 적으면 돼.`, `${title}: let’s plan it together. Open and type your name.`), url: editLink() });
  $('[data-v]', d).onclick = () => shareText({ title, text: title, url: viewLink() });
  if ($('form', d)) $('form', d).onsubmit = e => { e.preventDefault(); const n = e.target.name.value.trim(); if (!n) return; M.add('member', { name: n }); d.shut(); toast(T(`${n} 추가했어요`, `${n} added`)); };
  if ($('[data-rotate]', d)) $('[data-rotate]', d).onclick = async e => { e.target.disabled = true; const l = await M.rotate(); gone.add(location.hash); history.replaceState({ view: 'home' }, '', l); held = false; d.shut(); paint(); setTimeout(() => share(true), 250); };
}
const demoOnly = () => toast(T('예시에서는 공유와 저장을 하지 않아요. 내 여행을 만들면 쓸 수 있어요.', 'The example is not shared or saved. Create your own trip to use this.'), { ms: 4200 });

const findItem = id => { for (const d of S.trip.days) { const it = d.items.find(i => i.id === id); if (it) return { it, d }; } return {}; };
function costNote(c) {
  if (!c) return '';
  return c.basis === 'seen' ? P.evidence(c) : T('어림한 값이에요. 예약 전에 확인하세요.', 'An estimate. Check before booking.');
}
function detail(id, from) {
  const { it, d: day } = findItem(id); if (!it) return;
  const stop = bookedStops(S.trip).get(id), code = stop ? V.codeChip(stop.refs, stop.booked) : '';
  const p = atHotel(it, day).place, d = sheet(html`<p class="sub">${fmtDate(day.date)} · ${it.time || T('시간 자유', 'Any time')}${it.end ? `–${it.end}` : ''}</p><h2 class="xl">${it.title}</h2>${it.note ? html`<p class="lead">${it.note}</p>` : ''}
    ${p?.name ? html`<div class="placebox">${icon('map')}<span><strong>${p.name}</strong>${it.move ? html`<small>${V.MOVES[it.move.mode]}${it.move.minutes ? ` ${V.mins(it.move.minutes)}` : ''}</small>` : ''}${it.closes ? html`<small>${T(`${it.closes}에 문을 닫아요`, `Shuts at ${it.closes}`)}</small>` : ''}</span></div><div class="duo"><a class="btn" href="${V.mapUrl(p)}" target="_blank" rel="noopener noreferrer">${icon('map')}${T('지도', 'Map')}</a><a class="btn main" href="${V.wayUrl(p)}" target="_blank" rel="noopener noreferrer">${icon('nav')}${T('길찾기', 'Directions')}</a></div>` : ''}
    ${code ? html`<div class="chips">${code}</div>` : ''}
    ${it.cost ? html`<div class="fact"><b>${V.costText(it.cost)}</b><span>${it.cost.for === 'group' ? T('일행 전체', 'for the group') : T('한 사람', 'per person')} · ${costNote(it.cost)}</span></div>` : ''}
    ${it.alt ? html`<div class="planb"><small>${icon('shuffle')}${it.alt.was ? T('원래 일정', 'Original stop') : T('플랜 B', 'Plan B')}</small><strong>${it.alt.title}</strong>${it.alt.note ? html`<p>${it.alt.note}</p>` : ''}${canEdit() ? html`<button class="btn sm" data-swap>${it.alt.was ? T('원래대로 바꾸기', 'Swap back') : T('이걸로 바꾸기', 'Use this instead')}</button>` : ''}</div>` : ''}
    ${safeUrl(it.link) ? html`<a class="btn" href="${it.link}" target="_blank" rel="noopener noreferrer">${icon('link')}${T('자세한 정보', 'More information')}</a>` : ''}
    ${canEdit() ? html`<div class="duo end"><button class="btn" data-edit>${icon('edit')}${T('고치기', 'Edit')}</button><button class="btn" data-rec>${icon('camera')}${T('기록 남기기', 'Add a record')}</button></div>` : ''}`, { from });
  const next = f => { d.close(); d.remove(); f(); };
  if ($('[data-keep]', d)) $('[data-keep]', d).onclick = e => { e.stopPropagation(); next(() => keep(stop.refs)); };
  if ($('[data-swap]', d)) $('[data-swap]', d).onclick = () => { d.shut(); swap(id); };
  if ($('[data-edit]', d)) { $('[data-edit]', d).onclick = () => next(() => editItem(it, day)); $('[data-rec]', d).onclick = () => next(() => record(S.trip.days.indexOf(day))); }
}
/** Plan B takes the stop's place at the same time; the stop waits where plan B was. */
function swap(id) {
  const { it } = findItem(id); if (!it?.alt || !canEdit()) return;
  const part = swapped(it), back = Object.fromEntries(Object.keys(part).map(k => [k, it[k]]));
  M.patch('item:' + id, part);
  toast(T(`‘${part.title}’으로 바꿨어요`, `Now “${part.title}”`), { action: T('되돌리기', 'Undo'), run: () => { if (findItem(id).it?.title === part.title) M.patch('item:' + id, back); } });
}
const CURS = () => [...new Set([S.trip.currency, ...Object.keys(S.trip.rates || {})])];
function editItem(it, day) {
  const isNew = !it, v = it || { type: 'sight' }, dayId = (day || S.trip.days[S.day]).id;
  const d = sheet(html`<h2>${isNew ? T('일정 추가', 'Add a stop') : T('일정 고치기', 'Edit')}</h2><form class="form">
    <label>${T('이름', 'What')}<input name="title" value="${v.title || ''}" required maxlength="120"></label>
    <div class="chips" role="radiogroup" aria-label="${T('종류', 'Type')}">${ITEM_TYPES.map(k => html`<label class="chip"><input type="radio" name="type" value="${k}" ${v.type === k ? html`checked` : ''}>${icon(V.TYPES[k][0])}${V.TYPES[k][1]}</label>`)}</div>
    <label>${T('날짜', 'Day')}<select name="day">${S.trip.days.map((x, i) => html`<option value="${x.id}" ${x.id === dayId ? html`selected` : ''}>${T(`${i + 1}일째`, `Day ${i + 1}`)} · ${fmtDate(x.date)}</option>`)}</select></label>
    <div class="two"><label>${T('시작', 'From')}<input type="time" name="time" value="${v.time || ''}"></label><label>${T('끝', 'To')}<input type="time" name="end" value="${v.end || ''}"></label></div>
    <div class="two"><label>${T('장소', 'Place')}<input name="place" value="${v.place?.name || ''}" maxlength="200"></label><label>${T('문 닫는 시각', 'Shuts at')}<input type="time" name="closes" value="${v.closes || ''}"></label></div>
    <div class="two"><label>${T('1인 비용', 'Cost each')}<input name="amount" inputmode="decimal" value="${v.cost?.for === 'group' ? '' : v.cost?.amount ?? ''}" placeholder="${v.cost?.for === 'group' ? V.costText(v.cost) : ''}"></label><label>${T('통화', 'Currency')}<select name="currency">${CURS().map(c => html`<option ${c === (v.cost?.currency || CURS().at(-1)) ? html`selected` : ''}>${c}</option>`)}</select></label></div>
    <label>${T('메모', 'Note')}<textarea name="note" rows="3" maxlength="2000">${v.note || ''}</textarea></label>
    <label>${T('플랜 B', 'Plan B')}<input name="alt" value="${v.alt?.title || ''}" maxlength="120"></label>
    <label>${T('링크', 'Link')}<input name="link" type="url" value="${v.link || ''}"></label>
    <p class="bad" hidden></p><button class="btn main big">${T('저장', 'Save')}</button>${isNew ? '' : html`<button type="button" class="btn quiet" data-del>${icon('trash')}${T('지우기', 'Delete')}</button>`}</form>`);
  $('form', d).onsubmit = e => {
    e.preventDefault();
    const f = e.target, amount = f.amount.value.trim().replace(/,/g, ''), bad = m => { $('.bad', d).textContent = m; $('.bad', d).hidden = false; };
    if (amount && !(+amount >= 0)) return bad(T('비용은 숫자로 적어 주세요', 'Cost must be a number'));
    if (f.link.value && !safeUrl(f.link.value)) return bad(T('링크는 http로 시작해야 해요', 'Links start with http'));
    const same = f.place.value.trim() === (v.place?.name || '');
    const part = { title: f.title.value.trim(), type: f.type.value, day: f.day.value, time: f.time.value || undefined, end: f.end.value || undefined, closes: f.closes.value || undefined, note: f.note.value.trim(), link: f.link.value.trim(),
      place: same ? v.place : f.place.value.trim() ? { name: f.place.value.trim() } : undefined, alt: f.alt.value.trim() ? { ...(v.alt?.title === f.alt.value.trim() ? v.alt : {}), title: f.alt.value.trim() } : undefined };
    // A price someone types is an estimate until its source is added again; an untouched one keeps its evidence.
    if (String(v.cost?.amount ?? '') === amount && v.cost?.currency === f.currency.value) part.cost = v.cost;
    else if (amount) part.cost = { amount: +amount, currency: f.currency.value, basis: 'estimate' };
    else if (v.cost?.for !== 'group') part.cost = undefined;
    if (part.day !== v.day) part.n = undefined;
    if (isNew) M.add('item', JSON.parse(JSON.stringify(part))); else M.patch('item:' + it.id, part, v);
    d.shut(); toast(T('저장했어요', 'Saved'));
  };
  if (!isNew) $('[data-del]', d).onclick = () => { const { id, _t, _who, ...old } = it; M.write('item:' + id, null); d.shut(); toast(T(`‘${it.title}’ 지웠어요`, `Deleted “${it.title}”`), { action: T('되돌리기', 'Undo'), run: () => M.write('item:' + id, old) }); };
}

/** Running late: choose from where and by how much, see every new time, then move the rest of the day at once. */
function late(dayIndex) {
  const dayId = S.trip.days[dayIndex]?.id, flip = new Set(); let by = 30, from = null, rows = [];
  const today_ = () => { const n = now(), day = S.trip.days.find(x => x.id === dayId); return day && phase() === 'during' && day.date === n.date ? n.hour : null; };
  const running = it => { const h = today_(); return h != null && !!it?.end && hourOf(it.time) <= h && V.until(it) > h; };
  const work = () => {
    const day = S.trip.days.find(x => x.id === dayId), timed = day?.items.filter(x => x.time) || [], h = today_();
    if (!timed.some(x => x.id === from)) from = (h == null ? timed[0] : timed.find(running) || timed.find(x => hourOf(x.time) > h))?.id;
    const booked = new Set([...bookedStops(S.trip)].filter(([, s]) => s.booked).map(([id]) => id));
    rows = from ? shiftDay(day, { from, by, booked, flip, going: running(timed.find(x => x.id === from)), next: S.trip.days[S.trip.days.indexOf(day) + 1] }) : [];
    return timed;
  };
  const WHY = { booked: T('예약한 시각 그대로', 'Booked, stays'), timetable: T('시각표대로', 'Runs to a timetable'), after: T('그대로', 'Stays'), chosen: T('그대로 두기로 함', 'You kept this'), going: T('지금 하는 중, 끝만 늦춰요', 'Under way, only the end moves') };
  const problems = r => [
    r.blocked && T('자정을 넘는데 다음 날 일정이 없어요. 그대로 두거나 덜 미뤄 주세요.', 'Past midnight, and there is no next day in the plan. Keep it or move less.'),
    r.over && !r.blocked && T('자정을 넘어서 다음 날로 옮겨요', 'Past midnight: moves to the next day'),
    r.late && T(`‘${r.late.after}’ 다음에 ${V.mins(r.late.minutes)} 모자라요`, `${V.mins(r.late.minutes)} short after “${r.late.after}”`),
    r.closes === 'shut' && T(`${r.it.closes}에 문을 닫아서 들어갈 수 없어요`, `Shut by then (${r.it.closes})`),
    r.closes === 'early' && T(`${r.it.closes}에 문을 닫아서 일찍 끝나요`, `Shuts at ${r.it.closes}, before you finish`)].filter(Boolean);
  const span = (a, b) => `${a}${b ? `–${b}` : ''}`;
  const body = () => {
    const timed = work(); if (!timed.length || !from) return html`<p>${T('남은 일정이 없어요', 'Nothing left to move')}</p>`;
    const other = S.cur.log.find(e => kindOf(e.k) === 'item' && e.who !== S.cur.me && Date.now() - e.t < 15 * 6e4 && e.before && e.after && e.before.time !== e.after.time && e.after.day === dayId), n = changesOf(rows).length;
    return html`${other ? html`<p class="hot">${T(`${V.nameOf(other.who)} 님이 방금 이 날의 시각을 바꿨어요. 아래는 바뀐 뒤의 시각이에요.`, `${V.nameOf(other.who)} just changed times on this day. What you see is after that change.`)}</p>` : ''}
      <label>${T('어디부터', 'From')}<select name="from">${timed.map(x => html`<option value="${x.id}" ${x.id === from ? html`selected` : ''}>${x.time} ${x.title}</option>`)}</select></label>
      <div class="chips" role="group" aria-label="${T('얼마나', 'By how much')}">${[10, 20, 30, 45, 60, 90, 120, 180].map(m => html`<button type="button" class="chip" data-by="${m}" aria-pressed="${String(m === by)}">${V.mins(m)}</button>`)}</div>
      <p>${T('시각이 정해진 일정과 그 뒤는 그대로 둬요. 누르면 바꿀 수 있어요.', 'Fixed times, and what comes after them, stay. Tap a stop to change that.')}</p>
      <ol class="shift">${rows.map(r => html`<li class="${r.held ? 'held' : r.why || ''}"><button type="button" data-flip="${r.it.id}" aria-pressed="${String(r.held)}" ${r.why === 'going' ? 'disabled' : ''}><span class="new"><b>${r.time}</b>${r.end ? html`<small>${r.end}</small>` : ''}</span><span><strong>${r.it.title}</strong><small>${r.why ? WHY[r.why] : T(`원래 ${span(r.it.time, r.it.end)}`, `was ${span(r.it.time, r.it.end)}`)}</small>${problems(r).map(p => html`<small class="hot">${p}</small>`)}</span>${icon(r.held ? 'lock' : 'clock')}</button></li>`)}</ol>
      <button type="button" class="btn main big" data-go-late ${!n || rows.some(r => r.blocked) ? 'disabled' : ''}>${n ? T(`${n}개 일정 옮기기`, `Move ${n} stop${n > 1 ? 's' : ''}`) : T('옮길 일정이 없어요', 'Nothing to move')}</button>`;
  };
  const d = sheet(html`<h2>${T('일정 미루기', 'Running late')}</h2><div id="list" class="form"></div>`);
  live(d, body);
  const again = () => { $('#list', d).innerHTML = body(); d.clean(); };
  d.addEventListener('change', e => { if (e.target.name === 'from') { from = e.target.value; flip.clear(); again(); } });
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-by],[data-flip],[data-go-late]'); if (!b) return;
    if (b.dataset.by) { by = +b.dataset.by; again(); $(`[data-by="${by}"]`, d).focus(); }
    else if (b.dataset.flip) { const id = b.dataset.flip; flip.has(id) ? flip.delete(id) : flip.add(id); again(); $(`[data-flip="${id}"]`, d)?.focus(); }
    else {
      const list = changesOf(rows); M.patchAll(list.map(c => ['item:' + c.id, c.part])); d.shut();
      toast(T(`${list.length}개 일정을 ${V.mins(by)} 미뤘어요`, `Moved ${list.length} by ${V.mins(by)}`), { action: T('되돌리기', 'Undo'), ms: 10000, run: () => {
        // A stop someone changed in the meantime is theirs; it stays as they left it.
        const same = list.filter(c => { const v = S.cur.records.get('item:' + c.id)?.v; return v && v.time === c.part.time && v.end === c.part.end && (!c.part.day || v.day === c.part.day); });
        M.patchAll(same.map(c => ['item:' + c.id, c.was]));
        toast(same.length === list.length ? T('되돌렸어요', 'Undone') : T(`${same.length}개를 되돌렸어요. 그 사이 바뀐 ${list.length - same.length}개는 그대로 뒀어요.`, `${same.length} undone. ${list.length - same.length} changed since, so left alone.`));
      } });
    }
  });
}

function record(dayIndex = 0, old) {
  const d0 = S.trip.days[dayIndex] || S.trip.days[0]; let photos = old?.photos ? [...old.photos] : [];
  const d = sheet(html`<h2>${old ? T('기록 고치기', 'Edit record') : T('기록 남기기', 'Add a record')}</h2><form class="form">
    <label class="drop"><input type="file" accept="image/*" multiple hidden><span id="thumbs"></span><span class="hint">${icon('image')}${T('사진 고르기', 'Choose photos')}</span></label>
    <label>${T('한 줄', 'One line')}<textarea name="text" rows="2" maxlength="300" placeholder="${T('오늘을 한 줄로 남긴다면', 'Today in one line')}">${old?.text || ''}</textarea></label>
    <label>${T('날짜', 'Day')}<select name="day">${S.trip.days.map((x, i) => html`<option value="${x.id}" ${x.id === (old?.day || d0?.id) ? html`selected` : ''}>${T(`${i + 1}일째`, `Day ${i + 1}`)} · ${fmtDate(x.date)}</option>`)}</select></label>
    <label class="check"><input type="checkbox" name="private" ${old?.private ? html`checked` : ''}>${T('일행만 보기 (보기 링크와 카드에서 빼기)', 'Only us (hidden from the view link and cards)')}</label>
    <p class="fine">${T('사진의 위치 정보는 지우고 저장해요.', 'Location data is removed from photos.')}</p><button class="btn main big">${T('남기기', 'Save')}</button>${old ? html`<button type="button" class="btn quiet" data-del>${icon('trash')}${T('지우기', 'Delete')}</button>` : ''}</form>`);
  const thumbs = async () => { const u = await Promise.all(photos.map(p => p._url || M.photoUrl(p))); $('#thumbs', d).innerHTML = html`${u.map((x, i) => html`<span class="thumb"><img src="${x || ''}" alt=""><button type="button" data-rm="${i}" aria-label="${T('빼기', 'Remove')}">${icon('x')}</button></span>`)}`; };
  thumbs();
  d.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { e.preventDefault(); photos.splice(+b.dataset.rm, 1); thumbs(); } });
  const save = $('.btn.main', d); let busy = 0;
  $('input[type=file]', d).onchange = async e => {
    busy++; save.disabled = true;
    if (e.target.files.length > 6 - photos.length) toast(T('사진은 한 기록에 6장까지 들어가요', 'Up to 6 photos fit in one record'));
    for (const f of [...e.target.files].slice(0, 6 - photos.length)) {
      try { const p = await M.preparePhoto(f); p._new = true; p._url = await M.photoUrl(p); photos.push(p); await thumbs(); } catch { toast(T('이 사진은 열 수 없어요. JPG나 PNG로 해 보세요.', 'Could not open that photo. Try a JPG or PNG.')); }
    }
    e.target.value = ''; if (!--busy) save.disabled = false;
  };
  $('form', d).onsubmit = e => {
    e.preventDefault(); const f = e.target, text = f.text.value.trim();
    if (!text && !photos.length) return toast(T('사진이나 한 줄 중 하나는 있어야 해요', 'Add a photo or a line'));
    const fresh = photos.filter(p => p._new), list = photos.map(({ _url, _new, ...p }) => p);
    const v = { day: f.day.value, text, photos: list, private: f.private.checked || undefined, by: old?.by || S.cur.me, at: old?.at || Date.now() };
    if (old) M.patch('journal:' + old.id, v, old); else M.add('journal', JSON.parse(JSON.stringify(v)));
    M.queuePhotos(fresh.map(({ _url, _new, ...p }) => p));
    d.shut(); toast(T('남겼어요', 'Saved'));
  };
  if (old) $('[data-del]', d).onclick = () => { const { id, _t, _who, ...v } = old; M.write('journal:' + id, null); d.shut(); toast(T('지웠어요', 'Deleted'), { action: T('되돌리기', 'Undo'), run: () => M.write('journal:' + id, v) }); };
}
function showRecord(id, from) {
  const j = S.trip.journal.find(x => x.id === id), i = S.trip.days.findIndex(d => d.id === j.day);
  const d = sheet(html`<div class="viewer">${(j.photos || []).map(p => html`<img data-photo="${p.id}" alt="" style="aspect-ratio:${+p.w || 4}/${+p.h || 5}">`)}</div><p class="lead">${j.text}</p><p class="sub">${V.face(j.by, 'xs')} ${V.nameOf(j.by)}${i < 0 ? '' : ` · ${T(`${i + 1}일째`, `Day ${i + 1}`)}`}</p>${canEdit() ? html`<button class="btn" data-edit>${icon('edit')}${T('고치기', 'Edit')}</button>` : ''}`, { from });
  fillPhotos(d);
  if ($('[data-edit]', d)) $('[data-edit]', d).onclick = () => { d.close(); d.remove(); record(Math.max(0, i), j); };
}

function spend(old) {
  const t = S.trip;
  if (!t.members.length) return share();
  const n = now(), date = old?.date || (n.date >= t.dates.start && n.date <= t.dates.end ? n.date : today()), who = old?.paidBy || S.cur.me || t.members[0].id, split = old?.split || t.members.map(m => m.id);
  const d = sheet(html`<h2>${old ? T('쓴 돈 고치기', 'Edit spending') : T('쓴 돈 적기', 'Add spending')}</h2><form class="form">
    <div class="amount"><input name="amount" inputmode="decimal" placeholder="0" value="${old?.amount ?? ''}" aria-label="${T('금액', 'Amount')}" required><select name="currency" aria-label="${T('통화', 'Currency')}">${CURS().reverse().map(c => html`<option ${c === old?.currency ? html`selected` : ''}>${c}</option>`)}</select></div>
    <label>${T('어디에', 'For')}<input name="title" value="${old?.title || ''}" maxlength="60" placeholder="${T('저녁', 'Dinner')}"></label>
    <fieldset><legend>${T('낸 사람', 'Paid by')}</legend><div class="chips">${t.members.map(m => html`<label class="chip"><input type="radio" name="paidBy" value="${m.id}" ${m.id === who ? html`checked` : ''}>${V.face(m.id, 'xs')}${m.name}</label>`)}</div></fieldset>
    <fieldset><legend>${T('나눌 사람', 'Split between')}</legend><div class="chips">${t.members.map(m => html`<label class="chip"><input type="checkbox" name="split" value="${m.id}" ${split.includes(m.id) ? html`checked` : ''}>${V.face(m.id, 'xs')}${m.name}</label>`)}</div></fieldset>
    <label>${T('날짜', 'Date')}<input type="date" name="date" value="${date}"></label>${old && t.receipts.some(r => r.id === old.id) ? html`<p>${T('예약 내역에 적은 돈이에요. 여기서 고치면 거기도 바뀌어요.', 'This is the payment kept with a booking. A change here shows there too.')}</p>` : ''}<p class="bad" hidden></p>
    <button class="btn main big">${T('저장', 'Save')}</button>${old ? html`<button type="button" class="btn quiet" data-del>${icon('trash')}${T('지우기', 'Delete')}</button>` : ''}</form>`);
  $('form', d).onsubmit = e => {
    e.preventDefault(); const f = e.target, amount = +f.amount.value.replace(/,/g, ''), to = $$('[name=split]:checked', f).map(x => x.value);
    const bad = m => { $('.bad', d).textContent = m; $('.bad', d).hidden = false; };
    if (!(amount > 0)) return bad(T('금액을 숫자로 적어 주세요', 'Enter an amount')); if (!to.length) return bad(T('나눌 사람을 골라 주세요', 'Choose who shares it'));
    const v = { amount, currency: f.currency.value, title: f.title.value.trim() || T('쓴 돈', 'Spending'), paidBy: f.paidBy.value, split: to, date: f.date.value };
    if (old) M.patch('expense:' + old.id, v, old); else M.add('expense', v);
    d.shut(); toast(T('저장했어요', 'Saved'));
  };
  if (old) $('[data-del]', d).onclick = () => { const { id, _t, _who, ...v } = old; M.write('expense:' + id, null); d.shut(); toast(T('지웠어요', 'Deleted'), { action: T('되돌리기', 'Undo'), run: () => M.write('expense:' + id, v) }); };
}

/** Draws `body` into the sheet now and again whenever the trip changes while it is open. */
function live(d, body) {
  const fill = () => { $('#list', d).innerHTML = body(); };
  fill(); lists.push({ d, fill });
}
function listSheet(kind, title, body, placeholder) {
  const d = sheet(html`<h2>${title}</h2><div id="list"></div>${canEdit() ? html`<form class="inline"><input name="t" maxlength="120" placeholder="${placeholder}" aria-label="${placeholder}"><button class="btn">${T('추가', 'Add')}</button></form>` : ''}`);
  live(d, body);
  if ($('form', d)) $('form', d).onsubmit = e => { e.preventDefault(); const v = e.target.t.value.trim(); if (!v) return; M.add(kind, { title: v }); e.target.reset(); d.clean(); };
}

// ---------- booking: leave for a site, come back, tick it off ----------
const part = ref => partOf(S.trip, ref);
/** Marks flights, stays and to-dos as booked or not, and keeps the to-do list and the cards saying the same thing. Returns how to take it back. */
function mark(list, on) {
  const was = new Map(), set = (ref, field, v) => { if (!was.has(ref)) was.set(ref, { [field]: part(ref)[field] }); M.patch(ref, { [field]: v }); };
  if (!canEdit()) return () => {};
  const all = new Set(list.filter(part));
  for (const r of [...all]) {
    const x = part(r);
    if (r.startsWith('booking:')) { const c = coveredBy(S.trip, x); if (c.sure) partsOf(c).forEach(p => all.add(refOf(p))); }
    else if (!on) for (const b of S.trip.bookings) if (b.done && (coveringOf(S.trip, x).includes(b) || (b.done === 'auto' && partsOf(coveredBy(S.trip, b)).includes(x)))) all.add('booking:' + b.id);
  }
  for (const r of all) r.startsWith('booking:') ? set(r, 'done', on || undefined) : set(r, 'booked', on ? bookedKey(part(r)) : undefined);
  if (on) for (const b of finished(S.trip)) set('booking:' + b.id, 'done', 'auto');
  return () => { for (const [ref, v] of was) if (part(ref)) M.patch(ref, v); };
}
const isDone = ref => { const x = part(ref); return !x || (ref.startsWith('booking:') ? !!x.done : stateOf(S.trip, x) === 'booked'); };
const away = { get: () => { try { return JSON.parse(sessionStorage.getItem('away')); } catch { return null; } }, set: v => { try { v ? sessionStorage.setItem('away', JSON.stringify(v)) : sessionStorage.removeItem('away'); } catch { /* private window */ } } };
document.addEventListener('click', e => { const a = e.target.closest('a[data-out]'); if (a && canEdit()) away.set(a.dataset.out ? { trip: S.cur.id, list: a.dataset.out.split(' '), at: Date.now() } : null); }, true);
/** Back from a booking site: one question, one tap. Kept in sessionStorage because phones drop the page while another app is open. */
function cameBack() {
  const a = away.get();
  if (!a || document.hidden || landing || !S.cur || !M.ready() || a.trip !== S.cur.id) return;
  if (Date.now() - a.at < 4000) return; // a glance, or the new tab still opening
  away.set(null);
  if (Date.now() - a.at > 6 * 3600e3 || a.list.every(isDone)) return;
  const x = part(a.list.find(part)), name = x.title || x.name || T(`${x.from} → ${x.to} 항공권`, `${x.from} → ${x.to} flights`);
  toast(T(`‘${name}’ 예약했나요?`, `Did you book “${name}”?`), { action: T('예약했어요', 'Yes'), ms: 15000, run: () => booked(a.list) });
}
/** Just booked: tick it off, and while the confirmation is still at hand offer to write down the code and what was paid. */
function booked(list) {
  const back = mark(list, true), b = list.length === 1 && list[0].startsWith('booking:') && part(list[0]), to = b ? targetsOf(S.trip, b) : [list];
  if (to.length === 1) keep(to[0], back);
  else { stays(null, b); toast(T('예약함으로 표시했어요', 'Marked as booked'), { action: T('되돌리기', 'Undo'), run: back }); }
}
/** The code, the money and a note for one booking. `back`: it was only just marked as booked, and this takes that back. */
function keep(refs, back) {
  if (!canEdit()) return;
  refs = refs.filter(part); if (!refs.length) return;
  const t = S.trip, r = receiptOf(t, refs), id = r?.id || receiptId(refs), paid = t.expenses.find(e => e.id === id), name = r ? receiptName(t, r) : nameOfRefs(t, refs);
  const todo = refs[0].startsWith('booking:') ? part(refs[0]) : null, stop = todo ? stopOf(t, todo) : null, dayId = r?.day || stop?.day.id, who = paid?.paidBy || S.cur.me || t.members[0]?.id, split = paid?.split || t.members.map(m => m.id);
  let saved = false;
  const d = sheet(html`<h2>${back ? T('예약했어요! 번호도 적어 둘까요?', 'Booked! Keep the code here too?') : name}</h2><p>${T('적어 두면 필요한 날 홈에 떠요. 보기만 하는 링크로는 보이지 않아요.', 'It shows up on the home screen the day you need it. The view link never shows it.')}</p><form class="form">
    <label>${T('예약번호', 'Booking code')}<input name="code" value="${r?.code || ''}" maxlength="200" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
    ${t.members.length ? html`<div><label for="paid">${T('낸 돈 (전부 합쳐서)', 'Paid (in total)')}</label><div class="amount mid"><input id="paid" name="amount" inputmode="decimal" value="${paid?.amount ?? ''}"><select name="currency" aria-label="${T('통화', 'Currency')}">${CURS().map(c => html`<option ${c === (paid?.currency || t.currency) ? html`selected` : ''}>${c}</option>`)}</select></div></div>
    <div class="form" id="who"><label class="check" id="same" hidden><input type="checkbox" name="same" checked><span></span></label>
      <fieldset><legend>${T('낸 사람', 'Paid by')}</legend><div class="chips">${t.members.map(m => html`<label class="chip"><input type="radio" name="paidBy" value="${m.id}" ${m.id === who ? html`checked` : ''}>${V.face(m.id, 'xs')}${m.name}</label>`)}</div></fieldset>
      <fieldset><legend>${T('나눌 사람', 'Split between')}</legend><div class="chips">${t.members.map(m => html`<label class="chip"><input type="checkbox" name="split" value="${m.id}" ${split.includes(m.id) ? html`checked` : ''}>${V.face(m.id, 'xs')}${m.name}</label>`)}</div></fieldset></div>` : ''}
    ${todo ? html`<label>${T('쓰는 날', 'Needed on')}<select name="day"><option value="">${T('정하지 않음', 'Not set')}</option>${t.days.map((x, i) => html`<option value="${x.id}" ${x.id === dayId ? html`selected` : ''}>${T(`${i + 1}일째`, `Day ${i + 1}`)} · ${fmtDate(x.date)}</option>`)}</select></label>` : ''}
    <label>${T('메모', 'Note')}<textarea name="note" rows="2" maxlength="2000" placeholder="${T('터미널, 좌석, 체크인 방법', 'Terminal, seats, how to check in')}">${r?.note || ''}</textarea></label>
    <p class="bad" hidden></p><button class="btn main big">${T('저장', 'Save')}</button>${back ? html`<button type="button" class="btn quiet" data-close>${T('나중에 적기', 'Later')}</button>` : html`<button type="button" class="btn quiet" data-cancel>${T('예약 취소했어요', 'I cancelled this booking')}</button>`}</form>`,
  { onclose: () => { if (back && !saved) toast(T('예약함으로 표시했어요', 'Marked as booked'), { action: T('되돌리기', 'Undo'), run: back }); } });
  const f = $('form', d), amount = () => +(f.amount?.value || '').trim().replace(/,/g, '');
  // The same money may already be in the spending list, typed in by hand. It must not count twice.
  const twin = () => (paid ? null : S.trip.expenses.find(e => e.amount === amount() && e.currency === f.currency.value && !S.trip.receipts.some(x => x.id === e.id)));
  const look = () => { if (!f.amount) return; $('#who', d).hidden = !(amount() > 0); const x = amount() > 0 && twin(); $('#same', d).hidden = !x; if (x) $('#same span', d).textContent = T(`쓴 돈에 이미 있는 ‘${x.title}’과 같은 돈이에요 (한 번만 계산)`, `Same money as “${x.title}” in the spending list (count it once)`); };
  look(); f.addEventListener('input', look);
  f.onsubmit = e => {
    e.preventDefault();
    const bad = m => { $('.bad', d).textContent = m; $('.bad', d).hidden = false; }, v = amount(), to = $$('[name=split]:checked', f).map(x => x.value);
    if (!(v >= 0)) return bad(T('금액을 숫자로 적어 주세요', 'Enter an amount'));
    if (v > 0 && !to.length) return bad(T('나눌 사람을 골라 주세요', 'Choose who shares it'));
    const code = f.code.value.trim(), note = f.note.value.trim(), day = !f.day || f.day.value === (stop?.day.id || '') ? undefined : f.day.value;
    saved = true;
    if (!r && !code && !note && !day && !v) return d.shut();
    M.patch('receipt:' + id, { for: refs, name, code, note, day, private: true }, r || {});
    if (v > 0) {
      const old = !$('#same', d).hidden && f.same.checked && twin();
      M.patch('expense:' + id, { amount: v, currency: f.currency.value, title: paid?.title || name, paidBy: f.paidBy.value, split: to, date: paid?.date || (old && old.date) || today() }, paid || {});
      if (old) M.write('expense:' + old.id, null);
    } else if (paid) M.write('expense:' + id, null);
    if (!S.cur.demo) M.DB.persist();
    d.shut(); toast(T('저장했어요', 'Saved'));
  };
  if ($('[data-cancel]', d)) $('[data-cancel]', d).onclick = () => {
    const c = cancel(refs);
    d.shut(); toast(c.paid ? T('예약 표시와 낸 돈을 지웠어요', 'Booking and payment removed') : T('예약 표시를 지웠어요', 'No longer marked as booked'), { action: T('되돌리기', 'Undo'), run: c.back });
  };
}
/** Takes away the mark, the details and the payment of a booking. `back` restores all three. */
function cancel(refs) {
  const id = receiptOf(S.trip, refs)?.id || receiptId(refs), keys = ['receipt:' + id, 'expense:' + id], was = keys.map(k => S.cur.records.get(k)?.v), again = mark(refs, false);
  keys.forEach((k, i) => { if (was[i]) M.write(k, null); });
  return { paid: !!was[1], back: () => { again(); keys.forEach((k, i) => { if (was[i]) M.write(k, was[i]); }); } };
}

// ---------- choosing where to sleep ----------
const stayOf = id => part('stay:' + id);
/** Compare, vote and choose. The list follows what friends do while it is open. */
function choose(id) {
  if (!stayOf(id)) return;
  const d = sheet(html`<h2>${T('어디서 잘까요?', 'Where to sleep?')}</h2><div id="list" class="choose"></div>`);
  live(d, () => { const s = stayOf(id); return s?.options ? chooser(s) : T('이 숙소는 계획에서 빠졌어요.', 'This stay is no longer in the plan.'); });
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-pick],[data-tobook],[data-editbed]'); if (!b) return;
    if (b.dataset.pick) pick(id, b.dataset.pick);
    else if (b.dataset.editbed) candidate(id, b.dataset.editbed);
    else { d.close(); d.remove(); $$('dialog[open]').forEach(x => { x.close(); x.remove(); }); stays(id); }
  });
}
function pick(id, bedId) {
  const s = stayOf(id), to = s?.options?.find(o => o.id === bedId), refs = ['stay:' + id]; if (!to || !canEdit() || s.pick === bedId) return;
  const old = { pick: s.pick, name: s.name, planned: s.planned }, before = estimate(S.trip, V.people()).total;
  const change = undo => {
    // The first choice is remembered as the one the days were planned around, until someone says the times are right.
    const from = s.planned || s.pick; M.patch(refs[0], { pick: to.id, name: to.name, planned: from === to.id ? undefined : from });
    const more = estimate(S.trip, V.people()).total - before, known = s.cost && to.cost && Math.abs(more) >= 1;
    toast(T(`‘${to.name}’${ro(to.name)} 정했어요${known ? `. 1인 ${signed(more)}` : ''}`, `Now “${to.name}”${known ? `, ${signed(more)} each` : ''}`), { action: T('되돌리기', 'Undo'), run: () => {
      if (stayOf(id)?.pick !== to.id) return toast(T('그 사이 다른 숙소로 바뀌어서 그대로 뒀어요', 'Someone has chosen another place since, so nothing was undone'));
      M.patch(refs[0], old); undo?.();
    } });
  };
  if (!receiptOf(S.trip, refs) && stateOf(S.trip, s) === 'open') return change();
  const r = receiptOf(S.trip, refs), name = r ? receiptName(S.trip, r) : s.name;
  // Going back to the very place that is booked needs no question.
  if (r && name === to.name) return change();
  const d = sheet(html`<h2>${T(`‘${name}’ 예약을 취소했나요?`, `Did you cancel “${name}”?`)}</h2><p>${T('이미 예약한 숙소예요. 예약 사이트에서 먼저 취소하고, 취소 수수료가 있는지도 확인하세요. 바꾸면 여기 적어 둔 예약번호와 낸 돈은 지워져요.', 'It is marked as booked. Cancel it on the booking site first and check for a fee. Switching removes the code and the payment kept here.')}</p>
    <button class="btn main big" data-yes>${T('취소했어요, 바꿀게요', 'Cancelled, switch now')}</button><button class="btn quiet" data-close>${T('그대로 둘게요', 'Keep it')}</button>`);
  $('[data-yes]', d).onclick = () => { const c = cancel(refs); d.shut(); change(c.back); };
}
/** A place someone found themselves, or a correction to a candidate. Works on a stay that had no candidates before, too. */
function candidate(id, bedId) {
  const s = stayOf(id), o = bedId && s?.options?.find(x => x.id === bedId); if (!s || !canEdit()) return;
  const group = o?.cost?.for === 'group';
  const d = sheet(html`<h2>${o ? T('후보 고치기', 'Edit this place') : T('다른 후보 넣기', 'Add another place')}</h2>${o ? '' : html`<p>${T('마음에 드는 숙소를 찾았다면 넣어 주세요. 같이 비교하고 투표할 수 있어요.', 'Found one you like? Add it, and everyone can compare and vote.')}</p>`}<form class="form">
    <label>${T('이름', 'Name')}<input name="name" value="${o?.name || ''}" required maxlength="120"></label>
    <label>${T('링크', 'Link')}<input name="link" type="url" value="${o?.link || ''}" placeholder="https://"></label>
    <div class="two"><label>${group ? T('전체 숙박, 모두 합쳐', 'Whole stay, everyone') : T('전체 숙박, 1인 가격', 'Whole stay, each')}<input name="amount" inputmode="decimal" value="${o?.cost?.amount ?? ''}"></label><label>${T('통화', 'Currency')}<select name="currency">${CURS().map(c => html`<option ${c === (o?.cost?.currency || S.trip.currency) ? html`selected` : ''}>${c}</option>`)}</select></label></div>
    <label>${T('한 줄 소개', 'In one line')}<textarea name="why" rows="2" maxlength="300" placeholder="${T('온천이 있고 역에서 가까워요', 'Has a bath, close to the station')}">${o?.why || ''}</textarea></label>
    <p class="bad" hidden></p><button class="btn main big">${T('저장', 'Save')}</button>${o && o.id !== s.pick ? html`<button type="button" class="btn quiet" data-del>${icon('trash')}${T('후보에서 빼기', 'Remove from the list')}</button>` : ''}</form>`);
  $('form', d).onsubmit = e => {
    e.preventDefault();
    const f = e.target, v = k => f[k].value.trim(), amount = v('amount').replace(/,/g, ''), bad = m => { $('.bad', d).textContent = m; $('.bad', d).hidden = false; }, live_ = stayOf(id);
    if (!v('name')) return bad(T('이름을 적어 주세요', 'Enter a name'));
    if (amount && !(+amount >= 0)) return bad(T('가격은 숫자로 적어 주세요', 'The price must be a number'));
    if (v('link') && !safeUrl(v('link'))) return bad(T('링크는 http로 시작해야 해요', 'Links start with http'));
    if (!live_) return d.shut();
    if ((live_.options || [live_]).some(x => x.name === v('name') && x.id !== o?.id)) return bad(T('같은 이름의 후보가 이미 있어요', 'There is already a place with this name'));
    const part_ = { name: v('name'), link: v('link') || undefined, why: v('why') || undefined };
    // A price someone types is an estimate; an untouched one keeps its evidence.
    if (String(o?.cost?.amount ?? '') === amount && (!amount || o.cost.currency === f.currency.value)) part_.cost = o?.cost;
    else part_.cost = amount ? { amount: +amount, currency: f.currency.value, basis: 'estimate', ...(group ? { for: 'group' } : {}) } : undefined;
    if (o) {
      // A place someone typed in is only known by its name, so the map link follows a corrected name.
      if (o.place && o.place.lat == null && o.place.name === o.name) part_.place = { ...o.place, name: part_.name };
      M.patch('bed:' + o.id, part_, o); if (live_.pick === o.id && o.name !== part_.name) M.patch('stay:' + id, { name: part_.name });
    } else {
      const list = [], n = live_.options?.length || 1;
      if (!live_.options) {
        // Its first candidate is the place it already has. The id is the same on every device, so two people doing this at once agree.
        const first = `${id}-1`, own = Object.fromEntries(BED.filter(k => live_[k] !== undefined).map(k => [k, live_[k]])), gone = Object.fromEntries(BED.filter(k => k !== 'name').map(k => [k, undefined]));
        list.push(['bed:' + first, { ...own, stay: id, n: 0 }], ['stay:' + id, { ...gone, pick: first, booked: live_.booked && live_.booked === bookedKey(live_) ? bookedKey({ ...live_, pick: first }) : live_.booked }]);
      }
      list.push(['bed:' + M.newId(), JSON.parse(JSON.stringify({ ...part_, place: { name: part_.name }, stay: id, n }))]);
      M.patchAll(list);
    }
    d.shut(); toast(o ? T('저장했어요', 'Saved') : T('후보에 넣었어요', 'Added to the list'));
    if (!o && !$$('dialog[open]').some(x => $('.choose', x))) choose(id);
  };
  if ($('[data-del]', d)) $('[data-del]', d).onclick = () => {
    if (stayOf(id)?.pick === o.id) return toast(T('방금 이 숙소로 정해졌어요. 다른 곳을 먼저 골라 주세요.', 'This was just chosen. Choose another place first.'));
    const was = S.cur.records.get('bed:' + o.id)?.v; M.write('bed:' + o.id, null); d.shut(); toast(T(`‘${o.name}’ 뺐어요`, `Removed “${o.name}”`), { action: T('되돌리기', 'Undo'), run: () => M.write('bed:' + o.id, was) });
  };
}
/** Hands the change of place to the AI, already put into words. */
function refit(id) {
  const s = stayOf(id); if (!s) return;
  $$('dialog[open]').forEach(d => { d.close(); d.remove(); });
  askAi(T(`${fmtRange(s.checkin, s.checkout)} 숙소를 ‘${s.name}’${ro(s.name)} 바꿨어. ${s.place?.lat == null ? '이 숙소의 위치를 찾아 넣고, ' : ''}이 숙소에 맞게 아침 첫 이동, 돌아오는 길, 체크인과 체크아웃 날의 이동과 시각을 고쳐 줘.`, `We now stay at “${s.name}” (${fmtRange(s.checkin, s.checkout)}). ${s.place?.lat == null ? 'Find its location and add it. ' : ''}Adjust the first trip of each day, the way back, and the travel on check-in and check-out days to this place.`));
}
function showReceipt(id) {
  const find = () => S.trip.receipts.find(x => x.id === id), r = find(); if (!r) return;
  const d = sheet(html`<div id="list" class="deals"></div>`);
  live(d, () => { const x = find(); return x ? V.receiptBody(x) : T('이 예약 내역은 지워졌어요.', 'These details were removed.'); });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-copy]')) return copy(find().code);
    if (!e.target.closest('[data-edit]')) return;
    const x = find(); d.close(); d.remove();
    x.for.some(part) ? keep(x.for) : dropped(x);
  });
}
/** Its flight, stay or to-do is gone from the plan, so there is nothing left to edit but the details themselves. */
function dropped(r) {
  const d = sheet(html`<h2>${r.name || T('예약', 'Booking')}</h2><p>${T('이 예약이 있던 일정이나 숙소는 계획에서 빠졌어요. 예약을 취소했다면 내역을 지우세요. 낸 돈은 쓴 돈에 남아요.', 'The stop or stay this was for is no longer in the plan. If you cancelled it, remove the details. The payment stays in the spending list.')}</p><button class="btn" data-del>${icon('trash')}${T('내역 지우기', 'Remove the details')}</button>`);
  $('[data-del]', d).onclick = () => { const v = S.cur.records.get('receipt:' + r.id)?.v; M.write('receipt:' + r.id, null); d.shut(); toast(T('지웠어요', 'Deleted'), { action: T('되돌리기', 'Undo'), run: () => M.write('receipt:' + r.id, v) }); };
}
document.addEventListener('visibilitychange', () => setTimeout(cameBack, 400));
const tick = k => { const v = S.cur.records.get(k)?.v; if (!v || !canEdit()) return; if (k.startsWith('booking:')) tickBooking(k, !v.done); else M.patch(k, { done: v.done ? undefined : true }); };
/** A tick is quick: the to-do then offers to add the code by itself. Unticking something with a code or a payment asks first. */
function tickBooking(k, on) {
  const to = targetsOf(S.trip, part(k));
  if (on || !to.some(x => receiptOf(S.trip, x))) { const back = mark([k], on); if (on) toast(T('예약함으로 표시했어요', 'Marked as booked'), to.length === 1 && !receiptOf(S.trip, to[0]) ? { action: T('예약번호 적기', 'Add the code'), run: () => keep(to[0], back) } : { action: T('되돌리기', 'Undo'), run: back }); }
  else if (to.length === 1) keep(to[0]); else stays(null, part(k));
}
const bookings = () => listSheet('booking', T('예약', 'Bookings'), () => html`<ul class="todo">${S.trip.bookings.map(b => V.bookingRow(b))}</ul>${V.otherReceipts()}`, T('예약할 것 추가', 'Add a booking'));
const packing = () => listSheet('pack', T('준비물', 'Packing'), () => html`<ul class="todo">${S.trip.packing.map(p => html`<li class="${p.done ? 'done' : ''}"><button class="tick" data-act="tick" data-k="pack:${p.id}" aria-pressed="${String(!!p.done)}" aria-label="${p.title}" ${canEdit() ? '' : 'disabled'}>${p.done ? icon('check') : ''}</button><div><strong>${p.title}</strong></div></li>`)}</ul>`, T('챙길 것 추가', 'Add something'));
function phrases() {
  const d = sheet(html`<h2>${T('보여 주는 한마디', 'Phrases to show')}</h2><p>${T('누르면 크게 보여요.', 'Tap to make it big.')}</p><ul class="says">${S.trip.phrases.map((p, i) => html`<li><button data-say="${i}"><strong>${p.local}</strong><span>${p.meaning}</span>${p.say ? html`<small>${p.say}</small>` : ''}</button></li>`)}</ul>`);
  d.addEventListener('click', e => { const b = e.target.closest('[data-say]'); if (!b) return; const p = S.trip.phrases[b.dataset.say]; const x = sheet(html`<p class="shout">${p.local}</p><p class="lead">${p.meaning}</p>`, { from: b }); x.classList.add('loud'); });
}
/** Flights and stays: all of them, one stay, or what one to-do stands for. */
function stays(id, todo) {
  const only = todo && new Set(partsOf(coveredBy(S.trip, todo)).map(refOf));
  const body = () => {
    const t = S.trip, show = x => !only || only.has(refOf(x));
    return html`${P.priceBar(id ? 'stay:' + id : todo ? 'booking:' + todo.id : '')}${id ? '' : tickets(t).filter(k => k.some(l => l.parts.some(show))).map(k => V.ticketCard(k))}${t.stays.filter(s => (id ? s.id === id : show(s))).map(s => V.stayCard(s, !!id))}`;
  };
  const d = sheet(html`<h2>${id ? part('stay:' + id).name : todo ? todo.title : T('항공과 숙소', 'Flights and stays')}</h2><div id="list" class="deals"></div><p class="fine">${T('인원은 모두 어른으로 찾아요. 가격과 조건은 예약 사이트에서 확인하세요.', 'Everyone is searched as an adult. Check price and terms on the booking site.')}</p>`);
  live(d, body);
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-book],[data-change],[data-sites]'); if (!b) return;
    if (b.dataset.sites) return where(b.dataset.sites);
    if (b.dataset.change) return changePart(b.dataset.change);
    const list = b.dataset.book.split(' '), on = b.getAttribute('aria-pressed') !== 'true';
    if (receiptOf(S.trip, list)) { if (on) mark(list, true); return keep(list); }
    if (on) return booked(list);
    toast(T('예약 표시를 지웠어요', 'No longer marked as booked'), { action: T('되돌리기', 'Undo'), run: mark(list, false) });
  });
}
/** All booking sites for one ticket or stay. The one picked here gets a button of its own next time. */
function where(ref) {
  const d = sheet(html`<h2>${T('어디서 찾을까요?', 'Where to look?')}</h2><div class="sites">${V.siteList(ref)}</div>`);
  d.addEventListener('click', e => {
    const a = e.target.closest('[data-site]'); if (!a) return;
    V.usual.set(...a.dataset.site.split(':')); lists.forEach(l => l.fill()); setTimeout(d.shut, 300);
  });
}
/** Dates of a flight or a stay. The search buttons follow what is saved here. */
function changePart(ref) {
  const x = part(ref), bed = ref.startsWith('stay:'); if (!x) return;
  const d = sheet(html`<h2>${bed ? T('숙소 고치기', 'Edit stay') : T('항공편 고치기', 'Edit flight')}</h2><form class="form">
    ${bed ? html`${x.options ? '' : html`<label>${T('이름', 'Name')}<input name="name" value="${x.name}" required maxlength="120"></label>`}<div class="two"><label>${T('체크인', 'Check-in')}<input type="date" name="checkin" value="${x.checkin}" required></label><label>${T('체크아웃', 'Check-out')}<input type="date" name="checkout" value="${x.checkout}" required></label></div>`
    : html`<div class="two"><label>${T('출발 공항', 'From')}<input name="from" value="${x.from}" required maxlength="60"></label><label>${T('도착 공항', 'To')}<input name="to" value="${x.to}" required maxlength="60"></label></div><p>${T('ICN처럼 공항 코드로 적으면 검색이 정확해요.', 'Airport codes such as ICN search best.')}</p><div class="two"><label>${T('날짜', 'Date')}<input type="date" name="date" value="${x.date || ''}"></label><label>${T('시각', 'Time')}<input type="time" name="time" value="${x.time || ''}"></label></div>`}
    ${x.options ? html`<p>${T('이름, 링크, 가격은 숙소 후보에서 고쳐요. 날짜를 바꾸면 가격도 달라질 수 있어요.', 'Name, link and price are edited in the list of places. New dates may change the price.')}</p>` : html`<label>${T('링크', 'Link')}<input name="link" type="url" value="${x.link || ''}"></label>`}<p class="bad" hidden></p><button class="btn main big">${T('저장', 'Save')}</button></form>`);
  $('form', d).onsubmit = e => {
    e.preventDefault();
    const f = e.target, v = Object.fromEntries((bed ? (x.options ? ['checkin', 'checkout'] : ['name', 'checkin', 'checkout', 'link']) : ['from', 'to', 'date', 'time', 'link']).map(k => [k, f[k].value.trim() || undefined])), bad = m => { $('.bad', d).textContent = m; $('.bad', d).hidden = false; };
    if (v.link && !safeUrl(v.link)) return bad(T('링크는 http로 시작해야 해요', 'Links start with http'));
    if (bed ? !x.options && !v.name : !v.from || !v.to) return bad(T('빈칸을 채워 주세요', 'Fill in the empty box'));
    if (bed && v.checkout <= v.checkin) return bad(T('체크아웃은 체크인보다 뒤여야 해요', 'Check-out must be after check-in'));
    const same = bed ? v.checkin === x.checkin && v.checkout === x.checkout : ['from', 'to', 'date'].every(k => v[k] === x[k]), whole = bed ? [] : (tickets(S.trip).find(t => t.some(l => l.parts.includes(x))) || []).flatMap(l => l.parts);
    // A price belongs to its dates. For new ones it is only a hint, for every candidate and for the whole ticket.
    const hold = same ? [] : bed ? (x.options ? x.options.map(o => ['bed:' + o.id, o]) : [[ref, x]]) : whole.map(f => ['flight:' + f.id, f]);
    M.patch(ref, v, x);
    const stale = hold.filter(([, o]) => o.cost?.basis === 'seen'); M.patchAll(stale.map(([k, o]) => [k, { cost: forOtherDates(o.cost) }]));
    d.shut(); toast(stale.length ? T('저장했어요. 가격은 바꾸기 전 날짜의 값이에요.', 'Saved. The price is still for the old dates.') : T('저장했어요', 'Saved'), stale.length ? { action: T('가격 다시 확인', 'Check again'), run: () => askPrices(bed ? ref : '') } : {});
  };
}

// ---------- checking prices again ----------
/** What is checked, the AI to send it to, and the place to bring the answer back to: all in one sheet. */
async function askPrices(scope = '') {
  const list = P.inScope(scope); if (!list.length || !canEdit()) return;
  const wait = P.pending.get(), o = P.opts(), tag = S.cur.demo ? 'demo' : await M.tagOf(S.cur.id);
  const text = priceRequest(S.trip, list, { people: o.people, lang, tag, guide: `${BASE}llms.txt`, raw: 'https://raw.githubusercontent.com/Hangi-n42/samesky/main/llms.txt' });
  const back = html`<div class="sharebox"><strong>${T('AI의 답이 왔나요?', 'Has your AI answered?')}</strong><p>${T('답에 버튼이 있으면 그것만 누르세요. 글로만 답했다면 복사한 뒤 아래를 누르세요.', 'If the answer has a button, just press it. If it is only text, copy it and press this.')}</p><button class="btn big" data-paste>${icon('paste')}${T('복사한 답 넣기', 'Add what I copied')}</button></div>`;
  const ask = html`<p>${T('AI가 예약 사이트에서 지금 가격을 보고 와요. 일정, 투표, 예약 내역은 바뀌지 않아요.', 'Your AI reads today’s prices on booking sites. Days, votes and bookings do not change.')}</p>
    <ul class="asklist">${list.map(p => html`<li>${icon(p.stay ? 'stay' : 'flight')}<span><strong>${P.titleOf(p)}</strong><small>${P.whenOf(p)}</small></span></li>`)}</ul>
    ${S.cur.demo ? html`<p>${T('지어낸 여행이라 AI에게 보내지 않아요. 답이 오면 어떻게 되는지 볼 수 있어요.', 'This trip is made up, so nothing is sent. You can see what happens when an answer arrives.')}</p><button class="btn main big" data-try>${T('예시 답 받아 보기', 'Try an example answer')}</button>` : aiButtons(text)}`;
  const d = sheet(html`<h2>${T('가격 다시 확인', 'Check prices again')}</h2>${S.cur.demo ? ask : wait ? html`${back}<h3>${T('다시 부탁하기', 'Ask again')}</h3>${ask}` : html`${ask}${back}`}`);
  if (S.cur.demo) { $('[data-try]', d).onclick = () => { d.close(); d.remove(); takePrices(exampleAnswer(list, o)); }; return; }
  onSent(d, text, () => { P.pending.set(list.map(p => p.id)); redraw(); });
  $('[data-paste]', d).onclick = () => { d.close(); d.remove(); fromClipboard(true); };
}
/** Draws the page and open lists again after something that is not part of the trip has changed. */
const redraw = () => { lists.forEach(l => l.d.isConnected && l.fill()); if (S.trip && !landing) { const y = scrollY; paint(); scrollTo(0, y); } };
/** For the example trip only: one price down, one up, one that could not be read. */
function exampleAnswer(list, o) {
  return { prices: list.map((p, i) => (i === list.length - 1 && i ? { id: p.id, failed: T('예시: 이 날짜에는 방이 보이지 않았어요', 'Example: no room shown for these dates') }
    : { id: p.id, amount: Math.round((p.x.cost?.amount || 100) * (i % 2 ? 1.06 : 0.97)), currency: p.x.cost?.currency || S.trip.currency, for: p.x.cost?.for, source: p.stay ? 'https://www.booking.com/' : 'https://www.kayak.com/', checked: o.today, same: true })) };
}
/** New prices have arrived, by the AI's button or by pasting. Finds the trip they are for, shows them, and changes nothing before a press. */
async function takePrices(answer) {
  if (answer.prices.some(p => p?.checked === 'YYYY-MM-DD')) { if (landing && !$('.ask')) await start(); return toast(T('복사된 건 AI에게 보낼 말이에요. AI가 준 답을 복사해 오세요.', 'That is the request, not the answer. Copy what your AI replied.'), { ms: 5000 }); }
  const read = () => readAnswer(S.trip, answer, { ...P.opts(), asked: P.pending.get()?.ids });
  if (landing || !S.trip || !M.ready() || (!read().length && answer.trip && !S.cur.demo && await M.tagOf(S.cur.id) !== answer.trip)) {
    const t = typeof answer.trip === 'string' && await M.tripByTag(answer.trip);
    if (!t) return strayPrices(answer);
    $$('dialog[open]').forEach(d => { d.close(); d.remove(); });
    await openSaved(t.id);
    if (!S.trip || !M.ready()) return;
  }
  if (!canEdit()) return toast(T('보기 전용 링크라서 가격을 바꿀 수 없어요', 'This is a view link, so prices cannot be changed'));
  const rows = read(), off = new Set(rows.filter(r => r.odd).map(r => r.ref));
  if (!rows.length) return toast(T('이 여행의 항공권이나 숙소와 맞는 가격이 없어요', 'None of these prices belong to this trip'), { ms: 5000 });
  const d = sheet(html`<h2>${T('새 가격이 왔어요', 'New prices are here')}</h2><p>${T('가격만 바뀌고 일정, 투표, 예약 내역은 그대로예요.', 'Only prices change. Days, votes and bookings stay.')}</p><div id="list"></div>`);
  const jobs = () => read().map(r => ({ r, part: off.has(r.ref) ? null : writeOf(r, P.opts()) })).filter(x => x.part);
  live(d, () => {
    const now_ = read(), todo = jobs(), n = todo.filter(x => x.r.status === 'new').length;
    return html`${P.answerRows(now_, off)}${todo.length ? html`<button class="btn main big" data-apply>${n ? T(`가격 ${n}개 바꾸기`, `Update ${n} price${n > 1 ? 's' : ''}`) : T('확인 못 함으로 표시하기', 'Mark as not confirmed')}</button>` : html`<button class="btn main big" data-close>${T('확인했어요', 'Got it')}</button>`}`;
  });
  d.addEventListener('change', e => { const ref = e.target.dataset.row; if (!ref) return; e.target.checked ? off.delete(ref) : off.add(ref); lists.find(l => l.d === d)?.fill(); d.clean(); $(`[data-row="${ref}"]`, d)?.focus(); });
  d.addEventListener('click', e => {
    if (!e.target.closest('[data-apply]')) return;
    const before = estimate(S.trip, V.people()).total, todo = jobs(), done = todo.map(({ r, part }) => { const was = S.cur.records.get(r.ref)?.v || {}; return [r.ref, part, Object.fromEntries(Object.keys(part).map(k => [k, was[k]]))]; }), n = todo.filter(x => x.r.status === 'new').length, ids = P.pending.get()?.ids;
    P.pending.set(null); M.patchAll(done);
    const by = estimate(S.trip, V.people()).total - before;
    d.close(); d.remove();
    if (!$$('dialog[open]').length) stays();
    toast(n ? T(`가격 ${n}개를 바꿨어요${Math.abs(by) >= 1 ? `. 예상 비용 1인 ${signed(by)}` : ''}`, `${n} price${n > 1 ? 's' : ''} updated${Math.abs(by) >= 1 ? `, ${signed(by)} each in total` : ''}`) : T('확인 못 함으로 표시했어요. 예전 가격은 그대로예요.', 'Marked as not confirmed. The earlier prices stay.'), { action: T('되돌리기', 'Undo'), ms: 10000, run: () => { M.unpatch(done); if (ids) P.pending.set(ids); redraw(); } });
  });
}
/** The AI opened another browser than the one that holds the trip. Nothing is lost: the prices can be carried over by hand. */
async function strayPrices(answer) {
  if (landing) await start();
  const d = sheet(html`<h2>${T('새 가격이 왔는데, 이 브라우저에는 그 여행이 없어요', 'New prices, but the trip is not in this browser')}</h2><p>${T('여행은 다른 브라우저에 있어요. 가격을 복사한 뒤, 여행이 열리는 브라우저에서 ‘가격 다시 확인’의 ‘복사한 답 넣기’를 누르세요.', 'The trip lives in another browser. Copy the prices, open the trip where you usually do, and press “Check prices again”, then “Add what I copied”.')}</p><button class="btn main big" data-copy>${icon('copy')}${T('새 가격 복사', 'Copy the new prices')}</button>`);
  $('[data-copy]', d).onclick = () => copy(JSON.stringify(answer));
}
function askAi(wish = '') {
  const d = sheet(html`<h2>${T('무엇을 바꿀까요?', 'What should change?')}</h2><textarea class="paste" rows="3" placeholder="${T('셋째 날을 더 느긋하게. 저녁은 해산물로.', 'Make day three slower. Seafood for dinner.')}" aria-label="${T('바꿀 내용', 'Request')}">${wish}</textarea>
    <button class="btn main big" data-copy>${icon('copy')}${T('지금 계획과 함께 복사', 'Copy with the current plan')}</button><p>${T('쓰던 AI에게 붙여 넣고, 답이 오면 복사해서 돌아와 아래를 누르세요. 바뀐 곳만 적용돼요.', 'Paste it into your AI. When it answers, copy that, come back and press below. Only what changed is applied.')}</p><button class="btn big" data-paste>${icon('paste')}${T('복사한 답으로 바꾸기', 'Apply what I copied')}</button>`);
  $('[data-copy]', d).onclick = () => { copy([T('이 여행 계획을 바꿔 줘:', 'Change this trip plan:'), $('.paste', d).value.trim() || T('(원하는 것을 적어 주세요)', '(say what you want)'), '', T(`안내: ${BASE}llms.txt 의 "Changing a plan". id는 그대로 두고, 전체 파일을 다시 줘.`, `Guide: "Changing a plan" in ${BASE}llms.txt. Keep every id and send back the whole file.`), '', '```json', JSON.stringify(M.planForAi()), '```'].join('\n')); d.clean(); };
  $('[data-paste]', d).onclick = () => { d.close(); d.remove(); fromClipboard(true); };
}
function history_() {
  const KIND = { item: T('일정', 'Stop'), day: T('날', 'Day'), booking: T('예약', 'Booking'), pack: T('준비물', 'Packing'), member: T('일행', 'Person'), expense: T('쓴 돈', 'Spending'), receipt: T('예약 내역', 'Booking details'), journal: T('기록', 'Record'), meta: T('여행 정보', 'Trip'), stay: T('숙소', 'Stay'), bed: T('숙소 후보', 'Place to stay'), flight: T('항공', 'Flight') };
  // Taking back the arrival of a day, a person or the trip itself would leave a hole, so those are not offered.
  const list = S.cur.log.filter(e => KIND[kindOf(e.k)] && (e.before || !['member', 'day', 'meta'].includes(kindOf(e.k)))).slice(0, 40);
  // Times moved in one go are one line here, and go back in one go.
  const onlyTime = e => kindOf(e.k) === 'item' && e.before && e.after && Object.keys({ ...e.before, ...e.after }).every(f => ['time', 'end', 'day', 'n'].includes(f) || JSON.stringify(e.before[f]) === JSON.stringify(e.after[f]));
  const rows = []; for (const e of list) { const last = rows.at(-1); if (last && onlyTime(e) && onlyTime(last[0]) && last[0].t === e.t && last[0].who === e.who) last.push(e); else rows.push([e]); }
  const verb = e => (!e.after ? T('지움', 'deleted') : !e.before ? T('추가', 'added') : T('고침', 'edited'));
  const d = sheet(html`<h2>${T('바뀐 것과 되돌리기', 'Changes and undo')}</h2><p>${T('이 기기에서 본 최근 변경이에요.', 'Recent changes seen on this device.')}</p>${list.length ? html`<ul class="log">${rows.map((g, i, _, e = g[0]) => html`<li>${V.face(e.who, 'xs')}<span><strong>${g.length > 1 ? T(`일정 ${g.length}개의 시각`, `Times of ${g.length} stops`) : (e.after || e.before)?.title || (e.after || e.before)?.text || (e.after || e.before)?.name || ((e.after || e.before)?.from ? `${(e.after || e.before).from} → ${(e.after || e.before).to}` : '')}</strong><small>${KIND[kindOf(e.k)]} ${verb(e)} · ${new Date(e.t).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-GB', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small></span><button class="btn sm" data-undo="${i}">${T('되돌리기', 'Undo')}</button></li>`)}</ul>` : V.empty('undo', T('아직 바뀐 것이 없어요', 'Nothing has changed yet'))}`);
  d.addEventListener('click', e => { const b = e.target.closest('[data-undo]'); if (!b) return; const g = rows[+b.dataset.undo]; g.length > 1 ? M.undoTogether(g) : M.undo(g[0]); d.shut(); toast(T('되돌렸어요', 'Undone')); });
}
const sources = () => sheet(html`<h2>${T('참고한 자료', 'Sources')}</h2><p>${T('가격과 영업시간은 바뀔 수 있어요. 예약 전에 다시 확인하세요.', 'Prices and hours change. Check again before you book.')}</p><ul class="says">${S.trip.sources.map(s => html`<li>${safeUrl(s.url) ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer"><strong>${s.title || s.url.split('/')[2]}</strong>${s.checked ? html`<small>${T(`${fmtDate(s.checked)} 확인`, `Checked ${fmtDate(s.checked)}`)}</small>` : ''}</a>` : s.title}</li>`)}</ul>`);
function settings() {
  const c = S.cur, d = sheet(html`<h2>${T('언어, 백업, 저장 방식', 'Language, backup, storage')}</h2><div class="duo"><button class="btn" data-act="lang">${icon('globe')}${lang === 'ko' ? 'English' : '한국어'}</button><button class="btn" data-backup>${icon('download')}${T('파일로 받기', 'Save as a file')}</button></div>
    <p>${T('여행은 이 기기에 먼저 저장되고, 암호화해서 공개 중계 서버 여러 곳에 같이 올라가요. 서버는 내용을 읽을 수 없지만 영원히 보관한다고 약속하지도 않아요. 여행이 가까워지면 예보를 받으려고 대략의 위치(약 10km)만 날씨 서비스 Open-Meteo에 보내요. 날짜와 이름은 보내지 않아요. 일행 중 한 명이라도 사이트를 열면 빠진 글과 일정을 다시 채워요. 사진은 다시 채우지 않으니 원본을 꼭 남겨 두고, 중요한 여행은 파일로도 받아 두세요. 그 파일에는 예약번호와 쓴 돈도 들어 있으니 다른 사람에게 보내지 마세요. 받은 파일을 시작 화면의 ‘AI의 답을 이미 받았어요’에 넣으면 되살릴 수 있어요.', 'A trip is saved on this device first, then encrypted and copied to several public relays. They cannot read it, but they do not promise to keep it forever either. Near and during the trip, the rough area (about 10 km) goes to the Open-Meteo weather service for the forecast, without dates or names. Whenever anyone in the group opens the site, missing plans and notes are restored. Photos are not, so keep the originals, and save important trips as a file too. That file also holds booking codes and spending, so do not send it to anyone. To bring a file back, use “I already have an answer” on the start page.')}</p>
    ${c.demo ? '' : html`<details><summary>${T('중계 서버', 'Relays')}</summary><ul class="relays">${(S.sync?.relays || []).map(r => html`<li>${icon(r.up ? 'cloud' : 'cloudoff')}${r.url.replace('wss://', '')}</li>`)}</ul>${canEdit() ? html`<label>${T('직접 정하기 (한 줄에 하나)', 'Use your own (one per line)')}<textarea name="relays" rows="3" placeholder="${RELAYS[0]}">${(c.relays || []).join('\n')}</textarea></label><button class="btn" data-relays>${T('바꾸고 새 링크 만들기', 'Change and get a new link')}</button>` : ''}</details>
    <button class="btn quiet" data-leave>${icon('trash')}${T('이 기기에서만 지우기', 'Remove from this device')}</button>`}`);
  $('[data-backup]', d).onclick = async () => {
    const photos = {}; for (const p of S.trip.journal.flatMap(j => j.photos || [])) { const b = p.src ? null : await M.photoBytes(p); if (b) { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); photos[p.id] = btoa(s); } }
    saveFile(new Blob([JSON.stringify({ ...M.planFile({ withPrivate: true }), journal: S.trip.journal, expenses: S.trip.expenses, receipts: S.trip.receipts, votes: S.trip.votes, photos }, null, 1)], { type: 'application/json' }), `${S.trip.title}.json`);
  };
  if ($('[data-relays]', d)) $('[data-relays]', d).onclick = async () => { const l = $('[name=relays]', d).value.split(/\s+/).filter(Boolean); if (l.some(x => !/^wss?:\/\//.test(x))) return toast(T('wss://로 시작해야 해요', 'Relays start with wss://')); c.relays = l.length ? l : null; d.clean(); S.sync.stop(); const link = editLink(); await M.openTrip({ ...c.keys, relays: c.relays }); S.sync.changed(); history.replaceState({}, '', link); d.shut(); paint(); share(true); };
  if ($('[data-leave]', d)) $('[data-leave]', d).onclick = async () => { const unsent = canEdit() && (!S.sync.saved || c.uploads.length);
    if (!confirm(unsent ? T('아직 서버에 올라가지 않은 내용이 있어요. 지금 지우면 그 내용은 사라져요. 그래도 지울까요?', 'Some changes have not been sent yet and would be lost. Remove anyway?') : T('이 기기에서만 지워요. 링크가 있으면 다시 열 수 있어요. 지울까요?', 'This removes it from this device only. The link still opens it. Remove?'))) return; d.close(); d.remove(); landing = true; await M.forget(); history.pushState({}, '', BASE); start(); };
}

// ---------- cards ----------
function studio() {
  const all = deck(), o = { size: 'post', style: 'sticker', texts: {}, skip: new Set() }; let cur = 0;
  const d = sheet(html`<div class="studio"><div class="stage"><canvas></canvas></div><div class="film" role="tablist"></div>
    <div class="chips tight" data-set="style">${Object.entries(STYLES).map(([k, l]) => html`<button class="chip" data-v="${k}" aria-pressed="${String(k === o.style)}">${l}</button>`)}</div><div class="chips tight" data-set="size">${Object.entries(SIZES).map(([k, x]) => html`<button class="chip" data-v="${k}" aria-pressed="${String(k === o.size)}">${x[2]}</button>`)}</div>
    <div class="edit"></div><div class="duo"><button class="btn main" data-share>${icon('share')}${T('공유하기', 'Share')}</button><button class="btn" data-save>${icon('download')}${T('모두 받기', 'Download all')}</button></div>
    <p class="fine">${T('카드는 이 기기에서 만들어져요. ‘일행만 보기’ 기록은 빠져요.', 'Cards are made on this device. Private records are left out.')}</p></div>`, { wide: true });
  const canvas = $('canvas', d), film = $('.film', d); let job = 0;
  const opt = s => ({ size: o.size, style: o.style, text: o.texts[s.id] || {} });
  async function show() {
    const s = all[cur], mine = ++job, tmp = document.createElement('canvas');
    await draw(tmp, s, opt(s)); if (mine !== job) return;
    canvas.width = tmp.width; canvas.height = tmp.height; canvas.getContext('2d').drawImage(tmp, 0, 0);
    const n = s.kind === 'cover' ? S.trip.journal.filter(j => !j.private).flatMap(j => j.photos || []).length : (s.notes || []).flatMap(x => x.photos || []).length, tx = o.texts[s.id] || {};
    if ($('.edit', d).dataset.id !== s.id) {
      $('.edit', d).dataset.id = s.id;
      $('.edit', d).innerHTML = html`<label>${T('글', 'Text')}<input data-t="${s.kind === 'day' ? 'line' : 'title'}" value="${s.kind === 'day' ? tx.line ?? s.notes.find(x => x.text)?.text ?? '' : tx.title ?? (s.kind === 'cover' ? S.trip.title : s.kind === 'route' ? T('우리가 지나온 길', 'The way we went') : T('다녀온 만큼', 'What it added up to'))}" maxlength="140"></label>${n > 1 ? html`<button class="btn sm" data-photo-next>${icon('image')}${T('다른 사진', 'Another photo')}</button>` : ''}<button class="btn sm" data-one>${icon('download')}${T('이 카드만 받기', 'Save this card')}</button><button class="btn sm" data-skip aria-pressed="${String(o.skip.has(s.id))}">${o.skip.has(s.id) ? T('다시 넣기', 'Put back') : T('이 카드 빼기', 'Leave out')}</button>`;
    }
  }
  const small = document.createElement('canvas'); // one for all: a long trip has a hundred cards, and each full-size canvas takes 6 MB
  async function strip() {
    film.innerHTML = html`${all.map((s, i) => html`<button role="tab" data-i="${i}" aria-selected="${String(i === cur)}" class="${o.skip.has(s.id) ? 'off' : ''}" style="aspect-ratio:${SIZES[o.size][0]}/${SIZES[o.size][1]}" aria-label="${s.kind === 'day' ? T(`${s.day + 1}일째`, `Day ${s.day + 1}`) : s.kind}"><canvas></canvas></button>`)}`;
    const mine = strip.n = (strip.n || 0) + 1;
    for (const [i, s] of all.entries()) { if (mine !== strip.n || !d.isConnected) return; await draw(small, s, opt(s)); if (mine !== strip.n) return; const c = $$('canvas', film)[i]; if (!c) return; c.width = 120; c.height = 120 * small.height / small.width; c.getContext('2d').drawImage(small, 0, 0, c.width, c.height); await new Promise(r => setTimeout(r)); }
  }
  const pick = i => { cur = i; $$('button', film).forEach((b, k) => b.setAttribute('aria-selected', String(k === i))); $$('button', film)[i]?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: calm.matches ? 'auto' : 'smooth' }); show(); };
  async function files(max = Infinity) {
    const out = [], c = document.createElement('canvas'), list = all.filter(s => !o.skip.has(s.id)).slice(0, max);
    for (const [i, s] of list.entries()) { await draw(c, s, opt(s)); out.push(new File([await toBlob(c)], `samesky-${String(i + 1).padStart(2, '0')}-${s.kind}.jpg`, { type: 'image/jpeg' })); }
    return out;
  }
  let made = null; // sharing must start right after a tap, so the files are ready beforehand
  const prepare = () => { made = null; const mine = prepare.n = (prepare.n || 0) + 1; clearTimeout(prepare.t); prepare.t = setTimeout(async () => { if (!d.isConnected) return; const f = await files(10); if (mine === prepare.n) made = f; }, 900); }; // most share sheets stop at ten
  const refresh = () => { show(); strip(); prepare(); };
  d.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    const set = t.closest('[data-set]')?.dataset.set;
    if (set) { o[set] = t.dataset.v; $$('button', t.parentNode).forEach(b => b.setAttribute('aria-pressed', String(b === t))); refresh(); }
    else if (t.dataset.i) pick(+t.dataset.i);
    else if ('photoNext' in t.dataset) { const x = o.texts[all[cur].id] ||= {}; x.photo = (x.photo || 0) + 1; refresh(); }
    else if ('one' in t.dataset) { saveFile(await toBlob(canvas), `samesky-${String(cur + 1).padStart(2, '0')}-${all[cur].kind}.jpg`); toast(T('카드를 받았어요', 'Card saved')); }
    else if ('skip' in t.dataset) { const id = all[cur].id; o.skip.has(id) ? o.skip.delete(id) : o.skip.add(id); $('.edit', d).dataset.id = ''; refresh(); }
    else if ('save' in t.dataset) { t.disabled = true; const f = await files(); saveFile(zip(await Promise.all(f.map(async x => ({ name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) })))), `${S.trip.title}.zip`); t.disabled = false; toast(T(`카드 ${f.length}장을 받았어요`, `${f.length} cards saved`)); }
    else if ('share' in t.dataset) {
      if (!made) { t.disabled = true; made = await files(10); t.disabled = false; toast(T('준비됐어요. 한 번 더 눌러 주세요.', 'Ready. Tap once more.')); return; }
      const f = made;
      if (all.length - o.skip.size > f.length) toast(T(`한 번에 ${f.length}장까지 공유돼요. 나머지는 ‘모두 받기’로 받으세요.`, `Sharing takes ${f.length} at a time. Use “Download all” for the rest.`), { ms: 5000 });
      if (navigator.canShare?.({ files: f })) navigator.share({ files: f, title: S.trip.title }).catch(x => { if (x.name !== 'AbortError') toast(T('공유가 안 돼요. ‘모두 받기’를 써 주세요.', 'Sharing failed. Use “Download all”.')); });
      else saveFile(await toBlob(canvas), `samesky-${all[cur].kind}.jpg`);
    }
  });
  let typing; $('.edit', d).addEventListener('input', e => { (o.texts[all[cur].id] ||= {})[e.target.dataset.t] = e.target.value; d.clean(); clearTimeout(typing); typing = setTimeout(refresh, 250); });
  let x0 = null; canvas.addEventListener('pointerdown', e => { x0 = e.clientX; }); canvas.addEventListener('pointerup', e => { const dx = e.clientX - x0; if (Math.abs(dx) > 40) pick(Math.max(0, Math.min(all.length - 1, cur + (dx < 0 ? 1 : -1)))); });
  refresh();
}

// ---------- taps ----------
const ACTS = {
  trips: () => { visit({}, BASE); start(); }, share: () => share(), bookings, packing, phrases, stays: () => stays(), find: b => stays(null, part('booking:' + b.dataset.v)), ai: () => askAi(), choose: b => choose(b.dataset.v), prices: b => askPrices(b.dataset.v), history: history_, sources, settings, studio,
  spend: () => spend(), additem: () => editItem(), paste: () => { keepDraft(); paste(); }, clip: () => fromClipboard(), again: () => { asked.set(null); keepDraft(); start(); }, record: b => record(+b.dataset.day), late: b => late(+b.dataset.day), swap: b => swap(b.dataset.id), keepplan: b => M.keepPlan(b.dataset.id), tick: b => tick(b.dataset.k),
  like: b => { if (!canEdit()) return; const k = `vote:${b.dataset.id}~${S.cur.me}`; if (!S.cur.me) return ($$('dialog[open]').forEach(d => { d.close(); d.remove(); }), greeted = false, welcome()); const on = S.cur.records.get(k)?.v; M.write(k, on ? null : { v: 1 }); },
  phase: b => { S.demoPhase = b.dataset.v; S.view = 'home'; S.day = null; morph(paint); }, lang: () => { keepDraft(); setLang(lang === 'ko' ? 'en' : 'ko'); location.reload(); },
  demo: () => { visit({ view: 'home' }, '#demo'); route(); },
};
document.addEventListener('click', e => {
  if (e.target.closest('a')) return;
  const b = e.target.closest('[data-act],[data-go],[data-item],[data-day],[data-journal],[data-expense],[data-stay],[data-open],[data-receipt],[data-keep],[data-newbed],[data-refit],[data-fits],[data-step],[data-like],[data-pace]');
  if (!b) return;
  const x = b.dataset;
  if (x.act) ACTS[x.act]?.(b);
  else if (x.go) go(x.go);
  else if (x.item) detail(x.item, b.closest('.card') || null);
  else if (x.day) go('days', { day: +x.day });
  else if (x.journal) showRecord(x.journal, b);
  else if (x.expense) spend(S.trip.expenses.find(y => y.id === x.expense));
  else if (x.stay) stays(x.stay);
  else if (x.open) openSaved(x.open);
  else if (x.receipt) showReceipt(x.receipt);
  else if (x.keep) keep(x.keep.split(' '));
  else if (x.newbed) candidate(x.newbed);
  else if (x.refit) refit(x.refit);
  else if (x.fits) { M.patch('stay:' + x.fits, { planned: undefined }); toast(T('일정을 그대로 두었어요', 'Kept the days as they are')); }
  else if (x.step) step(b);
  else if (x.like) { const l = draft[x.like], v = b.textContent; b.setAttribute('aria-pressed', String(!l.includes(v))); l.includes(v) ? l.splice(l.indexOf(v), 1) : l.push(v); keepDraft(); }
  else if ('pace' in x) { draft.pace = b.textContent; $$('[data-pace]').forEach(y => y.setAttribute('aria-pressed', String(y === b))); keepDraft(); }
});
function step(b) { const [k, n] = b.dataset.step.split(','), f = $('#' + k); f.value = Math.max(1, Math.min(LIMIT[k], (Math.round(+f.value) || 1) + +n)); keepDraft(); }
// Holding + or − keeps going, faster and faster: a six-month trip is 180 nights.
let holding;
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-step]'); if (!b) return;
  let wait = 420; const more = () => { if (!b.isConnected) return; step(b); wait = Math.max(35, wait * 0.8); holding = setTimeout(more, wait); };
  clearTimeout(holding); holding = setTimeout(more, 500);
});
for (const k of ['pointerup', 'pointercancel', 'blur']) addEventListener(k, () => clearTimeout(holding));
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-step]')) e.preventDefault(); });
document.addEventListener('submit', e => {
  if (e.target.id !== 'ask') return;
  e.preventDefault(); keepDraft();
  if (draft.end < today()) return toast(T('이미 지난 기간이에요. 날짜를 다시 골라 주세요', 'That window is in the past'));
  if (draft.end <= draft.start) return toast(T('끝 날짜가 시작보다 뒤여야 해요', 'The end must be after the start'));
  if (addDays(draft.start, draft.nights) > draft.end) return toast(T(`기간 안에 ${draft.nights}박이 들어가지 않아요`, `${draft.nights} nights do not fit in that window`));
  handOver();
});
async function openSaved(id) {
  const t = await M.DB.getTrip(id);
  const { keysFromSecret } = await import('../core/crypto.js');
  const keys = t.secret ? await keysFromSecret(t.secret) : { ...t.view, canEdit: false };
  visit({ view: 'home' }, linkHash(keys, { relays: t.relays }));
  await route();
}

async function route() {
  const h = location.hash; greeted = false;
  if (h === '#demo') { landing = false; const { file, extra } = await demoData(); await M.closeTrip(); M.openDemo(file, extra); return morph(paint); }
  if (h.startsWith('#i=')) {
    const text = await unpackLink(h).catch(() => null), { prices } = text ? extractTrip(text) : {};
    if (prices) { history.replaceState({}, '', BASE); landing = true; return takePrices(prices); }
    await start();
    try { if (!text) throw 0; history.replaceState({}, '', BASE); return paste({ text }); } catch { toast(T('링크가 잘렸어요. 전체를 다시 복사해 주세요.', 'That link was cut off. Copy all of it.')); return; }
  }
  const keys = await keysFromHash(h);
  if (!keys) { await start(); if (h.length > 3) toast(T('링크가 올바르지 않아요. 전체를 다시 복사해 주세요.', 'That link is not complete. Copy all of it.')); return; }
  landing = false;
  const opened = await M.openTrip(keys);
  if (!opened) return;
  if (opened.fresh) asked.set(null); // the AI's answer was this link
  history.replaceState({ view: 'home' }, '');
  if (M.ready()) { paint(); welcome(); cameBack(); } else waiting();
}
addEventListener('hashchange', () => { if (location.href !== here) route(); });
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
