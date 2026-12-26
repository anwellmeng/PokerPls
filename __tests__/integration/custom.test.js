'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { openTable } = require('../helpers/tableHarness');
const { loadCustomPack } = require('../../lib/custom-pack');
const stockConfig = require('../../public/custom/config');

// Tiny valid 1x1 PNG and tiny valid PCM WAV for synthetic test fixtures only.
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
  '0000000d49444154789c6360f8cf00000201010040c2155f0000000049454e44ae426082',
  'hex'
);
function tinyWav() {
  const b = Buffer.alloc(44 + 40);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 40, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(40, 40);
  return b;
}

function makeFixturePack(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokerpls-custom-test-'));
  for (const sub of ['avatars', 'backgrounds', 'taunts', 'sounds']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'avatars', 'av1.png'), TINY_PNG);
  fs.writeFileSync(path.join(dir, 'avatars', 'av2.png'), TINY_PNG);
  fs.writeFileSync(path.join(dir, 'backgrounds', 'page.png'), TINY_PNG);
  fs.writeFileSync(path.join(dir, 'backgrounds', 'felt.png'), TINY_PNG);
  fs.writeFileSync(path.join(dir, 'taunts', 'react.png'), TINY_PNG);
  fs.writeFileSync(path.join(dir, 'sounds', 'ping.wav'), tinyWav());
  const cfg = {
    branding: { appName: 'SYNTH_BRAND_MARKER' },
    labels: { fold: 'SYNTH_FOLD_MARKER' },
    tauntCooldownMs: 3000,
    taunts: [
      { id: 't1', label: 'Ping', text: 'SYNTH_TAUNT_MARKER', image: 'react.png', sound: 'ping.wav' },
      { id: 't2', label: 'Plain', text: 'Plain line' },
    ],
    quickChat: ['SYNTH_QUICK_MARKER'],
    avatars: [
      { id: 'av1', label: 'One', file: 'av1.png' },
      { id: 'av2', label: 'Two', file: 'av2.png' },
    ],
    backgrounds: [
      { id: 'classic', label: 'Classic', page: '', felt: '' },
      { id: 'night', label: 'Night', page: 'page.png', felt: 'felt.png' },
    ],
    ...overrides,
  };
  fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify(cfg, null, 2));
  return dir;
}

function listen(client, event) {
  const got = [];
  client.socket.on(event, data => got.push(data));
  return got;
}

describe('shipped stock distribution defaults', () => {
  test('public/custom/config.js ships empty lists and no demo media directories', () => {
    expect(stockConfig.taunts).toEqual([]);
    expect(stockConfig.quickChat).toEqual([]);
    expect(stockConfig.avatars).toEqual([]);
    expect(stockConfig.backgrounds).toEqual([{ id: 'classic', label: 'Classic', page: '', felt: '' }]);
    expect(stockConfig.branding).toEqual({});
    expect(stockConfig.labels).toEqual({});
    expect(stockConfig.handNames).toEqual({});
    const customDir = path.join(__dirname, '../../public/custom');
    for (const sub of ['avatars', 'backgrounds', 'taunts', 'sounds']) {
      expect(fs.existsSync(path.join(customDir, sub))).toBe(false);
    }
  });

  test('custom.example.json is valid JSON outside public/', () => {
    const raw = fs.readFileSync(path.join(__dirname, '../../custom.example.json'), 'utf8');
    const parsed = JSON.parse(raw);
    expect(Array.isArray(parsed.taunts)).toBe(true);
    expect(Array.isArray(parsed.avatars)).toBe(true);
    expect(Array.isArray(parsed.backgrounds)).toBe(true);
  });
});

