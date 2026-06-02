'use strict';

const { bettingComplete } = require('../../lib/game-engine');
const { makePlayer, makeGame } = require('../helpers/gameFactory');

function setActed(player, bet, hasActed = true) {
  player.bet = bet;
  player.hasActed = hasActed;
  return player;
}

describe('bettingComplete', () => {
  test('only 1 player still in hand → true', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, false, true); // folded
    const game = makeGame([a, b], { currentBet: 0 });
    expect(bettingComplete(game)).toBe(true);
  });

  test('2 players both acted and matched currentBet → true', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, true);
    setActed(a, 20);
    setActed(b, 20);
    const game = makeGame([a, b], { currentBet: 20 });
    expect(bettingComplete(game)).toBe(true);
  });

  test('2 players but one has not acted → false', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, true);
    setActed(a, 20);
    setActed(b, 20, false); // has not acted
    const game = makeGame([a, b], { currentBet: 20 });
    expect(bettingComplete(game)).toBe(false);
  });

  test('bets mismatch currentBet → false', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, true);
    setActed(a, 10);
    setActed(b, 10);
    const game = makeGame([a, b], { currentBet: 20 }); // b hasn't matched
    game.players[1].bet = 10;
    expect(bettingComplete(game)).toBe(false);
  });

  test('all active players are all-in → true (canAct is empty)', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, true);
    a.allIn = true;
    b.allIn = true;
    const game = makeGame([a, b], { currentBet: 50 });
    expect(bettingComplete(game)).toBe(true);
  });

  test('one active player can act, has acted and matched → true', () => {
    const a = makePlayer('A', 0, true);
    const b = makePlayer('B', 0, true);
    b.allIn = true;
    setActed(a, 100);
    const game = makeGame([a, b], { currentBet: 100 });
    expect(bettingComplete(game)).toBe(true);
  });

  test('after a raise, others reset hasActed → false', () => {
    const a = makePlayer('A', 0, true); // raised, acted
    const b = makePlayer('B', 0, true); // hasn't re-acted
    a.hasActed = true;
    a.bet = 30;
    b.hasActed = false; // reset by raise
    b.bet = 10;
    const game = makeGame([a, b], { currentBet: 30 });
    expect(bettingComplete(game)).toBe(false);
  });

  test('preflop: BB posted but hasActed=false (BB has option) → false', () => {
    const sb = makePlayer('SB', 0, true);
    const bb = makePlayer('BB', 0, true);
    sb.bet = 5;
    sb.hasActed = true;  // SB called/completed
    bb.bet = 10;
    bb.hasActed = false; // BB hasn't acted yet (option not yet taken)
    const game = makeGame([sb, bb], { currentBet: 10 });
    expect(bettingComplete(game)).toBe(false);
  });

  test('zero players → true (edge: empty game)', () => {
    const game = makeGame([], { currentBet: 0 });
    expect(bettingComplete(game)).toBe(true);
  });
});
