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

// Full player object matching server.js freshPlayer(), for hand-machine tests.
function makeFullPlayer(id, opts = {}) {
  return {
    id,
    name: opts.name || id,
    stack: opts.stack ?? 1000,
    hole: opts.hole || [],
    inHand: opts.inHand ?? true,
    folded: opts.folded ?? false,
    allIn: opts.allIn ?? false,
    sittingOut: opts.sittingOut ?? false,
    revealed: opts.revealed ?? false,
    bet: opts.bet ?? 0,
    totalCommitted: opts.totalCommitted ?? 0,
    hasActed: opts.hasActed ?? false,
    connected: true,
    boughtIn: opts.boughtIn ?? 10,
    needsBigBlindOnReturn: opts.needsBigBlindOnReturn ?? false,
    pendingRebuy: null,
  };
}

// Full game object with every hand-state field the state machine touches.
function makeHandGame(players, opts = {}) {
  return {
    players,
    pots: opts.pots || [],
    currentBet: opts.currentBet ?? 0,
    bigBlind: opts.bigBlind ?? 10,
    smallBlind: opts.smallBlind ?? 5,
    minRaise: opts.minRaise ?? 10,
    lastAggressor: opts.lastAggressor ?? null,
    currentTurn: opts.currentTurn ?? null,
    stage: opts.stage ?? 'preflop',
    inHand: opts.inHand ?? true,
    handNumber: opts.handNumber ?? 1,
    dealerIndex: opts.dealerIndex ?? 0,
    gameType: opts.gameType ?? 'holdem',
    community: opts.community || [],
    deck: opts.deck || [],
    actionLog: [],
    showdownResult: null,
    countdownEndsAt: null,
    previousHandSnapshot: null,
    lastShowdown: null,
    started: true,
    paused: false,
    ended: false,
  };
}

module.exports = { makePlayer, makeGame, makeFullPlayer, makeHandGame };
