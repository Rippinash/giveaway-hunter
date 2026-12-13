import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyGiveaway, detectFlags, CATEGORY } from '../src/classify.js';

test('buyer appreciation and buyer giveaway phrasings land in BAG', () => {
  for (const prize of [
    'Buyer Appreciation Giveaway',
    'BUYERS APPRECIATION',
    'Buyer Giveaway',
    'Buyers Givey',
    'zBuyer Givvy',
  ]) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.BAG, prize);
  }
});

test('a plain bag never falsely matches buyer appreciation', () => {
  for (const prize of ['Goodie bag', 'Mystery bag', 'Tote bag', 'Bag of chips']) {
    assert.equal(detectFlags(prize).bag, false, prize);
    assert.notEqual(classifyGiveaway({ prize }), CATEGORY.BAG, prize);
  }
});

test('gift cards classify as gift card at any value, sealed or not', () => {
  for (const prize of [
    '$5 Whatnot Gift Card',
    '$1 gift card',
    'Gift Card Givvy',
    'Amazon gift card $25',
    'Visa Gift Card',
    'gift certificate',
  ]) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.GIFTCARD, prize);
  }
});

test('pokemon prizes classify as pokemon, including singles and slabs', () => {
  for (const prize of [
    'FREE POKEMON BOOSTER PACK',
    'Pokémon Elite Trainer Box',
    'PSA 10 Charizard Pokemon card',
  ]) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.POKEMON, prize);
  }
});

test('needoh prizes classify as needoh', () => {
  for (const prize of ['NeeDoh Nice Cube', 'Needoh giggle ball', 'Nee Doh Dream Drop']) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.NEEDOH, prize);
  }
});

test('unrecognized prizes fall through to other', () => {
  for (const prize of ['As seen on show', 'GIVVY', 'mystery box', '']) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.OTHER, prize);
  }
});

test('priority order resolves overlapping text: bag beats gift card', () => {
  assert.equal(classifyGiveaway({ prize: 'Buyer Appreciation $5 Whatnot Gift Card' }), CATEGORY.BAG);
});

test('priority order resolves overlapping text: gift card beats pokemon', () => {
  assert.equal(classifyGiveaway({ prize: 'Pokemon gift card' }), CATEGORY.GIFTCARD);
});

test('priority order resolves overlapping text: pokemon beats needoh', () => {
  assert.equal(classifyGiveaway({ prize: 'Pokemon NeeDoh bundle' }), CATEGORY.POKEMON);
});

test('prize descriptions are used when the listing title is vague', () => {
  assert.equal(classifyGiveaway({ prize: 'Mystery item', description: 'A sealed Pokémon booster bundle' }), CATEGORY.POKEMON);
  assert.equal(classifyGiveaway({ prize: 'Surprise', description: '$10 Amazon gift card' }), CATEGORY.GIFTCARD);
});

test('show title and tags are used when the prize text is vague', () => {
  assert.equal(classifyGiveaway({ prize: 'GIVVY', showTitle: 'Pokemon rip night' }), CATEGORY.POKEMON);
  assert.equal(classifyGiveaway({ prize: 'GIVVY', showTitle: 'Live sale', tags: ['NeeDoh'] }), CATEGORY.NEEDOH);
});

test('multiple prize items are all considered', () => {
  assert.equal(
    classifyGiveaway({ prize: ['Mystery box', '$25 Whatnot Gift Card'] }),
    CATEGORY.GIFTCARD,
  );
});

test('accented Pokemon text still matches', () => {
  assert.equal(classifyGiveaway({ prize: 'POKÉMON booster pack' }), CATEGORY.POKEMON);
});

test('generic trading-card terms do not misclassify Magic the Gathering as Pokemon', () => {
  for (const prize of [
    'FREE MTG SINGLE WITH A CHANCE AT A REALITY FRACTURE BOOSTER BOX!',
    'Magic the Gathering TCG booster pack',
    'PSA 10 graded trading card',
  ]) {
    assert.equal(classifyGiveaway({ prize }), CATEGORY.OTHER, prize);
  }
});
