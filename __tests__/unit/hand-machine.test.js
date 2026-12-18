'use strict';

const machine = require('../../lib/hand-machine');
const { makeFullPlayer, makeHandGame } = require('../helpers/gameFactory');

function effectTypes(result) {
  return result.effects.map((e) => e.type);
}

describe('hand-machine: startHand', () => {
  test('deals a normal 3-player hand: blinds posted, hole cards dealt, UTG to act', () => {
    const players = [
      makeFullPlayer('p0', { name: 'P0' }),
      makeFullPlayer('p1', { name: 'P1' }),
      makeFullPlayer('p2', { name: 'P2' }),
    ];
    const game = makeHandGame(players, { dealerIndex: -1, handNumber: 0, inHand: false, stage: 'idle' });

    const result = machine.startHand(game);

    expect(result.ok).toBe(true);
    expect(game.stage).toBe('preflop');
    expect(game.handNumber).toBe(1);
    // dealer advances to seat 0 -> SB seat 1, BB seat 2
    expect(players[1].bet).toBe(5); // small blind
    expect(players[2].bet).toBe(10); // big blind
    expect(game.currentBet).toBe(10);
    // first to act preflop in 3-handed = seat after BB = dealer (seat 0)
    expect(game.currentTurn).toBe('p0');
    // each in-hand player got 2 hole cards (holdem)
    for (const p of players) expect(p.hole).toHaveLength(2);
    expect(effectTypes(result)).toContain('BROADCAST');
  });

  test('refuses to start with fewer than 2 eligible players', () => {
    const players = [
      makeFullPlayer('p0'),
      makeFullPlayer('p1', { sittingOut: true }),
      makeFullPlayer('p2', { sittingOut: true }),
    ];
    const game = makeHandGame(players, { inHand: false, stage: 'idle' });

    const result = machine.startHand(game);

    expect(result.ok).toBe(false);
    expect(game.stage).toBe('idle');
    expect(game.inHand).toBe(false);
    for (const p of players) expect(p.hole).toHaveLength(0);
    expect(effectTypes(result)).toEqual(['LOG', 'BROADCAST']);
  });
});

describe('hand-machine: applyAction validation', () => {
  test('rejects an action when it is not the player\'s turn', () => {
    const players = [
      makeFullPlayer('p0', { bet: 0, stack: 1000 }),
      makeFullPlayer('p1', { bet: 0, stack: 1000 }),
    ];
    const game = makeHandGame(players, { currentTurn: 'p0', currentBet: 0 });
    const before = { stack: players[1].stack, bet: players[1].bet };

    const result = machine.applyAction(game, 'p1', { type: 'call' });

    expect(result.ok).toBe(false);
    expect(result.effects).toEqual([{ type: 'TOAST', playerId: 'p1', message: 'Not your turn.' }]);
    expect(players[1].stack).toBe(before.stack);
    expect(players[1].bet).toBe(before.bet);
  });

  test('rejects a check when facing a bet', () => {
    const players = [makeFullPlayer('p0', { bet: 0 }), makeFullPlayer('p1', { bet: 20 })];
    const game = makeHandGame(players, { currentTurn: 'p0', currentBet: 20 });

    const result = machine.applyAction(game, 'p0', { type: 'check' });

    expect(result.ok).toBe(false);
    expect(result.effects).toHaveLength(1);
    expect(result.effects[0]).toMatchObject({ type: 'TOAST', playerId: 'p0' });
    expect(result.effects[0].message).toMatch(/check/i);
  });

  test('rejects a raise below the minimum', () => {
    const players = [
      makeFullPlayer('p0', { bet: 0, stack: 1000 }),
      makeFullPlayer('p1', { bet: 20, stack: 980 }),
    ];
    const game = makeHandGame(players, { currentTurn: 'p0', currentBet: 20, minRaise: 10 });

    const result = machine.applyAction(game, 'p0', { type: 'raise', amount: 25 });

    expect(result.ok).toBe(false);
    expect(result.effects[0].message).toMatch(/Minimum raise/);
  });
});

