'use strict';

const fs   = require('fs');
const path = require('path');
const os   = require('os');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-persist-int-'));
  process.env.POKER_DATA_DIR = tmpDir;
  process.env.ENCRYPT_HOLE_CARDS = 'false';
  jest.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.POKER_DATA_DIR;
  delete process.env.ENCRYPT_HOLE_CARDS;
});

function makeFreshPlayer(id, name, stack, boughtIn = 10) {
  return {
    id,
    name,
    stack,
    hole: [],
    inHand: false,
    folded: false,
    allIn: false,
    sittingOut: false,
    revealed: false,
    bet: 0,
    totalCommitted: 0,
    hasActed: false,
    connected: true,
    boughtIn,
    needsBigBlindOnReturn: false,
    pendingRebuy: null,
  };
}

function makeFullGame(players) {
  return {
    roomCode: 'INTG',
    pin: '1234',
    gameType: 'holdem',
    startingStack: 1000,
    rate: 100,
    smallBlind: 5,
    bigBlind: 10,
    players,
    hostId: players[0] ? players[0].id : null,
    started: true,
    paused: false,
    ended: false,
    handNumber: 3,
    inHand: true,
    deck: ['2c', '3d'],
    community: ['Ah', 'Kd', 'Qs'],
    pots: [{ amount: 300, eligible: ['p1', 'p2', 'p3'] }],
    stage: 'flop',
    dealerIndex: 0,
    currentTurn: 'p2',
    currentBet: 20,
    minRaise: 10,
    lastAggressor: 'p1',
    actionLog: ['Hand #3 dealt', 'p1 raises to 20'],
    lastShowdown: null,
    previousHandSnapshot: null,
    showdownResult: null,
    countdownEndsAt: null,
  };
}

describe('saveGameState / loadGameState integration', () => {
  test('all player fields survive a round-trip (encryption off)', () => {
    const p = require('../../lib/persistence');
    const players = [
      { ...makeFreshPlayer('p1', 'Alice', 980, 10), hole: ['As', 'Kh'], inHand: true },
      { ...makeFreshPlayer('p2', 'Bob',   960, 10), hole: ['2c', '3d'], inHand: true },
      { ...makeFreshPlayer('p3', 'Carol', 1000, 10), hole: [],           inHand: false, sittingOut: true },
    ];
    const game = makeFullGame(players);
    p.saveGameState(game);
    const restored = p.loadGameState();

    expect(restored.roomCode).toBe('INTG');
    expect(restored.handNumber).toBe(3);
    expect(restored.stage).toBe('flop');
    expect(restored.community).toEqual(['Ah', 'Kd', 'Qs']);
    expect(restored.currentTurn).toBe('p2');

    const [r1, r2, r3] = restored.players;
    expect(r1.hole).toEqual(['As', 'Kh']);
    expect(r1.stack).toBe(980);
    expect(r2.hole).toEqual(['2c', '3d']);
    expect(r3.hole).toEqual([]);
    expect(r3.sittingOut).toBe(true);
  });

  test('all player fields survive a round-trip (encryption on)', () => {
    process.env.ENCRYPT_HOLE_CARDS = 'true';
    jest.resetModules();
    const p = require('../../lib/persistence');

    const players = [
      { ...makeFreshPlayer('p1', 'Alice', 980, 10), hole: ['As', 'Kh'], inHand: true },
      { ...makeFreshPlayer('p2', 'Bob',   960, 10), hole: ['2c', '3d'], inHand: true },
    ];
    const game = makeFullGame(players);
    p.saveGameState(game);

    // Verify raw file is encrypted (no plaintext card strings)
    const raw = fs.readFileSync(path.join(tmpDir, 'gamestate.json'), 'utf8');
    expect(raw).not.toContain('"As"');

    const restored = p.loadGameState();
    expect(restored.players[0].hole).toEqual(['As', 'Kh']);
    expect(restored.players[1].hole).toEqual(['2c', '3d']);
  });
});

describe('saveLedger integration', () => {
  test('captures boughtIn and stack correctly after simulated rebuy', () => {
    const p = require('../../lib/persistence');
    const player = makeFreshPlayer('p1', 'Alice', 1000, 10);
    const game = makeFullGame([player]);

    // Simulate a rebuy: add 500 chips, update boughtIn
    player.stack += 500;
    player.boughtIn += 500 / game.rate; // 5 more dollars

    p.saveLedger(game);
    const ledger = p.loadLedger();

    expect(ledger[0].stack).toBe(1500);
    expect(ledger[0].boughtIn).toBeCloseTo(15, 5);
  });
});
