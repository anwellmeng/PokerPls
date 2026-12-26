'use strict';

// Loads and validates an optional personal customization pack from a private directory
// OUTSIDE the repository and static web root. Never mounted over HTTP.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const PUBLIC_ROOT = path.join(REPO_ROOT, 'public');
const CONFIG_NAME = 'custom.local.json';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const MAX_STRING_LEN = 300;
const MAX_LIST_ITEMS = 100;
const MAX_COOLDOWN_MS = 600_000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_FILENAME = /^[^/\\\0]+$/;

const IMAGE_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const AUDIO_TYPES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

const ALLOWED_TOP_KEYS = new Set([
  'branding', 'labels', 'handNames', 'tauntCooldownMs',
  'taunts', 'quickChat', 'avatars', 'backgrounds',
]);

const ALLOWED_BRANDING_KEYS = new Set([
  'appName', 'subtitle', 'landingTitle', 'hostTitle',
  'playerTitle', 'yourTurnTabPrefix', 'avatarPickerLabel',
]);

const ALLOWED_LABEL_KEYS = new Set([
  'fold', 'check', 'call', 'bet', 'raise', 'raiseTo', 'min', 'halfPot', 'pot',
  'allIn', 'allInConfirm', 'sitOut', 'sitBack', 'reveal', 'rebuy', 'taunts',
  'quickChat', 'startHand',
  'preCheckFold', 'preCheck', 'preFold', 'preCall',
  'yourTurn', 'playerToAct', 'waitingToStart', 'handComplete', 'betweenHands',
  'paused', 'gameOver', 'stageIdle', 'stagePaused', 'stageEnded', 'pausedWait',
  'waitingNextHand', 'allInStatus', 'foldedStatus', 'nextHandIn',
  'showdownWinner', 'showdownWinners', 'returnToLobby',
  'hostMenu', 'tableMenu', 'invite', 'admin', 'game', 'backToGame', 'act',
  'chat', 'actionLog', 'soundOn', 'soundOff', 'pause', 'resume', 'endGame',
  'endAfterHand', 'cancelEnd', 'bringIn', 'adminPanel', 'themeSection',
  'themeLabel', 'messagePlaceholder', 'send', 'loadOlder', 'close', 'done',
  'copyInvite', 'copyCode', 'share', 'joinTable', 'createTable', 'rejoinSeat',
  'freeCheckFoldMsg', 'freeCheckFoldConfirm', 'sitOutHandMsg', 'sitOutHandConfirm',
  'endGameHandMsg', 'endGameHandConfirm', 'endGameNowMsg', 'endGameNowConfirm',
  'overruleMsg', 'overruleConfirm', 'rebuyDialogLabel', 'rebuyConfirm', 'cancel',
  'statusLeaving', 'statusOffline', 'statusFolded', 'statusAllIn', 'statusOut', 'statusBet',
  'muteReactions', 'unmuteReactions', 'hideBubbles', 'showBubbles', 'noAvatar',
]);

const ALLOWED_HAND_KEYS = new Set([
  'royalFlush', 'straightFlush', 'quads', 'fullHouse', 'flush', 'straight',
  'trips', 'twoPair', 'pair', 'highCard', 'pairPreflop', 'highCardPreflop',
]);

const CLASSIC_BG = Object.freeze({ id: 'classic', label: 'Classic', pageId: null, feltId: null });

