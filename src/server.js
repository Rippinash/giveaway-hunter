import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, intEnv } from './env.js';
import { createStore } from './store.js';
import { createWhatnotProvider } from './providers/whatnot.js';
import { createDiscovery } from './discovery.js';
import { createApp, buildState } from './app.js';
import { sortGiveaways } from './rank.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const port = intEnv('PORT', 8080);
const intervalSeconds = intEnv('SCAN_INTERVAL_SECONDS', 180);

const store = createStore(path.join(root, 'data', 'giveaways.json'));
const provider = createWhatnotProvider({ minGap: 150, logger: console });
const discovery = createDiscovery({
  provider,
  store,
  config: {
    maxRequestsPerScan: intEnv('MAX_REQUESTS_PER_SCAN', 90),
    maxDetailFetches: intEnv('MAX_DETAIL_FETCHES', 35),
    endedGraceSeconds: intEnv('ENDED_GRACE_SECONDS', 1200),
  },
});

const app = createApp({
  store,
  discovery,
  adminToken: process.env.ADMIN_TOKEN ?? '',
  intervalSeconds,
  publicDir: path.join(root, 'public'),
});

let timer = null;
let stopped = false;

async function runScan(reason) {
  if (stopped) return;
  const result = await discovery.scan();
  const summary = result.ok
    ? `ok in ${Math.round((result.ms ?? 0) / 100) / 10}s · ${result.candidates} shows scanned · ${result.detailFetches} shops checked · ${result.newGiveaways} new · ${result.ended} ended · ${result.requests} requests`
    : `failed (${result.reason}): ${result.message ?? ''}`;
  console.log(`[scan ${reason}] ${summary}`);
  const active = store.all().filter((r) => r.active).length;
  console.log(`[scan ${reason}] active giveaways: ${active}`);
}

function schedule() {
  if (stopped) return;
  timer = setTimeout(async () => {
    try {
      await runScan('scheduled');
    } catch (err) {
      console.error('[scan scheduled] unexpected error', err);
    }
    schedule();
  }, intervalSeconds * 1000);
  timer.unref?.();
}

const server = app.listen(port, () => {
  console.log(`Giveaway Hunter listening on http://localhost:${port}`);
  console.log(`Discovery: Whatnot public GraphQL (free, no key) · every ${intervalSeconds}s`);
  const hasData = store.all().some((r) => r.active);
  if (!hasData) {
    console.log('No stored giveaways yet; running the first scan now...');
    runScan('startup').catch((err) => console.error('[scan startup] failed', err));
  } else {
    console.log(`Loaded ${store.all().filter((r) => r.active).length} active giveaways from storage.`);
    runScan('startup').catch((err) => console.error('[scan startup] failed', err));
  }
  schedule();
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  stopped = true;
  if (timer) clearTimeout(timer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
