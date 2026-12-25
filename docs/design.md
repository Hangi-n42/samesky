# Design notes

## One idea

People on a trip share a sky. So the background is the sky of the hour you are looking at: scrolling through a day takes the sun across the screen, from pale morning through a coral sunset to stars. The same function (`app/sky.js`) colours the icons, the route and the share cards. The home screen changes shape too: a countdown and bookings before, "now and next" during, photos and cards after.

## What was looked at, and what it changed here

| Reference | Taken from it |
| --- | --- |
| [Polarsteps Unpacked](https://www.polarsteps.com/unpacked) | A finished trip deserves its own moment. Scattered prints, a sticker title, a few big numbers, made for sharing |
| [Flighty](https://flighty.com/) | On the road, show one thing: what is happening now and what is next |
| [Wanderlog](https://wanderlog.com/) | Plan, bookings and costs in one place. Avoided: a map filling half of a phone screen |
| [Partiful](https://partiful.com/) | Joining should be opening a link and saying your name |
| [NN/g on glassmorphism](https://www.nngroup.com/articles/glassmorphism/) | Use glass sparingly, blur strongly, meet contrast on every background, respect reduced transparency |
| [Chrome's view transition guide](https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/same-document-transitions) | Morph only the main element, one name at a time, plain change when unsupported or when motion is reduced |
| [Instagram sizes](https://posteverywhere.ai/blog/instagram-aspect-ratios.md) | 4:5, 9:16 and 1:1 at 1080 px wide; words kept away from the top and bottom of stories |

## Rules

- Glass only on things that float: the dock, the day strip, pills. Reading surfaces are solid.
- Morphing explains where something came from: a stop opens into its sheet, the day marker slides, the dock marker springs.
- One accent, coral. Colour elsewhere comes from the sky.
- Only opacity and transform animate. The sky is two stacked gradients that cross-fade.
- 44 px touch targets, one typeface ([Wanted Sans](https://github.com/wanteddev/wanted-sans)), Korean lines break between words.
- `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast` and dark mode are respected.
