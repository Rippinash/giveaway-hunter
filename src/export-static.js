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
// Scanning is on demand, so the dashboard's scanner tile reads "On demand"
// instead of implying a background schedule.
const state = buildState(store, { extra: { mode: 'static' } });

const outDir = path.resolve('public', 'data');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'state.json');
const tmp = `${outFile}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
fs.renameSync(tmp, outFile);

const active = state.totals?.active ?? 0;
console.log(`Wrote ${outFile} with ${active} active giveaway(s).`);
