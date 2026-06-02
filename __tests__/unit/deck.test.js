'use strict';

const { makeDeck, shuffle } = require('../../lib/poker-logic');

describe('makeDeck', () => {
  test('returns exactly 52 cards', () => {
    expect(makeDeck()).toHaveLength(52);
  });

  test('contains no duplicates', () => {
    const deck = makeDeck();
    expect(new Set(deck).size).toBe(52);
  });

  test('contains all 4 suits × 13 ranks', () => {
    const deck = makeDeck();
    const suits = ['c', 'd', 'h', 's'];
    const ranks = '23456789TJQKA'.split('');
    for (const r of ranks) {
      for (const s of suits) {
        expect(deck).toContain(r + s);
      }
    }
  });

  test('card format is rank+suit (e.g. 2c, Ah, Ts)', () => {
    const deck = makeDeck();
    for (const card of deck) {
      expect(card).toMatch(/^[23456789TJQKA][cdhs]$/);
    }
  });
});

describe('shuffle', () => {
  test('returns the same array reference (in-place)', () => {
    const deck = makeDeck();
    const ref = deck;
    const result = shuffle(deck);
    expect(result).toBe(ref);
  });

  test('returns all 52 cards (no cards lost)', () => {
    const deck = makeDeck();
    const original = [...deck];
    shuffle(deck);
    expect(deck).toHaveLength(52);
    expect([...deck].sort()).toEqual(original.sort());
  });

  test('produces a different order on different calls (probabilistic)', () => {
    const ordersSeen = new Set();
    for (let i = 0; i < 5; i++) {
      const d = makeDeck();
      shuffle(d);
      ordersSeen.add(d.join(','));
    }
    // With 52! possible orderings, 5 shuffles being identical is astronomically unlikely
    expect(ordersSeen.size).toBeGreaterThan(1);
  });
});
