import test from 'node:test';
import assert from 'node:assert/strict';

import { createWhatnotProvider, readActiveGiveaway } from '../src/providers/whatnot.js';

const quiet = { info() {} };

test('an entry-count update identifies the exact giveaway already running', async () => {
  class FakeWebSocket {
    constructor() {
      queueMicrotask(() => this.onopen?.());
    }

    send(raw) {
      const [, ref, topic] = JSON.parse(raw);
      queueMicrotask(() => {
        this.onmessage?.({
          data: JSON.stringify([
            ref,
            ref,
            topic,
            'giveaway_entry_count_updated',
            { productId: 'product-102', entryCount: 17 },
          ]),
        });
      });
    }

    close() {}
  }

  const active = await readActiveGiveaway(
    '123e4567-e89b-12d3-a456-426614174000',
    { WebSocketImpl: FakeWebSocket, timeoutMs: 100, logger: quiet },
  );

  assert.deepEqual(active, {
    productId: 'product-102',
    source: 'giveaway_entry_count_updated',
    entryCount: 17,
  });
});


test('provider uses a RUNNING giveaway listing and returns its prize description', async () => {
  const showId = '123e4567-e89b-12d3-a456-426614174000';
  const listing = {
    __typename: 'ListingNode',
    id: 'listing-1',
    productId: 'product-1',
    title: 'Buyers Giveaway',
    description: 'A sealed Pokémon booster bundle',
    status: 'RUNNING',
    transactionType: 'GIVEAWAY',
    publicStatus: 'ACTIVE',
    activeLivestreamId: showId,
    transactionProps: { giveaway: { buyerAppreciation: true } },
  };
  const fetchImpl = async (_url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('query LiveShop')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            liveShop: {
              feed: {
                objects: {
                  edges: [{ node: { __typename: 'FeedEntity', object: listing } }],
                },
              },
            },
          },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        data: {
          liveStream: {
            id: showId,
            title: 'Test live show',
            status: 'PLAYING',
            activeViewers: 12,
            user: { username: 'seller' },
          },
        },
      }),
    };
  };
  const provider = createWhatnotProvider({ fetchImpl, logger: quiet, minGap: 0 });
  const result = await provider.getShow(showId);
  assert.equal(result.activeGiveaway.source, 'running_listing_status');
  assert.equal(result.activeGiveaway.productId, 'product-1');
  assert.equal(result.shop.edges[0].node.object.description, 'A sealed Pokémon booster bundle');
});


test('search pagination accepts a saved cursor and exposes the next cursor', async () => {
  let seenVariables;
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    seenVariables = body.variables;
    return {
      ok: true,
      json: async () => ({ data: { search: { objects: {
        totalCount: 100,
        pageInfo: { hasNextPage: true, endCursor: 'cursor-next' },
        edges: [],
      } } } }),
    };
  };
  const provider = createWhatnotProvider({ fetchImpl, logger: quiet, minGap: 0 });
  const result = await provider.searchLiveShows({ query: 'giveaway', pages: 1, after: 'cursor-saved' });
  assert.equal(seenVariables.after, 'cursor-saved');
  assert.equal(result.endCursor, 'cursor-next');
  assert.equal(result.hasNextPage, true);
});
