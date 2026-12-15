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
import { extractGiveaways } from '../src/providers/whatnot.js';

const quiet = { warn() {}, error() {}, log() {}, info() {} };

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-test-'));
  return createStore(path.join(dir, 'giveaways.json'));
}

function listing(id, title, { bag = false, showId = 's1', publicStatus = 'ACTIVE', status = 'RUNNING', description = '' } = {}) {
  return {
    __typename: 'ListingNode',
    id,
    title,
    description,
    status,
    transactionType: 'GIVEAWAY',
    publicStatus,
    activeLivestreamId: showId,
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
      const result = detail(id) ?? { stream: null, shop: null };
      const possible = extractGiveaways(result.shop, id);
      const running = possible.find((item) => item.status === 'RUNNING');
      return {
        ...result,
        activeGiveaway: result.activeGiveaway ?? (running ? { productId: running.productId ?? running.id, listingId: running.id, source: 'running_listing_status' } : null),
      };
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
  assert.equal(record.id, 'giveaway:s1:l1');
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
      return { stream: show(id, 9), shop: shopFeed([listing('l1', '$5 Whatnot Gift Card')]), activeGiveaway: { productId: 'l1' } };
    },
  };

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => nowMs, config: { detailRefreshSeconds: 0 } });
  await discovery.scan();
  nowMs += 60_000;
  await discovery.scan();

  assert.equal(store.all().length, 1);
  assert.equal(store.all()[0].id, 'giveaway:s1:l1');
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
  const first = store.getGiveaway('giveaway:s1:l1').firstDiscoveredAt;

  nowMs += 600_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').firstDiscoveredAt, first);
});

test('viewer counts refresh from later scans without extra detail fetches', async () => {
  const store = tmpStore();
  let viewers = 70;
  const provider = fakeProvider({
    search: () => [show('s1', viewers)],
    detail: (id) => ({ stream: show(id, viewers), shop: shopFeed([listing('l1', '$5 Gift Card')]) }),
  });

  const discovery = createDiscovery({ provider, store, logger: quiet, config: { detailRefreshSeconds: 0 } });
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').viewers, 70);

  viewers = 7;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').viewers, 7);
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
  const record = store.getGiveaway('giveaway:s1:l1');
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
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, true);

  hasGiveaway = false;
  nowMs += 60_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, false);
  assert.equal(store.getGiveaway('giveaway:s1:l1').status, 'ended');
});

test('a giveaway survives scans where its room was not selected, then expires after the grace period', async () => {
  const store = tmpStore();
  let results = [show('s1', 5), show('s2', 7)];
  const provider = fakeProvider({
    search: () => results,
    detail: (id) => ({
      stream: show(id, id === 's1' ? 5 : 7),
      shop: shopFeed([listing('l1', 'Free booster pack', { showId: id })]),
    }),
  });

  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const discovery = createDiscovery({
    provider, store, logger: quiet, now: () => nowMs,
    config: { endedGraceSeconds: 600, detailRefreshSeconds: 999999 },
  });
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, true);
  assert.equal(store.getGiveaway('giveaway:s2:l1').active, true);

  results = [show('s1', 4)];
  nowMs += 60_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, true);
  assert.equal(store.getGiveaway('giveaway:s2:l1').active, true);

  nowMs += 11 * 60_000;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s2:l1').active, false);
});


test('a published ACTIVE listing is not mistaken for a giveaway round that is running', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 8)],
    detail: (id) => ({
      stream: show(id, 8),
      shop: shopFeed([listing('l1', 'Buyers Giveaway', { status: 'ACTIVE' })]),
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  await discovery.scan();
  assert.equal(store.all().filter((item) => item.active).length, 0);
});