describe('private custom pack loader validation', () => {
  const tempDirs = [];
  afterEach(() => {
    while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  });

  test('returns null when config file is missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokerpls-empty-'));
    tempDirs.push(dir);
    expect(loadCustomPack({ customDir: dir })).toBeNull();
  });

  test('rejects paths inside the repository, public/, or any Git working tree', () => {
    const repo = path.resolve(__dirname, '../..');
    expect(() => loadCustomPack({ customDir: repo })).toThrow(/outside the PokerPls repository/);
    expect(() => loadCustomPack({ customDir: path.join(repo, 'public') })).toThrow(/outside the PokerPls repository/);

    const fakeRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'pokerpls-git-'));
    tempDirs.push(fakeRepo);
    fs.mkdirSync(path.join(fakeRepo, '.git'));
    const sub = path.join(fakeRepo, 'nested');
    fs.mkdirSync(sub);
    expect(() => loadCustomPack({ customDir: sub })).toThrow(/Git repository/);
  });

  test('rejects malformed JSON, unknown keys, duplicate ids, bad types, and disallowed extensions', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokerpls-bad-'));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, 'custom.local.json'), '{not json');
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/Failed to parse custom\.local\.json/);

    fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify({ rogueKey: true }));
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/unknown top-level key/);

    fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify({
      taunts: [{ id: 'dup', text: 'a' }, { id: 'dup', text: 'b' }],
    }));
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/duplicate id/);

    fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify({ tauntCooldownMs: -5 }));
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/tauntCooldownMs/);

    fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify({
      avatars: [{ id: 'x', file: 'evil.svg' }],
    }));
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/unsupported image format/);
  });

  test('rejects symlink escapes and warns cleanly on missing or invalid media', () => {
    const dir = makeFixturePack();
    tempDirs.push(dir);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pokerpls-outside-'));
    tempDirs.push(outside);
    const outsideFile = path.join(outside, 'secret.png');
    fs.writeFileSync(outsideFile, TINY_PNG);
    fs.symlinkSync(outsideFile, path.join(dir, 'avatars', 'escape.png'));

    const cfgPath = path.join(dir, 'custom.local.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.avatars.push({ id: 'esc', file: 'escape.png' });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));
    expect(() => loadCustomPack({ customDir: dir })).toThrow(/symlink escape/);

    fs.unlinkSync(path.join(dir, 'avatars', 'escape.png'));
    cfg.avatars.pop();
    cfg.avatars.push({ id: 'missing', file: 'missing.png' });
    fs.writeFileSync(path.join(dir, 'custom.local.json'), JSON.stringify(cfg));
    const warnings = [];
    const pack = loadCustomPack({ customDir: dir, warn: m => warnings.push(m) });
    expect(warnings.some(w => w.includes('missing.png'))).toBe(true);
    expect(pack.hasAvatar('missing')).toBe(false);
    expect(pack.hasAvatar('av1')).toBe(true);
  });

  test('exposes only opaque media IDs and never leaks filenames or paths', () => {
    const dir = makeFixturePack();
    tempDirs.push(dir);
    const pack = loadCustomPack({ customDir: dir });
    const serialized = JSON.stringify(pack.getClientConfig());
    expect(serialized).not.toContain(dir);
    expect(serialized).not.toContain('av1.png');
    expect(serialized).not.toContain('page.png');
    expect(serialized).not.toContain('react.png');
    expect(serialized).not.toContain('ping.wav');
  });
});

