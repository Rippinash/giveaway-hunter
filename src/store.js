import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({
  version: 1,
  giveaways: {},
  meta: {
    lastScanAt: null,
    lastScanOkAt: null,
    lastScanError: null,
    scanCount: 0,
    creditsToday: 0,
    creditsDay: null,
    provider: null,
  },
});

/**
 * Durable JSON store with atomic writes. Small dataset (hundreds of rows),
 * single writer process, so a file store is simpler and safer than a database
 * driver while keeping full persistence across restarts.
 */
export function createStore(file) {
  let state = EMPTY();

  function load() {
    try {
      if (!fs.existsSync(file)) return;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = { ...EMPTY(), ...parsed, meta: { ...EMPTY().meta, ...(parsed.meta ?? {}) } };
    } catch (err) {
      // Keep the damaged file for inspection instead of throwing the app away.
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch { /* ignore */ }
      state = EMPTY();
    }
  }

  function persist() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
  }

  load();

  return {
    get(file) { return state; },
    all() { return Object.values(state.giveaways); },
    getGiveaway(id) { return state.giveaways[id] ?? null; },
    putGiveaway(record) {
      state.giveaways[record.id] = record;
      persist();
      return record;
    },
    putMany(records) {
      for (const r of records) state.giveaways[r.id] = r;
      persist();
    },
    deleteGiveaway(id) {
      delete state.giveaways[id];
      persist();
    },
    get meta() { return state.meta; },
    updateMeta(patch) {
      state.meta = { ...state.meta, ...patch };
      persist();
      return state.meta;
    },
    persist,
  };
}
