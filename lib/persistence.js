'use strict';

const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const DATA_DIR           = process.env.POKER_DATA_DIR || path.join(__dirname, '..', 'data');
const LEDGER_FILE        = () => path.join(DATA_DIR, 'ledger.json');
const LEDGER_BAK         = () => path.join(DATA_DIR, 'ledger.bak.json');
const GAMESTATE_FILE     = () => path.join(DATA_DIR, 'gamestate.json');
const TOKENS_FILE        = () => path.join(DATA_DIR, 'tokens.json');
const REBUY_HISTORY      = () => path.join(DATA_DIR, 'rebuy-history.jsonl');
const OVERRULE_FILE      = () => path.join(DATA_DIR, 'overrule-snapshot.json');
const HAND_HISTORY_JSONL = () => path.join(DATA_DIR, 'hand-history.jsonl');
const HAND_HISTORY_LOG   = () => path.join(DATA_DIR, 'hand-history.log');
const ENC_KEY_FILE       = () => path.join(DATA_DIR, '.encryption-key');

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// Atomic write — prevents partial-file corruption on crash mid-write
// ---------------------------------------------------------------------------

function atomicWrite(filePath, content) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

// ---------------------------------------------------------------------------
// AES-256-CBC encryption for hole cards
// ---------------------------------------------------------------------------

let _encKey = null;

function getEncKey() {
  if (_encKey) return _encKey;
  const keyFile = ENC_KEY_FILE();
  if (fs.existsSync(keyFile)) {
    _encKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
  } else {
    _encKey = crypto.randomBytes(32);
    atomicWrite(keyFile, _encKey.toString('hex'));
  }
  return _encKey;
}

function encryptHoles(holeArray, key) {
  const iv      = crypto.randomBytes(16);
  const cipher  = crypto.createCipheriv('aes-256-cbc', key, iv);
  const payload = Buffer.concat([
    cipher.update(JSON.stringify(holeArray), 'utf8'),
    cipher.final(),
  ]);
  return { __enc: true, iv: iv.toString('hex'), data: payload.toString('hex') };
}