function isWithin(target, parent) {
  const rel = path.relative(parent, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveWithExistingParent(inputPath) {
  let current = path.resolve(inputPath);
  const trailing = [];
  while (true) {
    if (fs.existsSync(current)) {
      const real = fs.realpathSync(current);
      return trailing.length ? path.join(real, ...trailing.reverse()) : real;
    }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(inputPath);
    trailing.push(path.basename(current));
    current = parent;
  }
}

function findGitRoot(resolvedPath) {
  let current = resolvedPath;
  if (fs.existsSync(current) && !fs.statSync(current).isDirectory()) {
    current = path.dirname(current);
  }
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function assertPrivateDir(candidatePath, isExplicit) {
  const resolved = resolveWithExistingParent(candidatePath);
  const repoReal = resolveWithExistingParent(REPO_ROOT);
  const publicReal = resolveWithExistingParent(PUBLIC_ROOT);
  if (isWithin(resolved, publicReal) || isWithin(resolved, repoReal)) {
    throw new Error(
      `Invalid custom directory "${candidatePath}": must be outside the PokerPls repository and public/ folder. ` +
      'Move your pack to ~/.pokerpls/custom/ (or set POKERPLS_CUSTOM_DIR to a private folder outside any Git repo).'
    );
  }
  const gitRoot = findGitRoot(resolved);
  if (gitRoot) {
    throw new Error(
      `Invalid custom directory "${candidatePath}": resolves inside a Git repository (${gitRoot}). ` +
      'Keep personal files outside any Git working tree.'
    );
  }
  if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Invalid custom directory "${candidatePath}": path exists but is not a directory.`);
  }
  if (isExplicit && !fs.existsSync(resolved)) {
    throw new Error(`POKERPLS_CUSTOM_DIR "${candidatePath}" does not exist.`);
  }
  return resolved;
}

function validateStringMap(raw, allowedKeys, sectionName) {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`custom.local.json: "${sectionName}" must be an object.`);
  }
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!allowedKeys.has(key)) {
      throw new Error(`custom.local.json: unknown key "${sectionName}.${key}".`);
    }
    if (typeof value !== 'string') {
      throw new Error(`custom.local.json: "${sectionName}.${key}" must be a string.`);
    }
    if (value.length > MAX_STRING_LEN) {
      throw new Error(`custom.local.json: "${sectionName}.${key}" exceeds ${MAX_STRING_LEN} characters.`);
    }
    if (value.length > 0) out[key] = value;
  }
  return out;
}

function validateShortString(value, fieldName, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`custom.local.json: "${fieldName}" is required.`);
    return '';
  }
  if (typeof value !== 'string') {
    throw new Error(`custom.local.json: "${fieldName}" must be a string.`);
  }
  if (value.length > MAX_STRING_LEN) {
    throw new Error(`custom.local.json: "${fieldName}" exceeds ${MAX_STRING_LEN} characters.`);
  }
  return value;
}

function validateId(id, seen, sectionName) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) {
    throw new Error(`custom.local.json: "${sectionName}" item id must match /^[A-Za-z0-9_-]{1,64}$/.`);
  }
  if (seen.has(id)) {
    throw new Error(`custom.local.json: duplicate id "${id}" in "${sectionName}".`);
  }
  seen.add(id);
  return id;
}

function matchesMagic(buffer, ext) {
  if (buffer.length < 4) return false;
  switch (ext) {
    case '.png':
      return buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    case '.jpg':
    case '.jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.gif':
      return buffer.slice(0, 6).toString('ascii') === 'GIF87a' || buffer.slice(0, 6).toString('ascii') === 'GIF89a';
    case '.webp':
      return buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
    case '.wav':
      return buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WAVE';
    case '.ogg':
      return buffer.slice(0, 4).toString('ascii') === 'OggS';
    case '.mp3':
      return buffer.slice(0, 3).toString('ascii') === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    case '.m4a':
      return buffer.length >= 8 && buffer.slice(4, 8).toString('ascii') === 'ftyp';
    default:
      return false;
  }
}

function loadCustomPack(options = {}) {
  const envDir = options.customDir !== undefined ? options.customDir : process.env.POKERPLS_CUSTOM_DIR;
  const isExplicit = Boolean(envDir);
  const rawDir = isExplicit ? envDir : path.join(os.homedir(), '.pokerpls', 'custom');
  const warn = options.warn || ((msg) => console.warn('[custom-pack] ' + msg));

  if (!isExplicit && !fs.existsSync(rawDir)) return null;
  const realRoot = assertPrivateDir(rawDir, isExplicit);
  const configPath = path.join(realRoot, CONFIG_NAME);
  if (!fs.existsSync(configPath)) return null;

  const realConfigPath = fs.realpathSync(configPath);
  if (!isWithin(realConfigPath, realRoot)) {
    throw new Error(`custom.local.json must reside inside ${realRoot} (symlink escape rejected).`);
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(realConfigPath, 'utf8'));
  } catch (err) {
    throw new Error(
      `Failed to parse ${CONFIG_NAME}: ${err.message}. ` +
      'Fix the JSON syntax or remove custom.local.json to start PokerPls in stock mode.'
    );
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${CONFIG_NAME} must contain a JSON object. Remove it to start in stock mode.`);
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      throw new Error(`${CONFIG_NAME}: unknown top-level key "${key}".`);
    }
  }

  const branding = validateStringMap(raw.branding, ALLOWED_BRANDING_KEYS, 'branding');
  const labels = validateStringMap(raw.labels, ALLOWED_LABEL_KEYS, 'labels');
  const handNames = validateStringMap(raw.handNames, ALLOWED_HAND_KEYS, 'handNames');

  let tauntCooldownMs = 3000;
  if (raw.tauntCooldownMs !== undefined) {
    if (typeof raw.tauntCooldownMs !== 'number' || !Number.isFinite(raw.tauntCooldownMs) ||
        raw.tauntCooldownMs < 0 || raw.tauntCooldownMs > MAX_COOLDOWN_MS) {
      throw new Error(`${CONFIG_NAME}: "tauntCooldownMs" must be a finite number between 0 and ${MAX_COOLDOWN_MS}.`);
    }
    tauntCooldownMs = Math.round(raw.tauntCooldownMs);
  }

  const mediaMap = new Map(); // opaqueId -> { realPath, realCategory, mime, maxBytes, ext }

  function registerMedia(category, filename, kind) {
    if (!filename) return null;
    if (typeof filename !== 'string' || !SAFE_FILENAME.test(filename) || filename === '.' || filename === '..') {
      throw new Error(`${CONFIG_NAME}: invalid ${category} filename (use a plain filename inside ${category}/, no paths or URLs).`);
    }
    const ext = path.extname(filename).toLowerCase();
    const typeMap = kind === 'audio' ? AUDIO_TYPES : IMAGE_TYPES;
    const maxBytes = kind === 'audio' ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES;
    const mime = typeMap[ext];
    if (!mime) {
      throw new Error(`${CONFIG_NAME}: unsupported ${kind} format "${ext}" in ${category}/. Allowed: ${Object.keys(typeMap).join(', ')}.`);
    }
    const categoryDir = path.join(realRoot, category);
    if (!fs.existsSync(categoryDir)) {
      warn(`Missing ${category}/ directory for "${filename}"; omitting media.`);
      return null;
    }
    const realCategory = fs.realpathSync(categoryDir);
    if (!isWithin(realCategory, realRoot)) {
      throw new Error(`${category}/ must reside inside the private custom directory (symlink escape rejected).`);
    }
    const candidate = path.join(realCategory, filename);
    if (!fs.existsSync(candidate)) {
      warn(`Missing ${category}/${filename}; omitting media.`);
      return null;
    }
    const realPath = fs.realpathSync(candidate);
    if (!isWithin(realPath, realCategory)) {
      throw new Error(`${category}/${filename} resolves outside ${category}/ (symlink escape rejected).`);
    }
    const stat = fs.statSync(realPath);
    if (!stat.isFile()) {
      warn(`${category}/${filename} is not a regular file; omitting media.`);
      return null;
    }
    if (stat.size === 0 || stat.size > maxBytes) {
      warn(`${category}/${filename} size (${stat.size} bytes) out of bounds (max ${maxBytes}); omitting media.`);
      return null;
    }
    const header = Buffer.alloc(16);
    const fd = fs.openSync(realPath, 'r');
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    if (!matchesMagic(header, ext)) {
      warn(`${category}/${filename} contents do not match ${ext} format; omitting media.`);
      return null;
    }
    const id = 'm_' + crypto.randomBytes(12).toString('hex');
    mediaMap.set(id, { realPath, realCategory, mime, maxBytes, ext });
    return id;
  }

  // Avatars
  const avatars = [];
  if (raw.avatars !== undefined) {
    if (!Array.isArray(raw.avatars) || raw.avatars.length > MAX_LIST_ITEMS) {
      throw new Error(`${CONFIG_NAME}: "avatars" must be an array (max ${MAX_LIST_ITEMS}).`);
    }
    const seen = new Set();
    for (const item of raw.avatars) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`${CONFIG_NAME}: each avatar entry must be an object.`);
      }
      const id = validateId(item.id, seen, 'avatars');
      const label = validateShortString(item.label, `avatars.${id}.label`) || id;
      const imageId = registerMedia('avatars', item.file, 'image');
      if (imageId) avatars.push({ id, label, imageId });
    }
  }

  // Backgrounds (Classic is always first)
  const backgrounds = [{ ...CLASSIC_BG }];
  if (raw.backgrounds !== undefined) {
    if (!Array.isArray(raw.backgrounds) || raw.backgrounds.length > MAX_LIST_ITEMS) {
      throw new Error(`${CONFIG_NAME}: "backgrounds" must be an array (max ${MAX_LIST_ITEMS}).`);
    }
    const seen = new Set(['classic']);
    for (const item of raw.backgrounds) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`${CONFIG_NAME}: each background entry must be an object.`);
      }
      if (item.id === 'classic') {
        const label = validateShortString(item.label, 'backgrounds.classic.label');
        if (label) backgrounds[0].label = label;
        continue;
      }
      const id = validateId(item.id, seen, 'backgrounds');
      const label = validateShortString(item.label, `backgrounds.${id}.label`) || id;
      const pageId = registerMedia('backgrounds', item.page, 'image');
      const feltId = registerMedia('backgrounds', item.felt, 'image');
      if (pageId || feltId) backgrounds.push({ id, label, pageId, feltId });
    }
  }

  // Taunts / reactions
  const taunts = [];
  if (raw.taunts !== undefined) {
    if (!Array.isArray(raw.taunts) || raw.taunts.length > MAX_LIST_ITEMS) {
      throw new Error(`${CONFIG_NAME}: "taunts" must be an array (max ${MAX_LIST_ITEMS}).`);
    }
    const seen = new Set();
    for (const item of raw.taunts) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`${CONFIG_NAME}: each taunt entry must be an object.`);
      }
      const id = validateId(item.id, seen, 'taunts');
      const label = validateShortString(item.label, `taunts.${id}.label`);
      const text = validateShortString(item.text, `taunts.${id}.text`);
      const imageId = registerMedia('taunts', item.image, 'image');
      const soundId = registerMedia('sounds', item.sound, 'audio');
      if (label || text || imageId || soundId) {
        taunts.push({ id, label: label || text || id, text, imageId, soundId });
      }
    }
  }

  // Quick chat
  const quickChat = [];
  if (raw.quickChat !== undefined) {
    if (!Array.isArray(raw.quickChat) || raw.quickChat.length > MAX_LIST_ITEMS) {
      throw new Error(`${CONFIG_NAME}: "quickChat" must be an array (max ${MAX_LIST_ITEMS}).`);
    }
    for (const line of raw.quickChat) {
      if (typeof line !== 'string') {
        throw new Error(`${CONFIG_NAME}: each "quickChat" entry must be a string.`);
      }
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.length > MAX_STRING_LEN) {
        throw new Error(`${CONFIG_NAME}: quickChat line exceeds ${MAX_STRING_LEN} characters.`);
      }
      quickChat.push(trimmed);
    }
  }

  const avatarIds = new Set(avatars.map(a => a.id));
  const backgroundIds = new Set(backgrounds.map(b => b.id));
  const tauntIds = new Set(taunts.map(t => t.id));

  function getClientConfig() {
    return {
      branding: { ...branding },
      labels: { ...labels },
      handNames: { ...handNames },
      tauntCooldownMs,
      taunts: taunts.map(t => ({
        id: t.id,
        label: t.label,
        text: t.text,
        imageId: t.imageId,
        soundId: t.soundId,
      })),
      quickChat: [...quickChat],
      avatars: avatars.map(a => ({ id: a.id, label: a.label, imageId: a.imageId })),
      backgrounds: backgrounds.map(b => ({
        id: b.id,
        label: b.label,
        pageId: b.pageId,
        feltId: b.feltId,
      })),
    };
  }

  function readMedia(mediaId) {
    if (typeof mediaId !== 'string') return null;
    const entry = mediaMap.get(mediaId);
    if (!entry) return null;
    try {
      const realPath = fs.realpathSync(entry.realPath);
      if (!isWithin(realPath, entry.realCategory)) return null;
      const stat = fs.statSync(realPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > entry.maxBytes) return null;
      const buffer = fs.readFileSync(realPath);
      if (buffer.length > entry.maxBytes || !matchesMagic(buffer, entry.ext)) return null;
      return { mime: entry.mime, buffer };
    } catch {
      return null;
    }
  }

  return {
    tauntCooldownMs,
    hasAvatar: id => typeof id === 'string' && avatarIds.has(id),
    hasBackground: id => typeof id === 'string' && backgroundIds.has(id),
    hasTaunt: id => typeof id === 'string' && tauntIds.has(id),
    defaultTheme: 'classic',
    getClientConfig,
    readMedia,
    summary: () => ({
      avatars: avatars.length,
      backgrounds: backgrounds.length,
      taunts: taunts.length,
      quickChat: quickChat.length,
      media: mediaMap.size,
    }),
  };
}

module.exports = {
  loadCustomPack,
  assertPrivateDir,
  MAX_IMAGE_BYTES,
  MAX_AUDIO_BYTES,
  CLASSIC_BG,
};
