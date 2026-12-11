// Publish the current dashboard state as a static JSON file.
//
// The hosted server serves /api/state directly, so this script is only needed
// when Giveaway Hunter is deployed as a static site with a scheduled scanner.
// It writes the exact same shape the API returns, so the dashboard behaves
// identically either way.
import fs from 'node:fs';
import path from 'node:path';

import { createStore } from './store.js';
import { buildState } from './app.js';

const store = createStore(path.resolve('data/giveaways.json'));
// The scheduled scanner runs every five minutes; tell the dashboard so its
// "scanner" tile shows the real cadence instead of a blank.
const state = buildState(store, { extra: { mode: 'static', intervalSeconds: 300 } });

const outDir = path.resolve('public', 'data');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'state.json');
const tmp = `${outFile}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
fs.renameSync(tmp, outFile);

const active = state.totals?.active ?? 0;
console.log(`Wrote ${outFile} with ${active} active giveaway(s).`);
