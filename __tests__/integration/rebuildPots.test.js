'use strict';

const { rebuildPots, collectBetsIntoPots } = require('../../lib/game-engine');
const { makePlayer, makeGame } = require('../helpers/gameFactory');

function totalChips(game) {
  return game.pots.reduce((s, p) => s + p.amount, 0);
}

describe('rebuildPots', () => {
  test('all zeros → empty pots', () => {
    const game = makeGame([
      makePlayer('A', 0, true),
      makePlayer('B', 0, true),
    ]);
    rebuildPots(game);
    expect(game.pots).toEqual([]);
  });

  test('heads-up equal bets → single pot with both eligible', () => {
    const game = makeGame([
      makePlayer('A', 50, true),
      makePlayer('B', 50, true),
    ]);
    rebuildPots(game);
    expect(game.pots).toHaveLength(1);
    expect(game.pots[0].amount).toBe(100);
    expect(game.pots[0].eligible.sort()).toEqual(['A', 'B']);
    expect(totalChips(game)).toBe(100);
  });

  test('classic 3-way all-in at different levels creates correct side pots', () => {
    // Alice=50, Bob=100, Carol=200
    const game = makeGame([
      makePlayer('Alice', 50, true),
      makePlayer('Bob', 100, true),
      makePlayer('Carol', 200, true),
    ]);
    rebuildPots(game);

    expect(totalChips(game)).toBe(350);

    // pot 0: 50×3 = 150, all 3 eligible
    const mainPot = game.pots.find((p) => p.eligible.length === 3);
    expect(mainPot).toBeDefined();
    expect(mainPot.amount).toBe(150);

    // pot 1: (100-50)×2 = 100, Bob+Carol eligible
    const pot1 = game.pots.find((p) => p.eligible.length === 2 && p.eligible.includes('Bob'));
    expect(pot1).toBeDefined();
    expect(pot1.amount).toBe(100);

    // pot 2: (200-100)×1 = 100, Carol only eligible
    const pot2 = game.pots.find((p) => p.eligible.length === 1 && p.eligible.includes('Carol'));
    expect(pot2).toBeDefined();
    expect(pot2.amount).toBe(100);

    expect(game.pots).toHaveLength(3);
  });

  test('folded player contributes chips but is not eligible', () => {
    const game = makeGame([
      makePlayer('Alice', 100, false, true), // folded
      makePlayer('Bob', 100, true),
    ]);
    rebuildPots(game);

    expect(totalChips(game)).toBe(200);
    expect(game.pots).toHaveLength(1);
    expect(game.pots[0].eligible).toEqual(['Bob']);
    expect(game.pots[0].amount).toBe(200);
  });

  test('short stack (all-in below big blind) creates two pots', () => {
    // Alice=3, Bob=10, Carol=10
    const game = makeGame([
      makePlayer('Alice', 3, true),
      makePlayer('Bob', 10, true),
      makePlayer('Carol', 10, true),
    ]);
    rebuildPots(game);

    expect(totalChips(game)).toBe(23);

    const mainPot = game.pots.find((p) => p.eligible.length === 3);
    expect(mainPot).toBeDefined();
    expect(mainPot.amount).toBe(9); // 3×3

    const sidePot = game.pots.find((p) => p.eligible.length === 2);
    expect(sidePot).toBeDefined();
    expect(sidePot.amount).toBe(14); // (10-3)×2
  });

  test('folded player partway: 3 players, one folds after committing 50', () => {
    // Alice folded at 50, Bob=200, Carol=300
    const alice = makePlayer('Alice', 50, false, true);
    const bob = makePlayer('Bob', 200, true);
    const carol = makePlayer('Carol', 300, true);
    const game = makeGame([alice, bob, carol]);
    rebuildPots(game);

    expect(totalChips(game)).toBe(550);

    // Level 50: 3 contributors × 50 = 150; eligible = [Bob, Carol] (Alice folded)
    const pot0 = game.pots.find((p) => p.eligible.includes('Bob') && p.eligible.includes('Carol') && !p.eligible.includes('Alice'));
    expect(pot0).toBeDefined();

    // All chips accounted for
    expect(totalChips(game)).toBe(50 + 200 + 300);
  });

  test('rebuildPots can be called multiple times without doubling pots', () => {
    const game = makeGame([
      makePlayer('A', 100, true),
      makePlayer('B', 100, true),
    ]);
    rebuildPots(game);
    rebuildPots(game);
    expect(game.pots).toHaveLength(1);
    expect(game.pots[0].amount).toBe(200);
  });

  test('pots with identical eligibility are merged', () => {
    // Both at same level → should produce 1 merged pot, not 2
    const game = makeGame([
      makePlayer('A', 50, true),
      makePlayer('B', 50, true),
    ]);
    rebuildPots(game);
    expect(game.pots).toHaveLength(1);
  });
});

describe('collectBetsIntoPots', () => {
  test('resets current-round bets to 0 and builds pots from totalCommitted', () => {
    const a = makePlayer('A', 50, true);
    const b = makePlayer('B', 50, true);
    a.bet = 50; // current round bet
    b.bet = 50;
    const game = makeGame([a, b]);
    collectBetsIntoPots(game);
    expect(game.players[0].bet).toBe(0);
    expect(game.players[1].bet).toBe(0);
    expect(game.pots).toHaveLength(1);
    expect(game.pots[0].amount).toBe(100);
  });

  test('does nothing when no current bets (all bet=0)', () => {
    const game = makeGame([
      makePlayer('A', 0, true),
      makePlayer('B', 0, true),
    ]);
    collectBetsIntoPots(game);
    expect(game.pots).toEqual([]);
  });
});
