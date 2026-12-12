import path from 'node:path';
import { loadEnv, intEnv } from './env.js';
import { createStore } from './store.js';
import { createWhatnotProvider } from './providers/whatnot.js';
import { createDiscovery } from './discovery.js';

loadEnv();
const store = createStore(path.resolve('data/giveaways.json'));
const provider = createWhatnotProvider({ minGap: 150 });
const discovery = createDiscovery({
  provider,
  store,
  config: {
    maxRequestsPerScan: intEnv('MAX_REQUESTS_PER_SCAN', 130),
    maxDetailFetches: intEnv('MAX_DETAIL_FETCHES', 60),
    endedGraceSeconds: intEnv('ENDED_GRACE_SECONDS', 1800),
  },
});
const result = await discovery.scan();
console.log(JSON.stringify(result, null, 2));
const active = store.all().filter((r) => r.active);
console.log(`\nActive giveaways: ${active.length}`);
for (const r of active.slice(0, 8)) {
  console.log(`  [${r.category}] ${r.viewers}v ${r.seller} :: ${r.prize.slice(0, 60)}`);
}
process.exit(result.ok ? 0 : 1);
