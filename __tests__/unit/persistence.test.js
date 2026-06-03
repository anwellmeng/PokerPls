'use strict';

const fs   = require('fs');
const path = require('path');
const os   = require('os');
const crypto = require('crypto');

// Point the module at a temporary directory so tests never touch the real data/
let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-persist-'));
  process.env.POKER_DATA_DIR = tmpDir;
  process.env.ENCRYPT_HOLE_CARDS = 'false'; // off by default; overridden per test
  // Bust the require cache so each test gets a fresh module state (new _encKey, fresh paths)
  jest.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.POKER_DATA_DIR;
  delete process.env.ENCRYPT_HOLE_CARDS;
});

function getPersistence() {
  return require('../../lib/persistence');
}

// ---------------------------------------------------------------------------
// ensureDataDir
// ---------------------------------------------------------------------------

describe('ensureDataDir', () => {
  test('creates the data directory', () => {
    const p = getPersistence();
    const dir = path.join(tmpDir, 'sub');
    process.env.POKER_DATA_DIR = dir;
    jest.resetModules();
    const p2 = require('../../lib/persistence');
    p2.ensureDataDir();
    expect(fs.existsSync(dir)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// saveLedger / loadLedger
// ---------------------------------------------------------------------------

describe('saveLedger / loadLedger', () => {
  function makeGame(players) {
    return { players };
  }

  test('round-trips player ledger fields', () => {
    const p = getPersistence();
    const game = makeGame([
      { id: 'a', name: 'Alice', boughtIn: 10, stack: 1200 },
      { id: 'b', name: 'Bob',   boughtIn: 20, stack:  800 },
    ]);
    p.saveLedger(game);
    const ledger = p.loadLedger();
    expect(ledger).toHaveLength(2);
    expect(ledger[0]).toMatchObject({ id: 'a', name: 'Alice', boughtIn: 10, stack: 1200 });
    expect(ledger[1]).toMatchObject({ id: 'b', name: 'Bob',   boughtIn: 20, stack:  800 });
  });

  test('second save writes .bak containing the first save content', () => {
    const p = getPersistence();
    const game1 = makeGame([{ id: 'a', name: 'Alice', boughtIn: 10, stack: 1000 }]);
    const game2 = makeGame([{ id: 'a', name: 'Alice', boughtIn: 20, stack:  500 }]);
    p.saveLedger(game1);
    p.saveLedger(game2);

    const bak = JSON.parse(fs.readFileSync(path.join(tmpDir, 'ledger.bak.json'), 'utf8'));
    expect(bak[0].boughtIn).toBe(10);
    expect(bak[0].stack).toBe(1000);

    const current = p.loadLedger();
    expect(current[0].boughtIn).toBe(20);
  });

  test('loadLedger returns null when file absent', () => {
    const p = getPersistence();
    expect(p.loadLedger()).toBeNull();
  });

  test('loadLedger returns null on corrupt JSON', () => {
    fs.writeFileSync(path.join(tmpDir, 'ledger.json'), 'NOT JSON', 'utf8');
    const p = getPersistence();
    expect(p.loadLedger()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// saveGameState / loadGameState (no encryption)
// ---------------------------------------------------------------------------

describe('saveGameState / loadGameState (encryption off)', () => {
  function makeGame(opts = {}) {
    return {
      roomCode: 'TEST',
      players: opts.players || [],
      handNumber: opts.handNumber || 1,
      stage: 'preflop',
      community: ['As', 'Kd', '2h'],
      pots: [{ amount: 100, eligible: ['a'] }],
    };
  }

  test('round-trips game object', () => {
    const p = getPersistence();
    const game = makeGame({
      handNumber: 5,
      players: [
        { id: 'a', name: 'Alice', hole: ['As', 'Kd'], stack: 900, boughtIn: 10, inHand: true },
      ],
    });
    p.saveGameState(game);
    const restored = p.loadGameState();
    expect(restored.handNumber).toBe(5);
    expect(restored.players[0].hole).toEqual(['As', 'Kd']);
    expect(restored.community).toEqual(['As', 'Kd', '2h']);
  });

  test('loadGameState returns null when file absent', () => {
    const p = getPersistence();
    expect(p.loadGameState()).toBeNull();
  });

  test('loadGameState returns null on corrupt JSON', () => {
    fs.writeFileSync(path.join(tmpDir, 'gamestate.json'), '{bad json', 'utf8');
    const p = getPersistence();
    expect(p.loadGameState()).toBeNull();
  });

  test('clearGameState removes the file', () => {
    const p = getPersistence();
    p.saveGameState(makeGame());
    expect(fs.existsSync(path.join(tmpDir, 'gamestate.json'))).toBe(true);
    p.clearGameState();
    expect(fs.existsSync(path.join(tmpDir, 'gamestate.json'))).toBe(false);
  });

  test('clearGameState is a no-op when file absent', () => {
    const p = getPersistence();
    expect(() => p.clearGameState()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// saveGameState / loadGameState (with encryption)
// ---------------------------------------------------------------------------

describe('saveGameState / loadGameState (encryption on)', () => {
  test('hole cards survive encrypt → save → load → decrypt round-trip', () => {
    process.env.ENCRYPT_HOLE_CARDS = 'true';
    jest.resetModules();
    const p = require('../../lib/persistence');

    const game = {
      roomCode: 'ENC1',
      players: [
        { id: 'a', name: 'Alice', hole: ['Ah', 'Kh'], stack: 1000, boughtIn: 10, inHand: true },
        { id: 'b', name: 'Bob',   hole: [],            stack:  500, boughtIn: 10, inHand: false },
      ],
      handNumber: 3,
      stage: 'flop',
      community: ['2c', '3d', '4h'],
      pots: [],
    };
    p.saveGameState(game);

    // The raw file should NOT contain the plaintext cards
    const raw = fs.readFileSync(path.join(tmpDir, 'gamestate.json'), 'utf8');
    expect(raw).not.toContain('Ah');

    const restored = p.loadGameState();
    expect(restored.players[0].hole).toEqual(['Ah', 'Kh']);
    expect(restored.players[1].hole).toEqual([]); // empty array stays unencrypted
  });
});

// ---------------------------------------------------------------------------
// saveTokens / loadTokens
// ---------------------------------------------------------------------------

describe('saveTokens / loadTokens', () => {
  test('round-trips token map', () => {
    const p = getPersistence();
    const tokens = { player1: 'abc123', player2: 'def456' };
    p.saveTokens(tokens);
    expect(p.loadTokens()).toEqual(tokens);
  });

  test('loadTokens returns {} when file absent', () => {
    const p = getPersistence();
    expect(p.loadTokens()).toEqual({});
  });

  test('loadTokens returns {} on corrupt JSON', () => {
    fs.writeFileSync(path.join(tmpDir, 'tokens.json'), 'CORRUPT', 'utf8');
    const p = getPersistence();
    expect(p.loadTokens()).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// appendRebuyHistory
// ---------------------------------------------------------------------------

describe('appendRebuyHistory', () => {
  test('produces valid JSONL — each line parses', () => {
    const p = getPersistence();
    p.appendRebuyHistory({ timestamp: 1000, playerId: 'a', playerName: 'Alice', amount: 500 });
    p.appendRebuyHistory({ timestamp: 2000, playerId: 'b', playerName: 'Bob',   amount: 200 });

    const file = path.join(tmpDir, 'rebuy-history.jsonl');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]);
    expect(first).toMatchObject({ playerId: 'a', playerName: 'Alice', amount: 500 });
    const second = JSON.parse(lines[1]);
    expect(second).toMatchObject({ playerId: 'b', amount: 200 });
  });
});

// ---------------------------------------------------------------------------
// saveOverruleSnapshot / loadOverruleSnapshot / clearOverruleSnapshot
// ---------------------------------------------------------------------------

describe('overrule snapshot lifecycle', () => {
  const snap = { handNumber: 7, winners: [{ id: 'a', amount: 300 }], contenders: [], awardedTo: [] };

  test('save → load round-trip', () => {
    const p = getPersistence();
    p.saveOverruleSnapshot(snap);
    expect(p.loadOverruleSnapshot()).toMatchObject({ handNumber: 7 });
  });

  test('loadOverruleSnapshot returns null when absent', () => {
    const p = getPersistence();
    expect(p.loadOverruleSnapshot()).toBeNull();
  });

  test('clearOverruleSnapshot removes the file', () => {
    const p = getPersistence();
    p.saveOverruleSnapshot(snap);
    p.clearOverruleSnapshot();
    expect(p.loadOverruleSnapshot()).toBeNull();
  });

  test('clearOverruleSnapshot is a no-op when absent', () => {
    const p = getPersistence();
    expect(() => p.clearOverruleSnapshot()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// appendHandHistory
// ---------------------------------------------------------------------------

describe('appendHandHistory', () => {
  const record = {
    handNumber: 1,
    timestamp: 1700000000000,
    gameType: 'holdem',
    community: ['Ah', 'Kd', 'Qs', 'Jc', 'Th'],
    pots: [{ amount: 600, eligible: ['a'] }],
    players: [
      { id: 'a', name: 'Alice', hole: ['As', 'Kh'], finalStack: 1600 },
      { id: 'b', name: 'Bob',   hole: ['2c', '3d'], finalStack:  400 },
    ],
    winners: [{ id: 'a', name: 'Alice', amount: 600, handName: 'Royal Flush' }],
    actions: ['Alice raises to 100', 'Bob calls 100'],
  };

  test('appends a parseable JSON line to .jsonl', () => {
    const p = getPersistence();
    p.appendHandHistory(record);
    const file = path.join(tmpDir, 'hand-history.jsonl');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.handNumber).toBe(1);
    expect(parsed.winners[0].handName).toBe('Royal Flush');
  });

  test('appends human-readable block to .log', () => {
    const p = getPersistence();
    p.appendHandHistory(record);
    const log = fs.readFileSync(path.join(tmpDir, 'hand-history.log'), 'utf8');
    expect(log).toContain('Hand #1');
    expect(log).toContain('Royal Flush');
    expect(log).toContain('Alice raises to 100');
    expect(log).toContain('Alice: 1600');
  });

  test('multiple calls append — file grows, not overwritten', () => {
    const p = getPersistence();
    p.appendHandHistory({ ...record, handNumber: 1 });
    p.appendHandHistory({ ...record, handNumber: 2 });
    const file = path.join(tmpDir, 'hand-history.jsonl');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]).handNumber).toBe(2);
  });
});
