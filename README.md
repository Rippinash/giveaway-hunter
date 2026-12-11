# Giveaway Hunter

An automatic discovery dashboard for live Whatnot giveaways. Press Scan and it
searches Whatnot's public live-show data itself, classifies every giveaway, and ranks
them the way you asked for: buyer giveaways first, then gift cards, Pokémon, NeeDoh,
and everything else — lowest current viewer count first inside each category.

You never type in a giveaway, a seller, or a viewer count. The only thing you press is
Scan.

There is no manual entry anywhere. Nothing is entered, bid on, bought, or sent.

## What it does

- Discovers live shows running giveaways by itself when you press Scan.
- Reads each show's public giveaway listings and the real `activeViewers` count.
- Classifies every giveaway into one of five categories with deterministic rules.
- Ranks within each category by the lowest current viewer count, ties broken by the
  newest discovery, and retires giveaways when a show ends or stops running one.
- Shows the current viewer count on every card, or "Unavailable" when Whatnot
  reports no number.
- Installs to a phone home screen as a PWA.

## Where the data comes from

Whatnot's own public GraphQL endpoint, `https://www.whatnot.com/services/graphql/`,
read exactly as any signed-out visitor's browser reads it. That means:

- No API key, no account, no login, no cookies, no session tokens.
- No paid provider and no credit or quota system, so there is nothing to run out of.
- No CAPTCHA or access-control bypass, and no scraping of pages behind a login.
- Requests are rate limited politely: a minimum gap between calls, a per-scan request
  budget, pagination limits, error tolerance, and backoff on failure.

This is public read-only data. The app never authenticates as you, so it cannot act on
your Whatnot account, and it is built to never try.

## Run it

Requires Node 20 or newer. No configuration required.

```bash
npm install
npm start
```

Then open `http://localhost:8080`. The first scan starts immediately and repeats every
three minutes. Optional settings live in `.env.example`; copy it to `.env` to change the
port, scan interval, or request budget.

Useful commands:

```bash
npm test       # ranking, classification and discovery-engine tests
npm run scan   # one scan from the command line, prints what it found
npm run export # write public/data/state.json for static hosting
npm run doctor # checks the live data source and reports what it sees
```

## Put it on your iPhone

1. Open the running app's address in Safari.
2. Tap Share, then "Add to Home Screen".
3. Launch it from the home screen icon — it opens full screen like an app.

The page keeps itself current: it refreshes every 30 seconds and keeps relative times
accurate between refreshes. It also works with a service worker so the shell loads even
on a poor connection. The scanning happens on the server, so your phone can sleep, lock,
or close the app without interrupting discovery.

## How ranking works

`src/rank.js` sorts category first, always. A buyer giveaway with 1,000 viewers still
sits above a Pokémon giveaway with 2. Inside a category, lower viewer counts come first;
equal counts put the most recently discovered giveaway first. A missing viewer count
sorts after known counts rather than pretending to be zero.

Classification (`src/classify.js`) uses phrase patterns over the prize title, show title
and show tags. Whatnot's own `buyerAppreciation` flag is authoritative and forces a
giveaway into the buyer category even when the prize is a gift card. Bare "bag" never
matches, so a "goodie bag" is not mistaken for a buyer appreciation giveaway. Gift cards
are not filtered by value and not restricted to sealed products.

## Tests

`npm test` runs 30 tests covering category priority, lowest-viewers-first ordering, the
newest-discovery tiebreak, unknown viewer counts, classification for all five categories
including overlap precedence and false-positive guards, and the discovery engine's
new-giveaway detection, de-duplication, viewer refresh, retirement and concurrent-scan
protection. The discovery tests inject a fake provider at the module boundary only; the
application itself always talks to the real data source.

## Hosting

This repository is deployed for free, with no accounts beyond GitHub:

- `.github/workflows/scan.yml` runs the real discovery engine on GitHub's runners when
  the app asks it to, then publishes the dashboard state and deploys the site.
- The site is served by GitHub Pages from `public/`, at
  `https://rippinash.github.io/giveaway-hunter/`.
- Data lives in `data/giveaways.json` (scanner state) and `public/data/state.json`
  (what the dashboard reads), both committed by the workflow so each scan builds on
  the last one. Nothing depends on a browser tab staying open.

### The Scan button

Scanning happens in the cloud, never in the phone's browser: Whatnot sends no
cross-origin permission, so a browser cannot query it directly. Pressing Scan starts
the workflow with a key you create once.

Create it at
[GitHub token settings](https://github.com/settings/personal-access-tokens/new): name
it anything, give it access to only this repository, and set **Actions** to **Read and
write** — nothing else. Paste it into the app when it asks. The key is stored in your
browser on that device, is never written into the repository, and can only start scans
of this app. Delete it any time from the same settings page.

If you run the app with `npm start` instead, Scan calls the local server directly and
no key is needed.

Because the source data is free and uncapped, this costs nothing and has no data
limit. If you would rather run it on your own server, `npm start` serves the identical
app with a live API, and a `Dockerfile` is included.

### How the dashboard behaves in each mode

On a hosted server the page reads `/api/state` and your "entered" and "hidden" marks
are stored on the server. On static hosting it reads `data/state.json`, applies the
same filters in the browser, and keeps your marks on your device. Either way a
giveaway disappears from the list when Whatnot no longer reports it live.

## Layout

```
src/server.js            web server, scan loop, graceful shutdown
src/discovery.js         discovery engine
src/providers/whatnot.js public GraphQL client
src/classify.js          category rules
src/rank.js              ranking rules
src/store.js             JSON store with atomic writes
src/app.js               API and static hosting
public/                  the installable dashboard
test/                    automated tests
```
