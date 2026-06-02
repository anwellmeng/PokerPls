'use strict';

const { combinations } = require('../../lib/poker-logic');

describe('combinations', () => {
  test('C(3,2) = 3 results', () => {
    const result = combinations([1, 2, 3], 2);
    expect(result).toHaveLength(3);
    expect(result).toEqual([[1, 2], [1, 3], [2, 3]]);
  });

  test('C(4,2) = 6 results', () => {
    expect(combinations([1, 2, 3, 4], 2)).toHaveLength(6);
  });

  test('C(5,5) = 1 result containing all elements', () => {
    const result = combinations([1, 2, 3, 4, 5], 5);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual([1, 2, 3, 4, 5]);
  });

  test('C(7,5) = 21 results', () => {
    expect(combinations([1, 2, 3, 4, 5, 6, 7], 5)).toHaveLength(21);
  });

  test('C(7,2) = 21 results', () => {
    expect(combinations([1, 2, 3, 4, 5, 6, 7], 2)).toHaveLength(21);
  });

  test('k > arr.length returns empty array', () => {
    expect(combinations([1, 2], 3)).toEqual([]);
  });

  test('k = 0 returns [[]] (one empty combination)', () => {
    expect(combinations([1, 2, 3], 0)).toEqual([[]]);
  });

  test('all combinations have exactly k elements', () => {
    const result = combinations([1, 2, 3, 4, 5], 3);
    for (const combo of result) {
      expect(combo).toHaveLength(3);
    }
  });

  test('all combinations are distinct', () => {
    const result = combinations([1, 2, 3, 4, 5], 3);
    const strings = result.map((c) => c.join(','));
    expect(new Set(strings).size).toBe(strings.length);
  });
});
