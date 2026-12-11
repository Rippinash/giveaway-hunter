import test from 'node:test';
import assert from 'node:assert/strict';

import { compareGiveaways, sortGiveaways, groupByCategory } from '../src/rank.js';
import { CATEGORY, CATEGORY_ORDER } from '../src/classify.js';

const mk = (over = {}) => ({
  id: over.id ?? 'show:1',
  category: over.category ?? CATEGORY.OTHER,
  viewers: over.viewers === undefined ? 10 : over.viewers,
  firstDiscoveredAt: over.firstDiscoveredAt ?? '2026-01-01T00:00:00.000Z',
});

test('category priority is buyer appreciation > gift card > pokemon > needoh > other', () => {
  const sorted = sortGiveaways([
    mk({ id: 'e', category: CATEGORY.OTHER }),
    mk({ id: 'd', category: CATEGORY.NEEDOH }),
    mk({ id: 'c', category: CATEGORY.POKEMON }),
    mk({ id: 'b', category: CATEGORY.GIFTCARD }),
    mk({ id: 'a', category: CATEGORY.BAG }),
  ]);
  assert.deepEqual(
    sorted.map((g) => g.id),
    ['a', 'b', 'c', 'd', 'e'],
  );
});

test('a buyer giveaway with many viewers still outranks a pokemon giveaway with few', () => {
  const bag = mk({ id: 'bag', category: CATEGORY.BAG, viewers: 100 });
  const mon = mk({ id: 'mon', category: CATEGORY.POKEMON, viewers: 2 });
  assert.ok(compareGiveaways(bag, mon) < 0);
  assert.deepEqual(sortGiveaways([mon, bag]).map((g) => g.id), ['bag', 'mon']);
});

test('inside a category the lowest viewer count comes first', () => {
  const sorted = sortGiveaways([
    mk({ id: 'high', viewers: 900 }),
    mk({ id: 'low', viewers: 3 }),
    mk({ id: 'mid', viewers: 44 }),
  ]);
  assert.deepEqual(sorted.map((g) => g.id), ['low', 'mid', 'high']);
});

test('equal viewer counts are broken by the newest discovery first', () => {
  const older = mk({ id: 'older', viewers: 12, firstDiscoveredAt: '2026-01-01T00:00:00.000Z' });
  const newer = mk({ id: 'newer', viewers: 12, firstDiscoveredAt: '2026-06-01T00:00:00.000Z' });
  assert.deepEqual(sortGiveaways([older, newer]).map((g) => g.id), ['newer', 'older']);
});

test('an unknown viewer count never outranks a known low count', () => {
  const known = mk({ id: 'known', viewers: 250 });
  const unknown = mk({ id: 'unknown', viewers: null });
  assert.deepEqual(sortGiveaways([unknown, known]).map((g) => g.id), ['known', 'unknown']);
  assert.ok(compareGiveaways(known, unknown) < 0);
});

test('category order is not a single global viewer-count list', () => {
  const items = [
    mk({ id: 'other-1', category: CATEGORY.OTHER, viewers: 1 }),
    mk({ id: 'gift-9', category: CATEGORY.GIFTCARD, viewers: 900 }),
    mk({ id: 'gift-2', category: CATEGORY.GIFTCARD, viewers: 200 }),
  ];
  assert.deepEqual(sortGiveaways(items).map((g) => g.id), ['gift-2', 'gift-9', 'other-1']);
});

test('groupByCategory preserves the required category order and inner ranking', () => {
  const groups = groupByCategory([
    mk({ id: 'o1', category: CATEGORY.OTHER, viewers: 5 }),
    mk({ id: 'p2', category: CATEGORY.POKEMON, viewers: 80 }),
    mk({ id: 'p1', category: CATEGORY.POKEMON, viewers: 7 }),
    mk({ id: 'b1', category: CATEGORY.BAG, viewers: 300 }),
  ]);
  assert.deepEqual([...groups.keys()], [CATEGORY.BAG, CATEGORY.POKEMON, CATEGORY.OTHER]);
  assert.deepEqual(groups.get(CATEGORY.POKEMON).map((g) => g.id), ['p1', 'p2']);
});

test('every category in the order list is a real category', () => {
  assert.equal(CATEGORY_ORDER.length, 5);
  assert.equal(CATEGORY_ORDER[0], CATEGORY.BAG);
});
