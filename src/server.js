import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, intEnv } from './env.js';
import { createStore } from './store.js';
import { createWhatnotProvider } from './providers/whatnot.js';
import { createDiscovery } from './discovery.js';
import { createApp } from './app.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const port = intEnv('PORT', 8080);
// Scans are manual: the Scan button is the only trigger.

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
  publicDir: path.join(root, 'public'),
});

const server = app.listen(port, () => {
  console.log(`Giveaway Hunter listening on http://localhost:${port}`);
  console.log('Whatnot scans run only when you press Scan.');
  console.log(`Loaded ${store.all().filter((r) => r.active).length} active giveaway(s) from storage.`);
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  server.close(() => process.exit(0));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