describe('hand-machine: applyAction flow', () => {
  test('a fold that leaves one player ends the hand uncontested', () => {
    // Heads-up: p0 dealer/SB (bet 5), p1 BB (bet 10). p0 folds.
    const players = [
      makeFullPlayer('p0', { bet: 5, totalCommitted: 5, stack: 995 }),
      makeFullPlayer('p1', { name: 'P1', bet: 10, totalCommitted: 10, stack: 990 }),
    ];
    const game = makeHandGame(players, { currentTurn: 'p0', currentBet: 10 });

    const result = machine.applyAction(game, 'p0', { type: 'fold' });

    expect(result.ok).toBe(true);
    expect(result.done).toBe(true);
    expect(game.inHand).toBe(false);
    const types = effectTypes(result);
    expect(types).toContain('SAVE_HAND');
    expect(types).toContain('SCHEDULE_NEXT');
    // p1 wins the whole pot (5 + 10 = 15)
    const saveHand = result.effects.find((e) => e.type === 'SAVE_HAND');
    expect(saveHand.winners).toEqual([
      expect.objectContaining({ id: 'p1', amount: 15, handName: 'Uncontested' }),
    ]);
    expect(players[1].stack).toBe(990 + 15);
  });

  test('a full raise reopens the betting round for other active players', () => {
    const players = [
      makeFullPlayer('p0', { bet: 0, stack: 1000, hasActed: false }),
      makeFullPlayer('p1', { bet: 20, stack: 980, hasActed: true }),
      makeFullPlayer('p2', { bet: 20, stack: 980, hasActed: true }),
    ];
    const game = makeHandGame(players, { currentTurn: 'p0', currentBet: 20, minRaise: 10, dealerIndex: 0 });

    const result = machine.applyAction(game, 'p0', { type: 'raise', amount: 40 });

    expect(result.ok).toBe(true);
    expect(game.currentBet).toBe(40);
    expect(game.minRaise).toBe(20); // raiseBy = 40 - 20
    expect(game.lastAggressor).toBe('p0');
    // other active players must act again
    expect(players[1].hasActed).toBe(false);
    expect(players[2].hasActed).toBe(false);
  });
});

describe('hand-machine: street advancement and showdown', () => {
  test('advanceStreet auto-runs the board when everyone is all-in', () => {
    const players = [
      makeFullPlayer('p0', { name: 'P0', hole: ['Ah', 'Kh'], allIn: true, totalCommitted: 500, stack: 0 }),
      makeFullPlayer('p1', { name: 'P1', hole: ['2c', '3d'], allIn: true, totalCommitted: 500, stack: 0 }),
    ];
    // flop already out; deck tail yields turn=9c, river=4s (with burns popped first)
    const game = makeHandGame(players, {
      stage: 'flop',
      community: ['As', 'Ks', '7h'],
      deck: ['4s', '2h', '9c', '5h'],
      dealerIndex: 0,
    });

    const result = machine.advanceStreet(game);

    expect(result.done).toBe(true);
    expect(game.stage).toBe('showdown');
    expect(game.community).toEqual(['As', 'Ks', '7h', '9c', '4s']);
    // turn + river dealt, plus a winner line -> at least 3 LOG effects
    const logs = result.effects.filter((e) => e.type === 'LOG');
    expect(logs.length).toBeGreaterThanOrEqual(3);
    // p0 (two pair A/K) beats p1
    expect(players[0].stack).toBe(1000);
    expect(players[1].stack).toBe(0);
  });

  test('runShowdown splits the pot on a tie', () => {
    const players = [
      makeFullPlayer('p0', { name: 'P0', hole: ['2c', '3c'], totalCommitted: 100, stack: 0, allIn: true }),
      makeFullPlayer('p1', { name: 'P1', hole: ['4d', '5d'], totalCommitted: 100, stack: 0, allIn: true }),
    ];
    // Board is a royal flush in spades -> both players play the board, split.
    const game = makeHandGame(players, {
      stage: 'river',
      community: ['As', 'Ks', 'Qs', 'Js', 'Ts'],
      dealerIndex: 0,
    });

    const result = machine.runShowdown(game);

    expect(game.stage).toBe('showdown');
    expect(players[0].stack).toBe(100);
    expect(players[1].stack).toBe(100);
    expect(result.data.winners).toHaveLength(2);
  });

  test('awardUncontested gives the sole contender every pot (chips conserved)', () => {
    const players = [
      makeFullPlayer('p0', { totalCommitted: 100, folded: true }),
      makeFullPlayer('p1', { totalCommitted: 200, folded: true }),
      makeFullPlayer('p2', { name: 'P2', totalCommitted: 200, folded: false, stack: 0 }),
    ];
    const game = makeHandGame(players, { stage: 'flop', dealerIndex: 0 });

    const result = machine.awardUncontested(game);

    const totalCommitted = 100 + 200 + 200;
    expect(players[2].stack).toBe(totalCommitted); // all chips to sole contender
    expect(result.data.winners[0]).toMatchObject({ id: 'p2', amount: totalCommitted });
  });
});