function decryptHoles(envelope, key) {
  const iv       = Buffer.from(envelope.iv, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const plain    = Buffer.concat([
    decipher.update(Buffer.from(envelope.data, 'hex')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8'));
}

function shouldEncrypt() {
  return process.env.ENCRYPT_HOLE_CARDS !== 'false';
}

// ---------------------------------------------------------------------------
// Ledger (Items 1 & 3)
// ---------------------------------------------------------------------------

function saveLedger(game) {
  const ledger = game.players.concat(game.departed || []).map((p) => ({
    id:       p.id,
    name:     p.name,
    boughtIn: p.boughtIn,
    cashedOut: p.cashedOut || 0,
    stack:    p.stack,
  }));
  const content = JSON.stringify(ledger, null, 2);
  const ledgerFile = LEDGER_FILE();
  if (fs.existsSync(ledgerFile)) {
    fs.copyFileSync(ledgerFile, LEDGER_BAK());
  }
  atomicWrite(ledgerFile, content);
}

function loadLedger() {
  try {
    const f = LEDGER_FILE();
    if (!fs.existsSync(f)) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Full game state (Item 2)
// ---------------------------------------------------------------------------

function saveGameState(game) {
  const snapshot = JSON.parse(JSON.stringify(game)); // deep clone
  if (snapshot.clock && !snapshot.paused) snapshot.clockSavedAt = Date.now();
  if (shouldEncrypt()) {
    const key = getEncKey();
    for (const p of snapshot.players) {
      if (p.hole && p.hole.length > 0) {
        p.hole = encryptHoles(p.hole, key);
      }
    }
  }
  atomicWrite(GAMESTATE_FILE(), JSON.stringify(snapshot));
}

function loadGameState() {
  try {
    const f = GAMESTATE_FILE();
    if (!fs.existsSync(f)) return null;
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (shouldEncrypt()) {
      const key = getEncKey();
      for (const p of raw.players) {
        if (p.hole && p.hole.__enc) {
          p.hole = decryptHoles(p.hole, key);
        }
      }
    }
    return raw;
  } catch {
    return null;
  }
}

function clearGameState() {
  try { fs.unlinkSync(GAMESTATE_FILE()); } catch { /* ignore ENOENT */ }
}

// ---------------------------------------------------------------------------
// Tokens (Item 6)
// ---------------------------------------------------------------------------

function saveTokens(tokens) {
  atomicWrite(TOKENS_FILE(), JSON.stringify(tokens, null, 2));
}

function loadTokens() {
  try {
    const f = TOKENS_FILE();
    if (!fs.existsSync(f)) return {};
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Rebuy history (Item 3)
// ---------------------------------------------------------------------------

function appendRebuyHistory({ timestamp, playerId, playerName, amount }) {
  const line = JSON.stringify({ timestamp, playerId, playerName, amount }) + '\n';
  fs.appendFileSync(REBUY_HISTORY(), line, 'utf8');
}

// ---------------------------------------------------------------------------
// Overrule snapshot (Item 4)
// ---------------------------------------------------------------------------

function saveOverruleSnapshot(snapshot) {
  atomicWrite(OVERRULE_FILE(), JSON.stringify(snapshot, null, 2));
}

function loadOverruleSnapshot() {
  try {
    const f = OVERRULE_FILE();
    if (!fs.existsSync(f)) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

function clearOverruleSnapshot() {
  try { fs.unlinkSync(OVERRULE_FILE()); } catch { /* ignore ENOENT */ }
}

// ---------------------------------------------------------------------------
// Hand history (Item 5)
// ---------------------------------------------------------------------------

function appendHandHistory({ handNumber, timestamp, gameType, community, pots,
                              players, winners, actions }) {
  const record = { handNumber, timestamp, gameType, community, pots, players, winners, actions };
  fs.appendFileSync(HAND_HISTORY_JSONL(), JSON.stringify(record) + '\n', 'utf8');

  const dt      = new Date(timestamp).toISOString();
  const potStr  = pots.map((p) => p.amount).join(' + ');
  const winStr  = winners.map((w) => `${w.name} (${w.handName}, +${w.amount})`).join(', ');
  const lines   = [
    `\n--- Hand #${handNumber} | ${dt} | ${gameType} ---`,
    `Community: ${community.length ? community.join(' ') : '(none)'}`,
    `Pots: ${potStr || '0'}`,
    `Winners: ${winStr}`,
    'Actions:',
    ...actions.map((a) => `  ${a}`),
    'Stacks after:',
    ...players.map((p) => `  ${p.name}: ${p.finalStack}`),
  ];
  fs.appendFileSync(HAND_HISTORY_LOG(), lines.join('\n') + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  ensureDataDir,
  // ledger
  saveLedger,
  loadLedger,
  // game state
  saveGameState,
  loadGameState,
  clearGameState,
  // tokens
  saveTokens,
  loadTokens,
  // rebuy history
  appendRebuyHistory,
  // overrule snapshot
  saveOverruleSnapshot,
  loadOverruleSnapshot,
  clearOverruleSnapshot,
  // hand history
  appendHandHistory,
  // exposed for testing
  encryptHoles,
  decryptHoles,
  getEncKey,
};

// Write the final balances before clearing the active game. A retry after an
// interruption replaces the same receipt, never another table's settlement.
function saveSettlement(record) {
  const file = path.join(DATA_DIR, 'settlement-' + record.gameId + '.json');
  atomicWrite(file, JSON.stringify(record, null, 2));
}

module.exports.saveSettlement = saveSettlement;

module.exports.appendCorrection = function appendCorrection(record) {
  const file = path.join(DATA_DIR, 'corrections.jsonl');
  fs.appendFileSync(file, JSON.stringify({ ...record, timestamp: Date.now() }) + '\n');
};

// Store cosmetic choices separately by gameId so theme/avatar updates never
// overwrite gamestate.json or touch wall-clock turn timer timestamps.
const COSMETICS_FILE = (gameId) => path.join(DATA_DIR, 'cosmetics-' + gameId + '.json');

module.exports.saveCosmetics = function saveCosmetics(gameId, data) {
  if (!gameId) return;
  atomicWrite(COSMETICS_FILE(gameId), JSON.stringify(data));
};

module.exports.loadCosmetics = function loadCosmetics(gameId) {
  if (!gameId) return { theme: 'classic', avatars: {} };
  try {
    const f = COSMETICS_FILE(gameId);
    if (!fs.existsSync(f)) return { theme: 'classic', avatars: {} };
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    return {
      theme: typeof raw?.theme === 'string' ? raw.theme : 'classic',
      avatars: raw?.avatars && typeof raw.avatars === 'object' && !Array.isArray(raw.avatars) ? raw.avatars : {},
    };
  } catch {
    return { theme: 'classic', avatars: {} };
  }
};

module.exports.clearCosmetics = function clearCosmetics(gameId) {
  if (!gameId) return;
  try { fs.unlinkSync(COSMETICS_FILE(gameId)); } catch { /* ignore ENOENT */ }
};
