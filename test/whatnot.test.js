import test from 'node:test';
import assert from 'node:assert/strict';

import { readActiveGiveaway } from '../src/providers/whatnot.js';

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
