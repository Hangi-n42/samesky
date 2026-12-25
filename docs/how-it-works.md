# How it works

## No accounts, no server, no keys to paste

A trip is a set of small records (a stop, a booking, a vote, a photo caption). Each has its own clock, and the newest version of a record wins. Every device keeps the whole trip in its own storage and publishes only the records it wrote. Two people editing different things at the same moment therefore never erase each other. If they edit the same thing, the later one wins and the earlier one is in "Changes and undo".

Copies travel through several public [Nostr](https://github.com/nostr-protocol/nips) relays using [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md), a format meant for app data. One relay is enough; five are used by default.

| Link | Holds | Can do |
| --- | --- | --- |
| Edit link | one random 256-bit secret | read everything, write |
| View link | the public key and the reading key | read the plan and open records; cannot write, cannot read spending, budget, booking details or private records |

Everything after `#` in a link stays in the browser and is never sent to a web server. Content is compressed, then encrypted with AES-256-GCM. Documents are named with an HMAC, so relays see random names. Each photo has its own key, kept in the record it belongs to.

When a record is made private or deleted, the device that notices also rewrites the older documents that still held its text, so a view link cannot decrypt it from the relays any more. A photo already shared openly keeps its key: someone who saved that key could still fetch it.

When an AI changes a plan, its answer is compared with what it was given, field by field. Edits friends made in the meantime stay.

### What this does not protect against

- Anyone with the edit link can read and change the trip. "Replace the links" moves the trip to a new secret; it cannot take back what someone already saw.
- Relays can see IP addresses, sizes and times.
- From ten days before the trip until it ends, [Open-Meteo](https://open-meteo.com/) gets the rough area of the coming days (rounded to about 10 km) and, like any web service, the IP address. The request always asks for the same ten days, so it does not contain the dates of the trip, and nothing else from the trip is in it.
- Relays are run by volunteers and may drop data. Every device that opens the trip puts missing documents back (plans and notes, not photos), and "Save as a file" makes a full backup. A trip nobody opens for a long time could still disappear from the relays; it stays on the devices that had it.
- Photos are resized to at most 1440 px on the long side before sending. Keep the originals.

To avoid public relays, run your own (for example [strfry](https://github.com/hoytech/strfry)) and enter its address under More, Language, backup, storage. It becomes part of the links.

## The LLM side

The person's own assistant does the research. The site has no AI inside and needs no API key. [llms.txt](../llms.txt) tells any assistant what to ask, how to compare dates, which facts need a source and how to deliver the file. `core/format.js` checks the result in the browser and in the command line with the same code; when something is wrong the site writes a note the person can paste back to the assistant.

## Booking buttons

`core/booking.js` builds the links for flights and stays from the plan itself, so they follow every change of date. No key, no partner code, no tracking value. A link holds the place, dates and number of people and nothing else: not the name of the stay, the budget or the trip's own link. Buttons only fill in dates on sites and within limits that were tried by hand; otherwise they open a plain web search and say so. If a site changes its address format, that file is the one to fix.

Agoda, Trip.com and Yeogi only open a city by their own number for it. `core/cities.js` holds those numbers with a point for each city; a stay is matched to the nearest one, and the button is left out when none is close. Each site keeps its own limits: a trip over several cities is not offered to sites that quietly turn it into something else. The first two sites get buttons, the rest wait behind "more sites", and the one picked there takes the second button on that device.

Left out because they did not fill in correctly when tried (December 2026): NOL (head count), Hotels.com and Expedia for stays (the search box shows other dates), Google Hotels (dates), Kayak for stays (blank page on repeat visits). Naver Flights was only tried for a return trip between two airports, so it is offered for nothing else.

"Booked" is stored on the flight or stay together with the dates it was booked for, so the site can warn when the plan moves afterwards.

The code, a note and what was paid are kept in a `receipt` record for that booking (`core/receipts.js`). It is always private: it goes only into the document that needs the edit link, it is never part of a trip file or of what an AI gets, and older copies of the site hide it too because it carries the `private` mark. The money is an ordinary spending record with the same id as the receipt, so it exists once, whichever screen changes it. "Save as a file" does include all of this, because it is a full backup.

## Checking prices again

The site reads no prices itself. It says where and when each one was read, and after three days suggests another look. "Check prices again" writes a request for the person's own AI (`core/prices.js`): places, dates, head count and which flight or room it was. It does not contain the old prices, so that they cannot simply be repeated, nor the budget, the names or the trip's link. The trip is named by a hash that only a device holding the trip can match.

The answer comes back as a button (`#i=`) or as copied text and is shown before anything is written. It can only change the price of a flight, a stay or a candidate, one record each, so what friends edited meanwhile stays. Every line carries a short mark of the dates, the place and the number of people: if any of these changed since, the price is left out. What is booked is neither asked for nor changed.

"Down 20,000" appears only when the AI says it is the same flight or room and the currency, the head count and per person or for all are the same too. `cost.first` keeps the first price together with the one it was compared with, so writing another price by hand ends the comparison. A price that could not be read leaves the old one and stores `tried` with the reason. Moving a date turns the price into an estimate. The booking button opens the site where the price was read.

## Choosing where to sleep

The hotel used to compare dates is only a ruler; the group picks the real one from up to three candidates, or adds its own. Each candidate is a `bed` record and the stay only says which one is chosen (`pick`), so two people adding or choosing at the same moment never end up with the name of one place and the price of another. Everything that reads a stay (budget, booking links, the day view) sees the chosen one. Votes are ordinary `vote` records; the most votes never choose by themselves. `core/stays.js` does the sums.

`booked` also remembers which candidate it was for. Choosing another place after booking asks whether the first was cancelled, and a code stays under the name it was written for. The stay remembers the candidate the days were timed around (`planned`) and says so when the chosen one is a kilometre or more away. A trip without candidates is stored exactly as before.

## Running late

`core/shift.js` works out a day that slips. Trains, flights, ferries, buses and stops with a finished booking keep their time, and so does everything after them, because once the train is caught the evening is as planned. A person can overrule any stop. The same arithmetic as the usual check (`shortBy` and `closing` in `core/format.js`) says what no longer fits, before anything is saved. New times are written as clock times, not as "30 minutes more", so two people pressing the button at once do not move the day twice.

## Weather

`core/weather.js` reads a ten-day forecast from Open-Meteo (free for non-commercial use, no key, CC BY 4.0). It is asked for at most every three hours while a day of the trip is within reach, kept on the device for reading offline, and dropped after a day. A day without a forecast shows none: averages never stand in for one. When rain is likely (60% or more) during a stop within the next two days, a plan B that fits rain is put forward. Its note decides: "if the queue is long" is not about rain. Swapping keeps the original as the new plan B. Nothing is swapped without a press.

## Files

```
index.html, style.css, sw.js     the page, offline support
app/                             screens, sky, photo cards
core/                            trip format, date ranking, records, encryption, sync (also runs in Node)
tools/samesky.mjs                command line for agents
llms.txt, AGENTS.md, schema/     what assistants read
examples/                        an invented trip and its illustrations
```

## Your own copy

Fork, then turn on GitHub Pages (Settings, Pages, branch `main`, folder `/`). Replace the site address in `index.html`, `llms.txt`, `app/main.js` and `tools/samesky.mjs`.
