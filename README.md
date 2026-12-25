# Same Sky

**Plan, share and keep a trip together. One link, no sign-up.** · [한국어](README.ko.md)

**[Open the site](https://hangi-n42.github.io/samesky/)** · **[See the example trip](https://hangi-n42.github.io/samesky/#demo)**

![Same Sky on a phone: planning, a day, after the trip](docs/screens.png)

1. **Hand it to your AI.** Say where, roughly when (a week to six months) and what you like. Claude, ChatGPT or any other assistant reads [the guide](llms.txt), compares dates by price, weather and crowds, and plans the days.
2. **Open it and plan together.** Your AI hands you a button or a link. Press it and the trip has its own page. (An AI that can only write text? Copy its answer and press one button on the site.) Send the link. Friends type a name and start editing: stops, votes, bookings, spending.
   For places to stay your AI finds up to three different candidates. Compare price and distance, vote, add your own; the budget and booking buttons follow the one you choose.
   Booked something? Keep the code and what you paid right there. The code comes up on the day you need it, and the payment is part of the settling up.
   On the road, a late start moves the rest of the day in one go, and when rain is likely your plan B comes forward.
   Flights and stays open booking sites with your dates and head count filled in. Come back and one tap marks it booked.
   Each price says where and when it was read. Before you book, have your AI check them again: only the prices change, and you see how far they moved.
3. **Keep it.** One photo and one line a day. Afterwards, download cards sized for posts and stories.

![Share cards in three styles](docs/cards.png)

## For your AI

Paste this into any assistant with web search:

> Plan a trip for me. Read https://hangi-n42.github.io/samesky/llms.txt and follow it. Destination: … Between … and … , … nights, … people. We like …

Agents with a shell can use the command line (Node 22+, nothing to install):

```
node tools/samesky.mjs help
```

## Good to know

- No account, no API key, no server of ours. Trips are encrypted on your device and copied to several public relays. [How it works and what it does not protect against](docs/how-it-works.md)
- The edit link is the key to your trip. Send it only to the people going. Use the view link for everyone else: it hides spending, booking codes and private records.
- Works offline after the first visit. Location data is removed from photos.
- Prices and opening hours come from your AI. Each price says whether it was read on a page or estimated. Check before you book.
- Public relays do not promise to keep data forever. Save important trips as a file (More, Language, backup, storage).

## Develop

```
npm start    # http://localhost:8080
npm test
```

No build step, no runtime packages. See [AGENTS.md](AGENTS.md), [design notes](docs/design.md).

## Licence

Code and example illustrations: [MIT](LICENSE). Included: [Wanted Sans](fonts/OFL.txt) (OFL 1.1), [Lucide](https://lucide.dev/license) icons (ISC), [noble-secp256k1](vendor/secp256k1.LICENSE) (MIT). Weather from [Open-Meteo](https://open-meteo.com/) (free for non-commercial use), holidays from [Nager.Date](https://date.nager.at/).