describe('table authorization, private delivery, and gameplay protection', () => {
  let room, packDir, customPack;
  beforeEach(() => {
    jest.useFakeTimers();
    packDir = makeFixturePack();
    customPack = loadCustomPack({ customDir: packDir, warn: () => {} });
    room = openTable({ customPack });
  });
  afterEach(() => {
    room.close();
    jest.useRealTimers();
    fs.rmSync(packDir, { recursive: true, force: true });
  });

  test('unapproved table stays completely stock with zero markers in game:state or gamestate.json', () => {
    const [h, g] = room.seats();
    const stranger = room.client('join', { name: 'X', pin: 'wrong' });
    expect(h.send('custom:config')).toEqual({ ok: true, enabled: false });
    expect(g.send('custom:config')).toEqual({ ok: true, enabled: false });
    expect(stranger.send('custom:config')).toEqual({ ok: true, enabled: false });
    const rawState = JSON.stringify(h.state);
    expect(rawState).not.toContain('SYNTH_');
    expect(rawState).not.toContain('avatar');
    expect(rawState).not.toContain('theme');
    const saved = fs.readFileSync(path.join(room.folder, 'gamestate.json'), 'utf8');
    expect(saved).not.toContain('SYNTH_');
    expect(saved).not.toContain('av1');
    expect(room.table.enableCustom('WRONG').ok).toBe(false);
  });

  test('local approval unlocks eligible seats only, serves bounded media, and revokes on disable/kick/restart/end', () => {
    const [h, g] = room.seats();
    const stranger = room.client('join', { name: 'X', pin: 'wrong' });
    const readyHost = listen(h, 'custom:ready');
    const revokedGuest = listen(g, 'custom:revoked');

    expect(room.table.enableCustom(h.state.roomCode)).toEqual(expect.objectContaining({ ok: true }));
    expect(readyHost).toEqual([{ enabled: true }]);
    expect(stranger.send('custom:config')).toEqual({ ok: true, enabled: false });

    const cfg = g.send('custom:config');
    expect(cfg.enabled).toBe(true);
    expect(cfg.config.labels.fold).toBe('SYNTH_FOLD_MARKER');
    const avatarMediaId = cfg.config.avatars[0].imageId;
    const mediaOk = g.send('custom:media', { id: avatarMediaId });
    expect(mediaOk.ok).toBe(true);
    expect(mediaOk.mime).toBe('image/png');
    expect(stranger.send('custom:media', { id: avatarMediaId }).ok).toBe(false);
    expect(g.send('custom:media', { id: 'nonexistent' }).ok).toBe(false);

    // Post-seat avatar and host theme persist separately.
    const gStateEvents = listen(g, 'custom:state');
    expect(g.send('custom:setAvatar', { id: 'av2' })).toEqual({ ok: true, id: 'av2' });
    expect(g.send('custom:setAvatar', { id: 'bogus' }).ok).toBe(false);
    h.send('admin:theme', { id: 'night' });
    expect(gStateEvents.at(-1)).toEqual({
      enabled: true,
      theme: 'night',
      avatars: { [g.me.id]: 'av2' },
    });

    // Host transfer retains sharing for the same gameId.
    h.send('admin:transferHost', { toPlayerId: g.me.id });
    expect(room.table.customStatus().sharingEnabled).toBe(true);

    // Disable revokes immediately.
    room.table.disableCustom();
    expect(revokedGuest.length).toBeGreaterThanOrEqual(1);
    expect(g.send('custom:config')).toEqual({ ok: true, enabled: false });
    expect(g.send('custom:media', { id: avatarMediaId }).ok).toBe(false);

    // Restart requires re-approval, then restores saved cosmetics.
    room.restart();
    const h2 = room.client('reconnect', h.reply);
    const g2 = room.client('reconnect', g.reply);
    expect(h2.send('custom:config')).toEqual({ ok: true, enabled: false });
    expect(room.table.enableCustom(h2.state.roomCode).ok).toBe(true);
    expect(g2.send('custom:config').state).toEqual({
      theme: 'night',
      avatars: { [g2.me.id]: 'av2' },
    });

    // Kicking revokes the kicked player only.
    const kickedRevoked = listen(h2, 'custom:revoked');
    g2.send('admin:kick', { playerId: h2.me.id });
    expect(kickedRevoked.length).toBeGreaterThanOrEqual(1);
    expect(h2.send('custom:config')).toEqual({ ok: true, enabled: false });
    expect(g2.send('custom:config').enabled).toBe(true);

    // Ending game revokes everyone.
    g2.send('admin:end', {});
    expect(room.table.customStatus().sharingEnabled).toBe(false);
    expect(g2.send('custom:config')).toEqual({ ok: true, enabled: false });
  });

  test('taunts reach only authorized seats, are rate limited, and leave game state untouched', () => {
    const [h, g] = room.seats();
    const stranger = room.client('join', { name: 'X', pin: 'wrong' });
    h.send('admin:start');
    const atHost = listen(h, 'table:taunt');
    const atStranger = listen(stranger, 'table:taunt');
    const errors = listen(g, 'game:toast');

    // Before approval: ignored.
    g.send('table:taunt', { id: 't1' });
    expect(atHost).toHaveLength(0);

    room.table.enableCustom(h.state.roomCode);
    const { revision, clock } = h.state;
    g.send('table:taunt', { id: 't1' });
    expect(atHost).toEqual([{ playerId: g.me.id, id: 't1' }]);
    expect(atStranger).toHaveLength(0);

    g.send('table:taunt', { id: 't1' });
    expect(errors).toHaveLength(1);
    expect(h.state.revision).toBe(revision);
    expect(h.state.clock).toEqual(clock);

    jest.advanceTimersByTime(3000);
    g.send('table:taunt', { id: 't1' });
    expect(atHost).toHaveLength(2);
  });

  test('regression: theme and avatar changes never bump revision, break in-flight calls, or reset turn clock', () => {
    const [h, g] = room.seats();
    room.table.enableCustom(h.state.roomCode);
    h.send('admin:start');

    const actor = [h, g].find(c => c.state.currentTurn === c.me.id);
    const capturedRev = actor.state.revision;
    const capturedTurn = actor.state.clock.number;
    const initialRegular = actor.state.clock.regularMs;
    const gamestateBefore = fs.readFileSync(path.join(room.folder, 'gamestate.json'), 'utf8');

    // Advance 8 seconds into the turn, then change theme and avatar.
    jest.advanceTimersByTime(8000);
    h.send('admin:theme', { id: 'night' });
    g.send('custom:setAvatar', { id: 'av1' });

    // gamestate.json and revision must NOT have been touched.
    expect(fs.readFileSync(path.join(room.folder, 'gamestate.json'), 'utf8')).toBe(gamestateBefore);
    expect(actor.state.revision).toBe(capturedRev);

    // In-flight call captured BEFORE the cosmetic changes MUST succeed once.
    actor.send('game:action', { type: 'call', revision: capturedRev, turnNumber: capturedTurn });
    expect(actor.state.revision).toBe(capturedRev + 1);

    // Duplicate / stale replay MUST still be rejected.
    const toasts = listen(actor, 'game:toast');
    actor.send('game:action', { type: 'call', revision: capturedRev, turnNumber: capturedTurn });
    expect(toasts).toHaveLength(1);

    // Next turn clock must be accurate, and crash recovery after theme change must NOT give time back.
    const nextActor = [h, g].find(c => c.state.currentTurn === c.me.id);
    jest.advanceTimersByTime(10000);
    h.send('admin:theme', { id: 'classic' });
    room.restart(true); // simulate crash
    const reconnected = room.client('reconnect', nextActor.reply);
    expect(reconnected.state.clock.regularMs).toBeLessThanOrEqual(initialRegular - 10000);
  });

  test('state includes consistent myHandName and myHandInfo from a single evaluation', () => {
    const [h, g] = room.seats();
    h.send('admin:start');
    for (const c of [h, g]) {
      expect(typeof c.state.myHandName).toBe('string');
      expect(c.state.myHandInfo).toEqual(expect.objectContaining({
        key: expect.stringMatching(/^(pairPreflop|highCardPreflop)$/),
        vars: expect.objectContaining({ rank: expect.any(String), short: expect.any(String) }),
      }));
    }
  });

  test('tunnel-safe Room PIN throttling blocks bad guessers without locking out valid reconnects or the group', () => {
    const [h, g] = room.seats();
    // Non-string PIN fails safely.
    const nonStr = room.client('join', { name: 'BadType', pin: 1234 });
    expect(nonStr.reply.ok).toBe(false);

    // One socket gets paused after 5 wrong guesses within 60s.
    const bad1 = room.client('join', { name: 'G1', pin: '0000' });
    for (let i = 1; i < 5; i++) bad1.send('room:join', { name: 'G1', pin: '0000' });
    const sixth = bad1.send('room:join', { name: 'G1', pin: '1234' });
    expect(sixth.ok).toBe(false);
    expect(sixth.error).toMatch(/Too many incorrect PIN attempts/);

    // A separate friend socket is completely unaffected!
    const friend = room.client('join', { name: 'Friend1', pin: '1234' });
    expect(friend.reply.ok).toBe(true);

    // Legitimate reconnect is never blocked by PIN throttling.
    const reconnected = room.client('reconnect', g.reply);
    expect(reconnected.reply.ok).toBe(true);

    // Push global failures to the threshold (10 total across two attacker sockets).
    const bad2 = room.client('join', { name: 'G2', pin: '0000' });
    for (let i = 1; i < 5; i++) bad2.send('room:join', { name: 'G2', pin: '0000' });
    // Now rapid retry across a new socket triggers progressive spacing (not a 60s group lockout).
    const spaced = room.client('join', { name: 'Friend2', pin: '1234' });
    expect(spaced.reply.ok).toBe(false);
    expect(spaced.reply.error).toMatch(/Wait [12]s/);

    // After the short 1.5s spacing interval, the legitimate friend joins cleanly!
    jest.advanceTimersByTime(1500);
    const allowed = spaced.send('room:join', { name: 'Friend2', pin: '1234' });
    expect(allowed.ok).toBe(true);

    // After 60s quiet window, per-socket throttle resets as well.
    jest.advanceTimersByTime(60_000);
    const afterQuiet = bad1.send('room:join', { name: 'BackNow', pin: '1234' });
    expect(afterQuiet.ok).toBe(true);
    expect(h.state.players.length).toBeGreaterThanOrEqual(5);
  });
});
