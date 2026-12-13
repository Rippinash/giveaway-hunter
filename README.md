# Giveaway Hunter

A mobile-friendly dashboard that finds live Whatnot giveaways when you press **Scan**. It separates every giveaway into its own card and ranks them in your chosen priority order.

**You control every scan.** Whatnot scans run only when you press Scan. Code updates redeploy the dashboard but do not trigger a scan. Opening the dashboard only loads the saved results from the most recent scan.

## Your ranking order

1. Buyer appreciation giveaways
2. Gift cards
3. Pokémon
4. NeeDoh
5. Everything else

Within each category, the lowest current viewer count appears first. Ties go to the most recently discovered giveaway. A missing viewer count sorts after known counts; it is never treated as zero.

A show with four separate giveaways creates four separate cards. Each card has its own Whatnot giveaway ID, prize title, category, and entered/hidden status. A buyer-appreciation flag applies only to the specific giveaway Whatnot marks as buyer appreciation; it does not promote every giveaway in that seller's show.

## What it does

- Discovers live Whatnot shows through Whatnot's public signed-out data.
- Reads each show's public giveaway listings and current show viewer count.
- Creates one card per giveaway, not one combined card per show.
- Classifies each individual prize and ranks it using the priority order above.
- Refreshes viewer counts during scans and retires giveaways when they disappear, the show ends, or the show is no longer observed live.
- Lets you search, filter to unentered giveaways, mark entries, hide cards, and open the show on Whatnot.
- Shows scan progress and distinguishes a completed Whatnot scan from a delayed website deployment.
- Uses prize descriptions as well as prize titles for category detection, and displays entry counts when Whatnot exposes them.
- Preserves existing active cards when a scan is incomplete, rather than treating missing results as ended giveaways.
- Shows a warning when the last successful scan is more than 15 minutes old. Saved results are not represented as a live check.

The app never enters giveaways, bids, buys, or messages anyone.

## Data source and privacy

The scanner reads Whatnot's public GraphQL endpoint at `https://www.whatnot.com/services/graphql/`. It does not use your Whatnot login, cookies, password, or session token. The app is read-only with respect to Whatnot.

Requests are rate limited and each scan has a request budget. Whatnot may change or restrict its public endpoint; if that happens, a scan can fail or return incomplete results. Viewer counts are the count for the live show, so multiple giveaways running in the same show will share that show's viewer count.

## Hosted app

Open the dashboard:

https://rippinash.github.io/giveaway-hunter/

Press **Scan now** to start a fresh scan. On first use, the dashboard asks for a GitHub fine-grained personal access token so it can dispatch this repository's workflow. Create a token at:

https://github.com/settings/personal-access-tokens/new

Choose **Only select repositories**, select `giveaway-hunter`, and grant **Actions: Read and write**. No other repository permissions are required for the Scan button. Paste the token into the app; it is saved in that browser on that device, not committed to the repository. You can revoke it from GitHub token settings.

The GitHub workflow runs the scan on GitHub's runner, saves the resulting data, and deploys the updated dashboard. A normal code push deploys the site but **does not run a Whatnot scan**. Only the dashboard's explicit workflow dispatch starts one.

The page may reload the saved JSON periodically so that the dashboard notices a newly published scan. That reload is not a scan. The scanner tile says **On demand**, and stale saved data is clearly labelled.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:8080. The local server does not scan on startup or on a timer. Press **Scan now** in the dashboard to start a scan; no GitHub token is needed in local mode.

Useful commands:

```bash
npm test       # automated classification, ranking and discovery tests
npm run scan   # explicitly run one scan from the command line
npm run export # publish the saved data as public/data/state.json
npm run doctor # check the public data source
```

## Install on iPhone

1. Open the hosted dashboard in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Launch Giveaway Hunter from its home-screen icon.

The web app manifest and service worker use paths relative to the GitHub Pages project directory so the app works under `/giveaway-hunter/`, rather than assuming it is hosted at the domain root.

## Project layout

```
src/server.js            local web server; no automatic scan loop
src/discovery.js         scan engine; one durable record per giveaway
src/providers/whatnot.js public Whatnot GraphQL client
src/classify.js          prize classification and category order
src/rank.js              category-first, viewer-count ranking
src/store.js             persistent JSON store
src/app.js               API and static-state builder
src/export-static.js     publish the saved state for GitHub Pages
public/                  installable dashboard
.github/workflows/       manual scan and deployment workflow
test/                    automated tests
```
