# For coding agents

Three very different jobs bring agents here. Pick yours.

**Someone wants a trip planned.** Read [llms.txt](llms.txt) and follow it from start to finish. Do not commit their trip to this repository: it is personal, and trips are stored by the site, not here.

**Someone wants prices checked again** (a request with `id:` lines). Read section 8 of [llms.txt](llms.txt).

**Someone wants this project changed.**

- No build step and no runtime packages. The site is plain ES modules served as files; keep it that way.
- `core/` has no DOM and runs in browsers and Node. `app/` is the site. `tools/samesky.mjs` is the command line.
- `core/format.js` is the source of truth for the trip file. If you change it, change `llms.txt`, `schema/trip.schema.json`, the examples and the tests in the same commit.
- Old edit links must keep working: never change the key derivation, record keys or event format in `core/crypto.js` and `core/records.js` without a migration.
- Everything shown to people goes through the `html` tag in `app/lib.js`, which escapes values, and `safeUrl` for links. Trip files come from strangers and LLMs.
- User-facing text is written in Korean and English side by side with `T('…', '…')`.
- Text must stay readable at any point of the sky animation: put it on a surface, or use `--on`.
- Bump `CACHE` in `sw.js` when a release must replace cached files.
- Check with `npm test`, then `npm start` and look at the screens at phone width, in light and dark.
- Example trips are invented. Never add a real person's trip, name, photo or link.
