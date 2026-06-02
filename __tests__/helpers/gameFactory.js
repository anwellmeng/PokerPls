'use strict';

function makePlayer(id, totalCommitted, inHand, folded = false) {
  return {
    id,
    totalCommitted,
    inHand: inHand && !folded,
    folded,
    bet: 0,
    stack: 0,
    allIn: false,
    hasActed: false,
  };
}

function makeGame(players, opts = {}) {
  return {
    players,
    pots: [],
    currentBet: opts.currentBet || 0,
    bigBlind: opts.bigBlind || 10,
  };
}

module.exports = { makePlayer, makeGame };
