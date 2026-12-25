// The one big idea on screen: the sky behind a plan is the sky of that hour.
import { calm } from './lib.js';

// hour, top, middle, bottom
const STOPS = [
  [0, '#0C1236', '#1A2158', '#2B2F6E'], [4.5, '#1B2158', '#3E3C80', '#7E5A94'], [6, '#5B72BE', '#E79FA6', '#FFD3A8'],
  [8, '#7DB6EA', '#BFDFF3', '#FBEBD2'], [12, '#55AEEA', '#93CFF2', '#DDF1F8'], [15.5, '#6CB6E8', '#B4DAEE', '#FBE9CB'],
  [18, '#7FA6DA', '#F5C79B', '#FFB27A'], [19.6, '#5A5AA8', '#E0787A', '#FFAE70'], [21, '#2A2C72', '#6A4390', '#D06C7C'], [22.5, '#121A4A', '#272A68', '#4A3C7C'], [24, '#0C1236', '#1A2158', '#2B2F6E'],
];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
export function skyAt(hour) {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.max(1, STOPS.findIndex(s => s[0] >= h)), a = STOPS[i - 1], b = STOPS[i], t = (h - a[0]) / (b[0] - a[0]);
  const c = [1, 2, 3].map(k => mix(a[k], b[k], t));
  return { colors: c, night: h < 5.6 || h >= 19, css: `linear-gradient(180deg, ${c[0]}, ${c[1]} 55%, ${c[2]})` };
}
export const hourOf = t => (t ? +t.slice(0, 2) + +t.slice(3) / 60 : 12);

let el, flip = 0, shown = null;
/** `orbAt` puts the sun elsewhere on its arc, to keep it off a headline. */
export function setSky(hour, instant, orbAt = hour) {
  el ||= document.getElementById('sky');
  if (shown !== null && Math.abs(shown - hour) < 0.2) return;
  shown = hour;
  const s = skyAt(hour), root = document.documentElement;
  // Two stacked layers, so only opacity animates. A changing gradient would repaint the whole screen every frame.
  const [a, b] = [el.children[flip], el.children[flip ^= 1]];
  b.style.background = s.css;
  b.style.transitionDuration = a.style.transitionDuration = instant || calm.matches ? '0s' : '';
  b.style.opacity = 1; a.style.opacity = 0;
  root.dataset.sky = s.night ? 'night' : 'day';
  // Sun from 5:30 to 20:30; the moon takes the rest of the arc.
  const sun = hour >= 5.5 && hour < 20.6, p = sun ? (orbAt - 5.5) / 15.1 : ((orbAt + 24 - 20.6) % 24) / 8.9;
  el.dataset.body = sun ? 'sun' : 'moon';
  const orb = el.children[2];
  orb.style.transform = `translate(${10 + p * 76}vw, ${46 - Math.sin(p * Math.PI) * 38}vh)`;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', s.colors[0]);
}
