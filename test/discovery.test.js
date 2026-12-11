// Discovery engine behaviour, exercised through a fake provider injected at the
// module boundary. The application itself only ever talks to the real Whatnot
// provider; this fake exists solely so discovery logic can be tested without
// fabricating data inside the product.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDiscovery } from '../src/discovery.js';
import { createStore } from '../src/store.js';
import { CATEGORY } from '../src/classify.js';

const quiet = { warn() {}, error() {}, log() {}, info() {} };

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-test-'));
  return createStore(path.join(dir, 'giveaways.json'));
}

function listing(id, title, { bag = false } = {}) {
  return {
    __typename: 'ListingNode',
    id,
    title,
    transactionType: 'GIVEAWAY',
    transactionProps: { giveaway: { buyerAppreciation: bag } },
  };
}

function show(id, viewers, over = {}) {
  return {
    id,
    url: `https://www.whatnot.com/live/${id}`,
    title: over.title ?? 'Live show',
    status: over.status ?? 'PLAYING',
    startTime: null,
    viewers,
    tags: over.tags ?? [],
    seller: over.seller ?? 'seller',
  };
}

function shopFeed(listings) {
  return { edges: listings.map((node) => ({ node })) };
}

function fakeProvider({ search = () => [], detail = () => null }) {
  let requests = 0;
  return {
    name: 'fake',
    get requests() {
      return requests;
    },
    async searchLiveShows({ query }) {
      requests += 1;
      return { shows: search(query) ?? [] };
    },
    async getShow(id) {
      requests += 2;
      return detail(id) ?? { stream: null, shop: null };
    },
  };
}

test('a newly discovered show with a giveaway becomes an active record', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 14)],
    detail: (id) => ({
      stream: show(id, 14, { title: 'Pokemon night', seller: 'ash' }),
      shop: shopFeed([listing('l1', 'FREE POKEMON BOOSTER PACK')]),
    }),
  });

  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => Date.parse('2026-03-01T00:00:00Z') });
  const result = await discovery.scan();

  assert.equal(result.ok, true);
  assert.equal(result.newGiveaways, 1);
  const [record] = store.all().filter((r) => r.active);
  assert.equal(record.id, 'show:s1');
  assert.equal(record.status, 'active');
  assert.equal(record.category, CATEGORY.POKEMON);
  assert.equal(record.viewers, 14);
  assert.equal(record.seller, 'ash');
});

test('a show is stored once no matter how many searches return it', async () => {
  const store = tmpStore();
  let requests = 0;
  const provider = {
    name: 'fake',
    get requests() {
      return requests;
    },
    async searchLiveShows() {
      requests += 1;
      return { shows: [show('s1', 9)] };
    },
    async getShow(id) {
      requests += 2;
      return { stream: show(id, 9), shop: shopFeed([listing('l1', '$5 Whatnot Gift Card')]) };
    },
  };

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => nowMs, config: { detailRefreshSeconds: 0 } });
  await discovery.scan();
  nowMs += 60_000;
  await discovery.scan();

  assert.equal(store.all().length, 1);
  assert.equal(store.all()[0].id, 'show:s1');
});

test('firstDiscoveredAt is preserved across rescans', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 9)],
    detail: (id) => ({ stream: show(id, 9), shop: shopFeed([listing('l1', '$5 Gift Card')]) }),
  });

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => nowMs, config: { detailRefreshSeconds: 0 } });
  await discovery.scan();
  const first = store.getGiveaway('show:s1').firstDiscoveredAt;

  nowMs += 600_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').firstDiscoveredAt, first);
});

test('viewer counts refresh from later scans without extra detail fetches', async () => {
  const store = tmpStore();
  let viewers = 120;
  const provider = fakeProvider({
    search: () => [show('s1', viewers)],
    detail: (id) => ({ stream: show(id, viewers), shop: shopFeed([listing('l1', '$5 Gift Card')]) }),
  });

  const discovery = createDiscovery({ provider, store, logger: quiet, config: { detailRefreshSeconds: 999 } });
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').viewers, 120);

  viewers = 7;
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').viewers, 7);
});

test('a buyer appreciation giveaway is forced to BAG even when the prize is a gift card', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 400)],
    detail: (id) => ({
      stream: show(id, 400),
      shop: shopFeed([listing('l1', '$40 Whatnot Gift Card', { bag: true })]),
    }),
  });

  const discovery = createDiscovery({ provider, store, logger: quiet });
  await discovery.scan();
  const record = store.getGiveaway('show:s1');
  assert.equal(record.category, CATEGORY.BAG);
  assert.equal(record.buyerAppreciation, true);
});

test('a show that stops running giveaways is retired', async () => {
  const store = tmpStore();
  let hasGiveaway = true;
  const provider = fakeProvider({
    search: () => [show('s1', 5)],
    detail: (id) => ({
      stream: show(id, 5),
      shop: shopFeed(hasGiveaway ? [listing('l1', 'Free booster pack')] : []),
    }),
  });

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => nowMs, config: { detailRefreshSeconds: 0 } });
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').active, true);

  hasGiveaway = false;
  nowMs += 60_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').active, false);
  assert.equal(store.getGiveaway('show:s1').status, 'ended');
});

test('a giveaway that is no longer observed live is retired after the grace period', async () => {
  const store = tmpStore();
  let results = [show('s1', 5)];
  const provider = fakeProvider({
    search: () => results,
    detail: (id) => ({ stream: show(id, 5), shop: shopFeed([listing('l1', 'Free booster pack')]) }),
  });

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({
    provider,
    store,
    logger: quiet,
    now: () => nowMs,
    config: { detailRefreshSeconds: 999, endedGraceSeconds: 60 },
  });
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').active, true);

  results = [];
  nowMs += 30_000; // still inside the grace window
  await discovery.scan();
  assert.equal(store.getGiveaway('show:s1').active, true);

  nowMs += 120_000; // past the grace window
  const result = await discovery.scan();
  assert.equal(result.ended, 1);
  assert.equal(store.getGiveaway('show:s1').active, false);
});

test('scan metadata records a successful run', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 3)],
    detail: (id) => ({ stream: show(id, 3), shop: shopFeed([listing('l1', 'NeeDoh Nice Cube')]) }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  await discovery.scan();

  assert.ok(store.meta.lastScanOkAt);
  assert.equal(store.meta.lastScanError, null);
  assert.equal(store.meta.provider, 'fake');
  assert.equal(store.getGiveaway('show:s1').category, CATEGORY.NEEDOH);
});

test('a failing search does not abort the whole scan', async () => {
  const store = tmpStore();
  const provider = {
    name: 'fake',
    requests: 0,
    async searchLiveShows({ query }) {
      if (query === 'giveaway') throw new Error('network down');
      return { shows: [show('s1', 4)] };
    },
    async getShow(id) {
      return { stream: show(id, 4), shop: shopFeed([listing('l1', '$5 Gift Card')]) };
    },
  };
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const result = await discovery.scan();
  assert.equal(result.ok, true);
  assert.equal(store.getGiveaway('show:s1').active, true);
});

test('concurrent scans are rejected instead of double-fetching', async () => {
  const store = tmpStore();
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const provider = {
    name: 'fake',
    requests: 0,
    async searchLiveShows() {
      await gate;
      return { shows: [] };
    },
    async getShow() {
      return { stream: null, shop: null };
    },
  };
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const first = discovery.scan();
  const second = await discovery.scan();
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'ALREADY_RUNNING');
  release();
  await first;
});
