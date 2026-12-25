// The example trip, plus what three made-up friends did with it.
import { lang, T } from './lib.js';
import { addDays } from '../core/format.js';
import { spotsOf, REACH } from '../core/weather.js';
import { bookedKey } from '../core/booking.js';
/** Made-up weather for the made-up trip, so that the rainy afternoon of day three can be tried. The page says it is an example. */
export function demoWeather(trip) {
  const from = addDays(trip.dates.start, 2), clear = { code: 1, high: 25, low: 17, rain: Array(24).fill(10), codes: Array(24).fill(1) };
  const wet = { code: 61, high: 21, low: 16, rain: clear.rain.map((v, h) => (h > 14 && h < 19 ? 80 : 20)), codes: clear.codes.map((v, h) => (h > 14 && h < 19 ? 61 : 3)) };
  return { at: Date.now(), example: true, spots: spotsOf(trip, from).map(s => ({ ...s, days: Object.fromEntries(Array.from({ length: REACH }, (_, i) => [addDays(from, i), i ? clear : wet])) })) };
}
export async function demoData() {
  const file = await (await fetch(new URL(`../examples/portugal.${lang}.json`, import.meta.url))).json();
  file.members = [{ id: 'm1', name: T('하루', 'Haru') }, { id: 'm2', name: T('민트', 'Mint') }, { id: 'm3', name: T('솔', 'Sol') }];
  const t = Date.parse('2027-06-14'), rec = (k, v, who = 'm1') => ({ k, v, t, by: 'demo', who });
  const pic = n => [{ id: n, src: new URL(`../examples/scenes/${n}.svg`, import.meta.url).href, w: 1080, h: 1350 }];
  const day = i => 'd' + i, on = i => addDays(file.dates.start, i - 1);
  const note = (n, i, who, scene, text) => rec('journal:' + n, { day: day(i), text, photos: scene ? pic(scene) : [], by: who, at: t + i * 1000 + n }, who);
  const spend = (n, i, title, amount, paidBy, cat, currency = 'EUR') => rec('expense:' + n, { title, amount, currency, paidBy, cat, date: on(i) }, paidBy);
  const inn = file.stays[0]; inn.id = 's1'; inn.booked = bookedKey(inn);
  return { file, extra: [
    rec('receipt:stay_s1', { for: ['stay:s1'], name: inn.name, code: 'EXAMPLE-2706', note: T('늦은 도착이라고 미리 말해 둠. 열쇠는 1층 카페에서.', 'They know we arrive late. Keys are at the café downstairs.'), private: true }, 'm2'),
    rec('expense:stay_s1', { title: inn.name, amount: 975, currency: 'EUR', paidBy: 'm2', date: on(1) }, 'm2'),
    note(1, 1, 'm1', 'river', T('비행기 열다섯 시간을 이 노을이 갚아 줬다.', 'Fifteen hours of flying, repaid by one sunset.')),
    note(2, 2, 'm2', 'tram', T('28번 트램, 창문에 머리 두 번 박음.', 'Tram 28. Hit my head on the window twice.')),
    note(3, 3, 'm3', 'tower', T('탑보다 옆 가게 에그타르트가 더 기억난다.', 'I remember the tarts better than the tower.')),
    note(4, 4, 'm1', 'palace', T('구름이 걷히는 데 딱 40분 걸렸다.', 'It took exactly forty minutes for the clouds to move.')),
    note(5, 6, 'm2', 'bridge', T('다리 위에서 셋 다 말이 없어짐.', 'All three of us went quiet on the bridge.')),
    note(6, 7, 'm3', 'tiles', T('타일 사진만 212장.', '212 photos, all tiles.')),
    note(7, 8, 'm1', 'sea', T('대서양은 유월에도 차갑다. 그래도 들어감.', 'The Atlantic is cold in June. We went in anyway.')),
    note(8, 9, 'm2', 'festa', T('모르는 할머니와 새벽 두 시까지 춤췄다.', 'Danced with a stranger’s grandmother until 2 a.m.')),
    rec('vote:d2-6~m1', { v: 1 }), rec('vote:d2-6~m2', { v: 1 }, 'm2'), rec('vote:d2-6~m3', { v: 1 }, 'm3'), rec('vote:d4-2~m1', { v: 1 }), rec('vote:d4-2~m3', { v: 1 }, 'm3'), rec('vote:d9-3~m2', { v: 1 }, 'm2'), rec('vote:s2-1~m2', { v: 1 }, 'm2'), rec('vote:s2-3~m2', { v: 1 }, 'm2'), rec('vote:s2-3~m3', { v: 1 }, 'm3'),
    spend(1, 1, T('문어 저녁', 'Octopus dinner'), 78, 'm1', 'food'), spend(2, 2, T('파두 저녁', 'Fado dinner'), 141, 'm2', 'activity'), spend(3, 3, T('수도원 표 3장', 'Monastery tickets'), 54, 'm3', 'activity'), spend(4, 3, T('에그타르트 열두 개', 'A dozen tarts'), 17.4, 'm1', 'food'),
  ] };
}