test('tracked rooms are refreshed even when a new live-show search no longer returns them', async () => {
  const store = tmpStore();
  let searchable = true;
  let giveawayRunning = true;
  const provider = fakeProvider({
    search: () => searchable ? [show('s1', 8)] : [],
    detail: (id) => ({
      stream: show(id, 8),
      shop: shopFeed(giveawayRunning ? [listing('l1', 'FREE BOOSTER PACK')] : []),
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, true);

  searchable = false;
  giveawayRunning = false;
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, false);
  assert.equal(store.getGiveaway('giveaway:s1:l1').status, 'ended');
});

test('stale giveaways still expire after their confirmation grace period on a partial scan', async () => {
  const store = tmpStore();
  const old = new Date(Date.now() - 30 * 60_000).toISOString();
  store.putGiveaway({
    id: 'giveaway:old-show:old-round',
    showId: 'old-show',
    giveawayId: 'old-round',
    prize: 'Old giveaway',
    active: true,
    status: 'active',
    lastDetailCheckAt: old,
    lastSeenAt: old,
    firstDiscoveredAt: old,
  });
  let requests = 0;
  const provider = {
    name: 'fake',
    get requests() { return requests; },
    async searchLiveShows() { requests += 1; return { shows: [] }; },
    async getShow() { requests += 2; throw new Error('temporary detail timeout'); },
  };
  const discovery = createDiscovery({
    provider, store, logger: quiet,
    config: { endedGraceSeconds: 600, maxRequestsPerScan: 20, maxDetailFetches: 5 },
  });
  const result = await discovery.scan();
  assert.equal(result.ok, true);
  assert.equal(result.partial, true);
  assert.equal(result.ended, 1);
  assert.equal(store.getGiveaway('giveaway:old-show:old-round').active, false);
  assert.equal(store.getGiveaway('giveaway:old-show:old-round').status, 'ended');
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
  assert.equal(store.getGiveaway('giveaway:s1:l1').category, CATEGORY.NEEDOH);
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
      return { stream: show(id, 4), shop: shopFeed([listing('l1', '$5 Gift Card')]), activeGiveaway: { productId: 'l1' } };
    },
  };
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const result = await discovery.scan();
  assert.equal(result.ok, true);
  assert.equal(store.getGiveaway('giveaway:s1:l1').active, true);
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


test('each giveaway on a show gets its own card and its own category', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('multi', 8, { title: 'Pokemon live show', tags: ['Pokemon'] })],
    detail: (id) => ({
      stream: show(id, 8, { title: 'Pokemon live show', tags: ['Pokemon'] }),
      shop: shopFeed([
        listing('buyer-1', '$25 Whatnot Gift Card', { bag: true, showId: 'multi' }),
        listing('gift-1', '$10 Whatnot Gift Card', { showId: 'multi' }),
        listing('pokemon-1', 'FREE POKEMON BOOSTER PACK', { showId: 'multi' }),
        listing('other-1', 'Mystery prize', { showId: 'multi' }),
      ]),
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const result = await discovery.scan();
  const active = store.all().filter((item) => item.active);
  // Only the first listing is marked as the running round by the fake feed.
  assert.equal(result.newGiveaways, 1);
  assert.equal(active.length, 1);
  assert.deepEqual(active.map((item) => [item.giveawayId, item.category]), [['buyer-1', CATEGORY.BAG]]);
  assert.equal(new Set(active.map((item) => item.id)).size, 1);
  assert.ok(active.every((item) => item.giveawayCount === 1));
});


test('legacy combined cards are refreshed before individual cards when scan budget is tight', async () => {
  const store = tmpStore();
  const at = '2026-03-01T00:00:00.000Z';
  store.putGiveaway({
    id: 'show:legacy', showId: 'legacy', prize: 'Old combined prizes',
    active: true, status: 'active', lastSeenAt: at, firstDiscoveredAt: at,
  });
  store.putGiveaway({
    id: 'giveaway:other:existing', showId: 'other', giveawayId: 'existing',
    prize: 'Existing prize', active: true, status: 'active',
    lastSeenAt: at, lastDetailCheckAt: at, firstDiscoveredAt: at,
  });
  const provider = fakeProvider({
    search: () => [show('legacy', 4), show('other', 8)],
    detail: (id) => ({
      stream: show(id, id === 'legacy' ? 4 : 8),
      shop: shopFeed([listing(id === 'legacy' ? 'new-one' : 'existing', id === 'legacy' ? 'New individual prize' : 'Existing prize', { showId: id })]),
    }),
  });
  const discovery = createDiscovery({
    provider, store, logger: quiet, now: () => Date.parse('2026-03-01T00:01:00Z'),
    config: { maxRequestsPerScan: 4, discoveryShare: 0.45, maxDetailFetches: 1 },
  });
  await discovery.scan();
  assert.equal(store.getGiveaway('show:legacy'), null);
  assert.ok(store.getGiveaway('giveaway:legacy:new-one')?.active);
});


test('the active $5 gift card suppresses a listed but non-running buyer appreciation giveaway', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 24)],
    detail: (id) => ({
      stream: show(id, 24),
      shop: shopFeed([
        listing('gift-5', '$5 Whatnot Gift Card', { showId: id }),
        listing('buyers', 'Buyers Appreciation Giveaway', { bag: true, showId: id }),
      ]),
      activeGiveaway: { productId: 'gift-5' },
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const result = await discovery.scan();
  const active = store.all().filter((item) => item.active);
  assert.equal(result.newGiveaways, 1);
  assert.deepEqual(active.map((item) => item.prize), ['$5 Whatnot Gift Card']);
});

test('matches an active WebSocket product ID to its distinct shop listing ID', () => {
  const feed = shopFeed([
    { ...listing('listing-123', '$5 Whatnot Gift Card'), productId: 'product-456' },
    { ...listing('listing-789', 'Buyers Appreciation Giveaway'), productId: 'product-999' },
  ]);
  const active = extractGiveaways(feed, 's1', { productId: 'product-456' });
  assert.deepEqual(active.map((item) => item.id), ['listing-123']);
});

test('store inventory and inactive giveaway listings are not treated as live giveaways', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s1', 8)],
    detail: (id) => ({
      stream: show(id, 8),
      shop: shopFeed([
        listing('active', 'Live giveaway', { showId: id }),
        listing('inactive', 'Ended giveaway', { showId: id, publicStatus: 'INACTIVE' }),
        listing('store', 'Store-only giveaway', { showId: 'another-show' }),
      ]),
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  await discovery.scan();
  const active = store.all().filter((item) => item.active);
  assert.deepEqual(active.map((item) => item.giveawayId), ['active']);
});

test('a search result does not keep an unchecked old giveaway fresh', async () => {
  const store = tmpStore();
  const old = '2026-03-01T00:00:00.000Z';
  store.putGiveaway({
    id: 'giveaway:s1:old', showId: 's1', giveawayId: 'old', prize: 'Old prize',
    active: true, status: 'active', lastSeenAt: old, lastDetailCheckAt: old,
    firstDiscoveredAt: old,
  });
  const provider = fakeProvider({
    search: () => [show('s1', 8)],
    detail: () => ({ stream: show('s1', 8), shop: shopFeed([]) }),
  });
  const discovery = createDiscovery({
    provider, store, logger: quiet, now: () => Date.parse('2026-03-01T00:30:00Z'),
    config: { maxRequestsPerScan: 2, maxDetailFetches: 0, endedGraceSeconds: 600 },
  });
  await discovery.scan();
  assert.equal(store.getGiveaway('giveaway:s1:old').active, false);
});


test('credit giveaways are accepted only inside an explicitly labeled giveaway section', () => {
  const credit = (id) => ({
    __typename: 'GiveawayNode',
    id,
    eligibilityType: 'ALL',
    credit: { amount: { amount: 5, currency: 'USD' } },
  });
  const feed = {
    edges: [
      { node: credit('store-root') },
      { node: { __typename: 'Section', sectionType: 'PRODUCTS', title: 'Store inventory', contents: { edges: [{ node: credit('store-section') }] } } },
      { node: { __typename: 'Section', sectionType: 'GIVEAWAYS', title: 'Live giveaways', contents: { edges: [{ node: credit('live-credit') }] } } },
    ],
  };
  assert.deepEqual(extractGiveaways(feed, 's1').map((item) => item.id), ['live-credit']);
});


test('prize descriptions improve classification and live entry counts are shown', async () => {
  const store = tmpStore();
  const provider = fakeProvider({
    search: () => [show('s-desc', 12)],
    detail: (id) => ({
      stream: show(id, 12),
      shop: shopFeed([listing('l-desc', 'Mystery item', { showId: id, description: 'Sealed Pokémon booster bundle' })]),
      activeGiveaway: { productId: 'l-desc', entryCount: 23, source: 'giveaway_entry_count_updated' },
    }),
  });
  const discovery = createDiscovery({ provider, store, logger: quiet });
  const result = await discovery.scan();
  assert.equal(result.ok, true);
  const record = store.getGiveaway('giveaway:s-desc:l-desc');
  assert.equal(record.category, CATEGORY.POKEMON);
  assert.equal(record.entryCount, 23);
});

test('all failed live-show searches still expire giveaways older than five minutes', async () => {
  const store = tmpStore();
  const old = '2026-03-01T00:00:00.000Z';
  store.putGiveaway({
    id: 'giveaway:s1:old', showId: 's1', giveawayId: 'old', prize: 'Existing prize',
    active: true, status: 'active', lastSeenAt: old, lastDetailCheckAt: old,
    firstDiscoveredAt: old,
  });
  const provider = {
    name: 'fake',
    get requests() { return 0; },
    async searchLiveShows() { throw new Error('network unavailable'); },
    async getShow() { throw new Error('should not be called'); },
  };
  const discovery = createDiscovery({
    provider, store, logger: quiet, now: () => Date.parse('2026-03-01T00:30:00Z'),
    config: { queries: ['giveaway', 'pokemon giveaway'] },
  });
  const result = await discovery.scan();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'DISCOVERY_UNAVAILABLE');
  assert.equal(store.getGiveaway('giveaway:s1:old').active, false);
  assert.equal(store.getGiveaway('giveaway:s1:old').status, 'ended');
  assert.equal(store.meta.lastScanOkAt, null);
});


test('the default expiry window is exactly five minutes', async () => {
  const store = tmpStore();
  let nowMs = Date.parse('2026-03-01T00:00:00Z');
  const provider = fakeProvider({
    search: () => [],
    detail: () => null,
  });
  const discovery = createDiscovery({ provider, store, logger: quiet, now: () => nowMs });
  assert.equal(discovery.config.endedGraceSeconds, 300);
});


test('live-show discovery advances saved search cursors and rotates query order', async () => {
  const store = tmpStore();
  const calls = [];
  let callNumber = 0;
  const provider = {
    name: 'fake',
    requests: 0,
    async searchLiveShows({ query, after }) {
      calls.push({ query, after });
      this.requests += 1;
      callNumber += 1;
      return { shows: [], endCursor: `cursor-${callNumber}`, hasNextPage: true };
    },
    async getShow() { throw new Error('no show details expected'); },
  };
  const discovery = createDiscovery({
    provider, store, logger: quiet,
    config: { queries: ['giveaway', 'pokemon giveaway'], maxRequestsPerScan: 20, discoveryShare: 0.5 },
  });
  await discovery.scan();
  await discovery.scan();
  assert.deepEqual(calls.map((call) => call.query), ['giveaway', 'pokemon giveaway', 'pokemon giveaway', 'giveaway']);
  assert.equal(calls[2].after, 'cursor-2');
  assert.equal(calls[3].after, 'cursor-1');
});


test('verification selection prioritizes buyer and small-room categories, reserves exploration, and remembers empty rooms', async () => {
  const store = tmpStore();
  const shows = [
    show('buyer-large', 450, { title: 'BUYERS APPRECIATION GIVEAWAY' }),
    show('gift-small', 79, { title: '$5 Gift Card giveaway' }),
    show('pokemon-small', 49, { title: 'Pokemon Cards giveaway' }),
    show('other-small', 19, { title: 'Live giveaway' }),
    show('unknown-large', 300, { title: 'Live auction stream' }),
  ];
  const checked = [];
  const provider = fakeProvider({
    search: () => shows,
    detail: (id) => {
      checked.push(id);
      return { stream: show(id, shows.find((item) => item.id === id)?.viewers ?? 1), shop: null };
    },
  });
  const discovery = createDiscovery({
    provider, store, logger: quiet,
    config: { maxRequestsPerScan: 12, maxDetailFetches: 3, recheckNoGiveawaySeconds: 900, explorationShare: 0.2 },
  });

  const first = await discovery.scan();
  assert.equal(first.ok, true);
  assert.deepEqual(checked.sort(), ['buyer-large', 'gift-small', 'unknown-large'].sort());
  assert.equal(first.detailFetches, 3);
  assert.equal(first.detailFetchesByPriority.buyers, 1);
  assert.equal(first.detailFetchesByPriority['gift-cards'], 1);
  assert.equal(first.detailFetchesByPriority.exploration, 1);
  assert.ok(store.meta.verificationHistory['buyer-large']);
  assert.ok(store.meta.verificationHistory['gift-small']);

  checked.length = 0;
  const second = await discovery.scan();
  assert.equal(second.ok, true);
  assert.deepEqual(checked.sort(), ['other-small', 'pokemon-small'].sort());

  checked.length = 0;
  const third = await discovery.scan();
  assert.equal(third.ok, true);
  assert.equal(third.detailFetches, 0);
  assert.deepEqual(checked, []);
});


test('verified giveaway results enforce the requested viewer thresholds', async () => {
  const store = tmpStore();
  const old = new Date(Date.now() - 60 * 60_000).toISOString();
  for (const [id, prize, category, viewers] of [
    ['gift80', '$5 Gift Card', CATEGORY.GIFTCARD, 80],
    ['pokemon50', 'Pokemon Card', CATEGORY.POKEMON, 50],
    ['other20', 'Mystery prize', CATEGORY.OTHER, 20],
  ]) {
    store.putGiveaway({
      id: `giveaway:${id}:old`, showId: id, giveawayId: 'old', prize,
      category, viewers, active: true, status: 'active',
      lastDetailCheckAt: old, lastSeenAt: old, firstDiscoveredAt: old,
    });
  }
  const shows = [
    show('gift80', 80, { title: 'Gift card giveaway' }),
    show('pokemon50', 50, { title: 'Pokemon cards' }),
    show('other20', 20, { title: 'Mystery giveaway' }),
    show('buyer500', 500, { title: 'Buyers Appreciation Giveaway' }),
    show('gift79', 79, { title: '$5 Gift Card giveaway' }),
    show('pokemon49', 49, { title: 'Pokemon cards giveaway' }),
    show('sports49', 49, { title: 'Football Cards giveaway' }),
    show('other19', 19, { title: 'Mystery giveaway' }),
  ];
  const prizes = {
    gift80: '$5 Gift Card',
    pokemon50: 'Pokemon Card',
    other20: 'Mystery prize',
    buyer500: '$25 Buyers Appreciation Giveaway',
    gift79: '$5 Gift Card',
    pokemon49: 'Pokemon Booster Pack',
    sports49: 'Football Card',
    other19: 'Mystery prize',
  };
  const provider = fakeProvider({
    search: () => shows,
    detail: (id) => ({
      stream: shows.find((item) => item.id === id),
      shop: shopFeed([listing(`new-${id}`, prizes[id], { bag: id === 'buyer500', showId: id })]),
    }),
  });
  const discovery = createDiscovery({
    provider, store, logger: quiet,
    config: { maxRequestsPerScan: 100, maxDetailFetches: 20, detailRefreshSeconds: 0 },
  });
  const result = await discovery.scan();
  assert.equal(result.ok, true);
  const active = store.all().filter((item) => item.active);
  const activeShows = new Set(active.map((item) => item.showId));
  assert.deepEqual([...activeShows].sort(), ['buyer500', 'gift79', 'other19', 'pokemon49', 'sports49'].sort());
  assert.equal(store.getGiveaway('giveaway:gift80:old').active, false);
  assert.equal(store.getGiveaway('giveaway:pokemon50:old').active, false);
  assert.equal(store.getGiveaway('giveaway:other20:old').active, false);
});
