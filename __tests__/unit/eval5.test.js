'use strict';

const { eval5 } = require('../../lib/poker-logic');

function expectHand(cards, cat, tiebreak, name) {
  const result = eval5(cards);
  expect(result.cat).toBe(cat);
  expect(result.tiebreak).toEqual(tiebreak);
  if (name) expect(result.name).toBe(name);
}

describe('eval5 — Straight Flush (cat 8)', () => {
  test('Royal Flush is still cat 8', () => {
    expectHand(['Ah', 'Kh', 'Qh', 'Jh', 'Th'], 8, [14], 'Straight Flush');
  });

  test('Nine-high straight flush', () => {
    expectHand(['9h', '8h', '7h', '6h', '5h'], 8, [9], 'Straight Flush');
  });

  test('Wheel straight flush (A plays low)', () => {
    expectHand(['5d', '4d', '3d', '2d', 'Ad'], 8, [5], 'Straight Flush');
  });

  test('Wheel straight flush — different card order', () => {
    expectHand(['Ad', '2d', '3d', '4d', '5d'], 8, [5], 'Straight Flush');
  });
});

describe('eval5 — Four of a Kind (cat 7)', () => {
  test('Quad aces with 2 kicker', () => {
    expectHand(['As', 'Ah', 'Ad', 'Ac', '2c'], 7, [14, 2], 'Four of a Kind');
  });

  test('Quad kings with ace kicker', () => {
    expectHand(['Ks', 'Kh', 'Kd', 'Kc', 'As'], 7, [13, 14], 'Four of a Kind');
  });

  test('Quad 2s with 3 kicker', () => {
    expectHand(['2s', '2h', '2d', '2c', '3c'], 7, [2, 3], 'Four of a Kind');
  });
});

describe('eval5 — Full House (cat 6)', () => {
  test('Aces full of kings', () => {
    expectHand(['As', 'Ah', 'Ad', 'Ks', 'Kh'], 6, [14, 13], 'Full House');
  });

  test('Twos full of threes', () => {
    expectHand(['2s', '2h', '2d', '3s', '3h'], 6, [2, 3], 'Full House');
  });

  test('Kings full of 2s', () => {
    expectHand(['Ks', 'Kh', 'Kd', '2s', '2h'], 6, [13, 2], 'Full House');
  });
});

describe('eval5 — Flush (cat 5)', () => {
  test('A-K-Q-J-9 flush (all tiebreaks)', () => {
    expectHand(['As', 'Ks', 'Qs', 'Js', '9s'], 5, [14, 13, 12, 11, 9], 'Flush');
  });

  test('A-K-Q-J-2 flush', () => {
    expectHand(['As', 'Ks', 'Qs', 'Js', '2s'], 5, [14, 13, 12, 11, 2], 'Flush');
  });

  test('tiebreak is all 5 values descending', () => {
    const result = eval5(['7h', '5h', '4h', '3h', '2h']);
    expect(result.cat).toBe(5);
    expect(result.tiebreak).toEqual([7, 5, 4, 3, 2]);
  });
});

describe('eval5 — Straight (cat 4)', () => {
  test('Broadway (A-K-Q-J-T)', () => {
    expectHand(['Ah', 'Kd', 'Qs', 'Jc', 'Th'], 4, [14], 'Straight');
  });

  test('Six-high straight', () => {
    expectHand(['6h', '5d', '4s', '3c', '2h'], 4, [6], 'Straight');
  });

  test('Wheel (A-2-3-4-5) — Ace plays low, tiebreak = 5', () => {
    expectHand(['Ah', '2d', '3s', '4c', '5h'], 4, [5], 'Straight');
  });

  test('Wheel in different card order', () => {
    expectHand(['5h', '4d', '3s', '2c', 'Ah'], 4, [5], 'Straight');
  });

  test('NOT a straight: A-2-3-4-6 (missing 5)', () => {
    const result = eval5(['Ah', '2d', '3s', '4c', '6h']);
    expect(result.cat).toBe(0); // high card
  });
});

describe('eval5 — Three of a Kind (cat 3)', () => {
  test('Trip aces with K-Q kickers', () => {
    expectHand(['As', 'Ah', 'Ad', 'Ks', 'Qh'], 3, [14, 13, 12], 'Three of a Kind');
  });

  test('Trip 2s with K-Q kickers', () => {
    expectHand(['2s', '2h', '2d', 'Ks', 'Qh'], 3, [2, 13, 12], 'Three of a Kind');
  });

  test('kickers are sorted descending', () => {
    const result = eval5(['5s', '5h', '5d', '3c', 'Ah']);
    expect(result.cat).toBe(3);
    expect(result.tiebreak).toEqual([5, 14, 3]);
  });
});

describe('eval5 — Two Pair (cat 2)', () => {
  test('Aces and kings with Q kicker', () => {
    expectHand(['As', 'Ah', 'Ks', 'Kh', 'Qd'], 2, [14, 13, 12], 'Two Pair');
  });

  test('Higher pair listed first regardless of input order', () => {
    expectHand(['2s', '2h', '3s', '3h', 'Ad'], 2, [3, 2, 14], 'Two Pair');
  });

  test('Aces and 2s with K kicker', () => {
    expectHand(['As', 'Ah', '2s', '2h', 'Kd'], 2, [14, 2, 13], 'Two Pair');
  });
});

describe('eval5 — Pair (cat 1)', () => {
  test('Pair of aces with K-Q-J kickers', () => {
    expectHand(['As', 'Ah', 'Ks', 'Qd', 'Jh'], 1, [14, 13, 12, 11], 'Pair');
  });

  test('Pair of 2s with K-Q-J kickers', () => {
    expectHand(['2s', '2h', 'Ks', 'Qd', 'Jh'], 1, [2, 13, 12, 11], 'Pair');
  });

  test('kickers sorted descending', () => {
    const result = eval5(['3s', '3h', '2c', '5d', 'Ah']);
    expect(result.cat).toBe(1);
    expect(result.tiebreak).toEqual([3, 14, 5, 2]);
  });
});

describe('eval5 — High Card (cat 0)', () => {
  test('A-K-Q-J-9 off-suit', () => {
    expectHand(['As', 'Kd', 'Qh', 'Js', '9c'], 0, [14, 13, 12, 11, 9], 'High Card');
  });

  test('7-5-4-3-2 off-suit', () => {
    expectHand(['7s', '5d', '4h', '3s', '2c'], 0, [7, 5, 4, 3, 2], 'High Card');
  });
});

describe('eval5 — edge cases', () => {
  test('pair is not two pair or trips', () => {
    const result = eval5(['5s', '5h', 'Kd', 'Qh', 'Jc']);
    expect(result.cat).toBe(1);
  });

  test('flush beats straight when both possible in 5 cards', () => {
    // These 5 cards form a straight AND a flush (straight flush already tested above)
    // 5 same-suit sequential cards = straight flush (cat 8), already covered
    // Here: suited but not sequential
    const result = eval5(['As', '2s', '4s', '7s', '9s']);
    expect(result.cat).toBe(5); // flush, not straight
  });

  test('return value always has cat, tiebreak, and name', () => {
    const result = eval5(['As', '2h', '4d', '7c', '9s']);
    expect(result).toHaveProperty('cat');
    expect(result).toHaveProperty('tiebreak');
    expect(result).toHaveProperty('name');
    expect(Array.isArray(result.tiebreak)).toBe(true);
  });
});
