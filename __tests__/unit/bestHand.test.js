'use strict';

const { bestHand, bestHandWithCards, describeHand } = require('../../lib/poker-logic');

describe('bestHand — Hold\'em', () => {
  test('uses both hole cards to make royal flush', () => {
    const result = bestHand(['Ah', 'Kh'], ['Qh', 'Jh', 'Th', '2c', '3d'], 'holdem');
    expect(result.cat).toBe(8);
    expect(result.tiebreak).toEqual([14]);
  });

  test('board plays when it is the best hand', () => {
    // hole cards cannot improve the board royal flush
    const result = bestHand(['2c', '7d'], ['Ah', 'Kh', 'Qh', 'Jh', 'Th'], 'holdem');
    expect(result.cat).toBe(8);
    expect(result.tiebreak).toEqual([14]);
  });

  test('quads using hole pair + board pair', () => {
    // Ac Ad on board As Ah Kc Qd Jh → quad aces with K kicker
    const result = bestHand(['Ac', 'Ad'], ['As', 'Ah', 'Kc', 'Qd', 'Jh'], 'holdem');
    expect(result.cat).toBe(7);
    expect(result.tiebreak).toEqual([14, 13]);
  });

  test('selects best of all 21 combos', () => {
    // 7h on board makes a 7-high SF; wheel SF would be lower
    const result = bestHand(['Ah', '2h'], ['3h', '4h', '5h', '6h', '7h'], 'holdem');
    expect(result.cat).toBe(8);
    expect(result.tiebreak[0]).toBe(7); // 7-high SF, not 5-high
  });

  test('full house over straight', () => {
    const result = bestHand(['As', 'Ah'], ['Ad', 'Kh', 'Kd', 'Qs', 'Jc'], 'holdem');
    expect(result.cat).toBe(6); // full house Aces full of Kings
    expect(result.tiebreak).toEqual([14, 13]);
  });
});

describe('bestHand — Omaha (exactly 2 hole + 3 community)', () => {
  test('uses 2 hole + 3 community to make best straight flush', () => {
    // [Ah,Kh] + [Th,9h,8h] = SF king-high ... wait Th 9h 8h = T-high SF? No: A K T 9 8 in hearts — not sequential
    // [Ah,Kh] + [Qh,Jh,Th] = royal flush (cat 8, tiebreak 14)
    // community has Qh Jh Th 9h 8h — hole Ah Kh Qh Jh
    // best 2+3: [Ah,Kh]+[Qh,Jh,Th] = royal, OR [Qh,Jh]+[Th,9h,8h] = SF queen-high
    const result = bestHand(['Ah', 'Kh', 'Qh', 'Jh'], ['Th', '9h', '8h', '2c', '3d'], 'omaha');
    expect(result.cat).toBe(8);
    expect(result.tiebreak[0]).toBeGreaterThanOrEqual(9); // at least 9-high SF
  });

  test('best hold\'em hand (5 cards) is not achievable if it uses wrong hole count', () => {
    // hole: 4 clubs. community: 5 clubs. If Omaha allowed all 4 hole cards, we'd get a royal flush.
    // But legally only 2+3 is allowed. The best legal 2+3 is still a flush (cat 5) or SF if combo lines up.
    // hole: [2c, 3c, 4c, 5c], community: [6c, 7c, 8c, Kd, Qd]
    // Legal SF: [2c,3c]+[6c,7c,8c] = 8-high SF; [4c,5c]+[6c,7c,8c] = 8-high SF; [3c,4c]+[5c,6c,7c] = 7-high SF
    // Best = 8-high SF
    const result = bestHand(['2c', '3c', '4c', '5c'], ['6c', '7c', '8c', 'Kd', 'Qd'], 'omaha');
    expect(result.cat).toBe(8);
    expect(result.tiebreak[0]).toBe(8); // 8-high SF is best legal 2+3 combo
  });

  test('cannot use 0 hole cards (board-only best is illegal in Omaha)', () => {
    // board is a royal flush, but hole cards are off-suit and non-matching
    // hole: [2d, 3s], community: [Ah, Kh, Qh, Jh, Th]
    // best legal 2+3: [2d,3s]+any 3 of the royal board → not a flush (different suits)
    // best legal result: straight (e.g. [2d]+... wait — 2 hole + 3 community, 2d and 3s + Ah Kh Qh = high card A)
    // [2d,3s]+[Ah,Qh,Jh] = A Q J 3 2 off-suit = high card
    // Best possible with 2 non-heart hole cards: any combo is just high card or pair at best
    const result = bestHand(['2d', '3s'], ['Ah', 'Kh', 'Qh', 'Jh', 'Th'], 'omaha');
    expect(result.cat).toBeLessThan(8); // cannot be SF (board plays alone is illegal)
  });

  test('chooses best from all C(4,2)*C(5,3) = 60 combinations', () => {
    // hole: [Ac, Kc, Qc, Jc], community: [Tc, 9c, 8c, 2d, 3d]
    // [Ac,Kc]+[Tc,9c,8c] = T-high SF... no: A K T 9 8 = not sequential (K missing Q J)
    // Actually [Qc,Jc]+[Tc,9c,8c] = Q-high SF (Q J T 9 8 of clubs)
    // [Kc,Qc]+[Jc,... wait Jc not in community
    // community has Tc 9c 8c 2d 3d
    // [Ac,Kc]+[Tc,9c,8c] = {A,K,T,9,8} — not a run (gap at Q,J) = flush, cat 5, tiebreak [14,13,10,9,8]
    // [Qc,Jc]+[Tc,9c,8c] = {Q,J,T,9,8} = SF, tiebreak [12]
    // [Kc,Jc]+[Tc,9c,8c] = {K,J,T,9,8} = flush (gap at Q), cat 5
    // [Ac,Qc]+[Tc,9c,8c] = {A,Q,T,9,8} = flush, cat 5
    // [Kc,Qc]+[Tc,9c,8c] = {K,Q,T,9,8} = flush (no J), cat 5
    // [Ac,Jc]+[Tc,9c,8c] = {A,J,T,9,8} = flush (no Q K), cat 5
    // Best = [Qc,Jc]+[Tc,9c,8c] → SF 12-high
    const result = bestHand(['Ac', 'Kc', 'Qc', 'Jc'], ['Tc', '9c', '8c', '2d', '3d'], 'omaha');
    expect(result.cat).toBe(8);
    expect(result.tiebreak[0]).toBe(12); // Q-high SF
  });
});

