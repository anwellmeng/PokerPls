'use strict';

const { compareScore } = require('../../lib/poker-logic');

describe('compareScore', () => {
  test('higher cat wins', () => {
    expect(compareScore({ cat: 8, tiebreak: [14] }, { cat: 7, tiebreak: [14, 2] })).toBeGreaterThan(0);
  });

  test('lower cat loses', () => {
    expect(compareScore({ cat: 1, tiebreak: [14, 13, 12, 11] }, { cat: 3, tiebreak: [5, 14, 3] })).toBeLessThan(0);
  });

  test('same cat, higher tiebreak[0] wins', () => {
    expect(compareScore({ cat: 4, tiebreak: [14] }, { cat: 4, tiebreak: [13] })).toBeGreaterThan(0);
  });

  test('same cat and all tiebreaks equal → 0 (tie)', () => {
    expect(compareScore({ cat: 5, tiebreak: [14, 13, 12, 11, 9] }, { cat: 5, tiebreak: [14, 13, 12, 11, 9] })).toBe(0);
  });

  test('royal flush beats 9-high straight flush (same cat, higher tiebreak)', () => {
    expect(compareScore({ cat: 8, tiebreak: [14] }, { cat: 8, tiebreak: [9] })).toBeGreaterThan(0);
  });

  test('A-high flush beats K-high flush', () => {
    expect(
      compareScore(
        { cat: 5, tiebreak: [14, 13, 12, 11, 9] },
        { cat: 5, tiebreak: [13, 12, 11, 10, 9] }
      )
    ).toBeGreaterThan(0);
  });

  test('tied on first tiebreak, second decides', () => {
    expect(
      compareScore({ cat: 7, tiebreak: [14, 10] }, { cat: 7, tiebreak: [14, 9] })
    ).toBeGreaterThan(0);
  });

  test('missing tiebreak entry treated as 0', () => {
    expect(compareScore({ cat: 4, tiebreak: [8] }, { cat: 4, tiebreak: [8, 0] })).toBe(0);
  });
});