describe('bestHandWithCards & describeHand', () => {
  test('returns the exact 5 winning cards for Hold\'em and Omaha', () => {
    const he = bestHandWithCards(['Ah', 'Kh'], ['Qh', 'Jh', 'Th', '2c', '3d'], 'holdem');
    expect(he.cat).toBe(8);
    expect(he.cards).toHaveLength(5);
    expect(new Set(he.cards)).toEqual(new Set(['Ah', 'Kh', 'Qh', 'Jh', 'Th']));

    const om = bestHandWithCards(['Ac', 'Kc', 'Qc', 'Jc'], ['Tc', '9c', '8c', '2d', '3d'], 'omaha');
    expect(om.cat).toBe(8);
    expect(new Set(om.cards)).toEqual(new Set(['Qc', 'Jc', 'Tc', '9c', '8c']));
  });

  test('describes preflop Hold\'em, flop+ Hold\'em, and Omaha hands accurately', () => {
    expect(describeHand(['As', 'Ah'], [], 'holdem')).toBe('Pair of Aces');
    expect(describeHand(['Kd', '9c'], [], 'holdem')).toBe('King high');
    expect(describeHand(['6c', '6d'], [], 'holdem')).toBe('Pair of 6s');
    expect(describeHand(['As', 'Ah', 'Kd', '9c'], [], 'omaha')).toBeNull();
    expect(describeHand(['Ah', 'Kh'], ['Qh', 'Jh', 'Th'], 'holdem')).toBe('Royal Flush');
    expect(describeHand(['As', 'Kd'], ['Ac', 'Ks', '2h'], 'holdem')).toBe('Two Pair · A & K');
    expect(describeHand(['As', 'Ad'], ['Ah', 'Kh', 'Kd', '2c', '3d'], 'holdem')).toBe('Full House · A/K');
    expect(describeHand(['2d', '3s', '4c', '5c'], ['Ah', 'Kh', 'Qh', 'Jh', 'Th'], 'omaha')).not.toBe('Royal Flush');
  });
});
