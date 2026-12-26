'use strict';

const crypto = require('crypto');
const { createClock, remaining, BANK_MS } = require('./turn-clock');
const { createChat } = require('./table-chat');
const machine = require('./hand-machine');
const { ledger, correctShowdown, cashOut } = require('./settlement');
const { describeHandParts, formatHandParts } = require('./poker-logic');

const CAPACITY = 10;
const DEFAULT_TIMEOUT = 30;
const PIN_WINDOW_MS = 60_000;
const PIN_SOCKET_MAX_FAILURES = 5;
const PIN_GLOBAL_THRESHOLD = 10;
const PIN_GLOBAL_SPACING_MS = 1_500;
const sha256 = (value) => crypto.createHash('sha256').update(value).digest();
const pinMatches = (input, expected) =>
  typeof input === 'string' && typeof expected === 'string' &&
  crypto.timingSafeEqual(sha256(input), sha256(expected));
function inviteOrigin(input) {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.origin.length > 460 || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}
const number = (value) => {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value > 0 && value <= 1e9 ? value : null;
};
const nameOf = (name) => typeof name === 'string' ? name.trim().slice(0, 16) : '';

function freshPlayer(id, name, stack) {
  return {
    id,
    name,
    stack,
    hole: [],
    inHand: false, // dealt into current hand
    folded: false,
    allIn: false,
    sittingOut: false,
    revealed: false, // chose to reveal after fold
    bet: 0, // amount committed this betting round
    totalCommitted: 0, // committed this hand (for side pots)
    hasActed: false, // acted in current betting round
    connected: true,
    timeBankMs: BANK_MS,
    // ledger
    boughtIn: 0, // total $ bought in
    needsBigBlindOnReturn: false, // posts BB when returning from sit-out
    pendingRebuy: null, // {amount}
  };
}

function createGame(opts) {
  return {
    roomCode: genRoomCode(),
    pin: opts.pin,
    includePinInInvite: !!opts.includePinInInvite,
    gameType: opts.gameType, // 'holdem' | 'omaha'
    startingStack: opts.startingStack,
    rate: opts.rate, // chips per $1
    smallBlind: opts.smallBlind,
    bigBlind: opts.bigBlind,
    players: [], // seating order
    hostId: null,
    started: false,
    paused: false,
    ended: false,

    // hand state
    handNumber: 0,
    inHand: false,
    deck: [],
    community: [],
    pots: [], // [{amount, eligible:[ids]}]
    stage: 'idle', // idle|preflop|flop|turn|river|showdown
    dealerIndex: -1,
    currentTurn: null, // playerId whose turn
    currentBet: 0, // highest bet this round
    minRaise: 0, // min raise increment
    lastAggressor: null, // playerId; for closing action
    actionLog: [],

    // showdown / overrule
    lastShowdown: null, // {handNumber, winners:[{id,name,amount,handName}]}
    previousHandSnapshot: null, // for overrule
    showdownResult: null, // display info for countdown

    countdownEndsAt: null,
  };
}

function genRoomCode() {
  // 4-char uppercase alphanumeric, easy to read (no 0/O/1/I)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[crypto.randomInt(0, chars.length)];
  return code;
}

function genToken() {
  return crypto.randomBytes(16).toString('hex');
}

function publicPlayer(p, game, viewer) {
  const visible = p.id === viewer || p.revealed ||
    (game.stage === 'showdown' && game.showdownResult?.contenders.length > 1 && !p.folded);
  return {
    id: p.id, name: p.name, stack: p.stack, folded: p.folded, allIn: p.allIn,
    inHand: p.inHand, sittingOut: p.sittingOut, revealed: p.revealed, bet: p.bet,
    timeBankMs: p.timeBankMs, connected: p.connected, isDealer: game.players[game.dealerIndex] === p,
    hole: visible ? p.hole : p.hole.map(() => '??'),
    pendingRebuy: !!p.pendingRebuy, leaving: !!p.leaving,
  };
}

function buildState(game, me) {
  const isHost = game.hostId === me.id;
  const { roomCode, gameType, smallBlind, bigBlind, rate, started, paused, ended,
    inHand, stage, handNumber, community, pots, currentTurn, currentBet, minRaise,
    showdownResult, countdownEndsAt, nextBlinds, revision } = game;
  const totalPot = inHand
    ? game.players.reduce((n, p) => n + p.totalCommitted, 0)
    : pots.reduce((n, p) => n + p.amount, 0);
  const myHandInfo = (me.inHand && me.hole.length && !me.folded)
    ? describeHandParts(me.hole, game.community, game.gameType) : null;
  const state = {
    roomCode, gameType, smallBlind, bigBlind, rate, started, paused, ended,
    inHand, stage, handNumber, community, pots, currentTurn, currentBet, minRaise,
    showdownResult, countdownEndsAt, totalPot, nextBlinds, revision,
    players: game.players.map((p) => publicPlayer(p, game, me.id)),
    startingStack: game.startingStack, capacity: CAPACITY, hostId: game.hostId,
    disconnectSeconds: game.disconnectSeconds, disconnectDeadline: game.disconnectDeadline,
    clock: game.clock, ending: !!game.ending,
    canRaise: inHand && machine.canRaise(game, me),
    canStart: !inHand && !ended && !paused && !countdownEndsAt &&
      machine.eligiblePlayers(game).length >= 2,
    actionLog: game.actionLog.slice(-40), youId: me.id, isHost,
    myHandName: formatHandParts(myHandInfo),
    myHandInfo,
    overruleAvailable: !!game.previousHandSnapshot,
  };
  if (isHost) {
    state.inviteOrigin = game.inviteOrigin;
    state.invitePin = game.includePinInInvite ? game.pin : null;
    state.ledger = ledger(game);
    state.rebuyQueue = game.players.filter(p => p.pendingRebuy)
      .map(p => ({ id: p.id, name: p.name, amount: p.pendingRebuy.amount }));
    state.overrulePrevious = game.previousHandSnapshot;
  }
  return state;
}

// One table per server. Each transition is saved before broadcasting the
// viewer-specific state. Disk snapshots, not derived ledger files, drive restore.
function attachTable(io, store, options = {}) {
  store.ensureDataDir();
  let game = store.loadGameState();
  let chat = game ? createChat() : null;
  let tokens = store.loadTokens();
  const customPack = options.customPack || null;
  let sharedGameId = null; // Never persisted; requires local terminal approval after each start/new game.
  let cosmetics = { theme: 'classic', avatars: {} };
  const seats = new Map(); // socket -> seat id
  const taunted = new Map(); // seat id -> last taunt time, never persisted
  const socketPinFailures = new WeakMap(); // socket -> recent failed Room PIN timestamps
  let globalPinFailures = []; // table-wide recent failed Room PIN timestamps
  let lastGlobalCheckAt = -Infinity;
  let dealTimer, turnTimer;
  const nowMs = options.now || (() => performance.now());
  const clock = createClock(options.now);
  let closed = false;

  function isCustomAuthorized(socket) {
    if (!customPack || !game || game.ended || sharedGameId !== game.gameId) return false;
    const player = find(seats.get(socket));
    return Boolean(player && !player.leaving);
  }
  function sanitizeCosmetics(raw) {
    if (!customPack) return { theme: 'classic', avatars: {} };
    const theme = customPack.hasBackground(raw?.theme) ? raw.theme : customPack.defaultTheme;
    const avatars = {};
    if (raw?.avatars && typeof raw.avatars === 'object' && !Array.isArray(raw.avatars)) {
      for (const [playerId, avatarId] of Object.entries(raw.avatars)) {
        if (find(playerId) && customPack.hasAvatar(avatarId)) avatars[playerId] = avatarId;
      }
    }
    return { theme, avatars };
  }
  function broadcastCustomState() {
    const payload = { enabled: true, theme: cosmetics.theme, avatars: { ...cosmetics.avatars } };
    for (const recipient of seats.keys()) {
      if (isCustomAuthorized(recipient)) recipient.emit('custom:state', payload);
    }
  }
  function revokeAllCustom() {
    sharedGameId = null;
    taunted.clear();
    for (const recipient of seats.keys()) {
      recipient.emit('custom:revoked', { enabled: false });
    }
  }
  function resetPinThrottle() {
    globalPinFailures = [];
    lastGlobalCheckAt = -Infinity;
  }

  // Call before changing the actor, connection, pause state or bank. Expiry
  // wins ties even if the event loop delivers a socket event before the timer.
  function expireIfDue() {
    if (!game?.clock || game.paused || closed) return false;
    clock.tick(game);
    const actor = find(game.currentTurn);
    if (remaining(game.clock, actor) > 0) return false;
    const offline = !actor.connected || game.clock.offlineMs === 0;
    if (offline) actor.sittingOut = true;
    log(actor.name + (offline ? ' timed out offline and will sit out next hand.' : ' ran out of time.'));
    const type = actor.bet >= game.currentBet ? 'check' : 'fold';
    apply(machine.applyAction(game, actor.id, { type }).effects);
    publish();
    return true;
  }

  function scheduleTurn() {
    clearTimeout(turnTimer);
    const delay = clock.sync(game);
    if (game.paused || delay == null || closed) return;
    const { gameId, turnNumber } = game;
    const timer = turnTimer = setTimeout(() => {
      if (closed || timer !== turnTimer || gameId !== game.gameId || turnNumber !== game.turnNumber) return;
      if (!expireIfDue()) scheduleTurn();
    }, delay);
  }
  const find = id => game?.players.find(p => p.id === id);
  const log = message => {
    game.actionLog.push(message);
    if (game.actionLog.length > 200) game.actionLog.shift();
    if (game.inHand) game.handActions.push(message);
  };
  function notify(id, message, event = 'game:toast') {
    for (const [socket, playerId] of seats) {
      if (id === playerId) socket.emit(event, { message });
    }
  }
  function broadcast() {
    for (const [socket, id] of seats) {
      const player = find(id);
      if (player) socket.emit('game:state', buildState(game, player));
    }
  }

  if (game) {
    game.gameId ||= crypto.randomUUID();
    game.departed ||= [];
    game.handActions ||= [];
    game.revision ||= 0;
    game.disconnectSeconds ||= DEFAULT_TIMEOUT;
    game.inviteOrigin ||= inviteOrigin(options.publicUrl);
    game.countdownEndsAt = null;
    for (const p of game.players) p.connected = false;
    clock.restore(game);
    store.saveGameState(game);
    log('Server restarted. Resume when everyone has reconnected.');
    store.saveLedger(game);
  }

  function remove(player) {
    const idx = game.players.indexOf(player);
    cashOut(game, player);
    game.players.splice(idx, 1);
    if (idx <= game.dealerIndex) game.dealerIndex--;
    delete tokens[player.id];
    store.saveTokens(tokens);
    if (cosmetics.avatars[player.id]) {
      delete cosmetics.avatars[player.id];
      store.saveCosmetics?.(game.gameId, cosmetics);
    }
    for (const [socket, id] of seats) {
      if (id !== player.id) continue;
      seats.delete(socket);
      socket.emit('custom:revoked', { enabled: false });
      socket.emit('game:state', { noGame: true });
    }
    if (customPack && sharedGameId === game.gameId && !game.ended) broadcastCustomState();
  }

  function publish() {
    if (game.ending && !game.inHand && !game.ended) finish();
    game.revision++;
    scheduleTurn();
    clearTimeout(dealTimer);
    if (game.ended) {
      store.saveSettlement({ gameId: game.gameId, roomCode: game.roomCode, rate: game.rate,
        handNumber: game.handNumber, timestamp: Date.now(), ledger: ledger(game) });
      store.clearGameState();
      store.clearOverruleSnapshot();
      store.clearCosmetics?.(game.gameId);
    } else {
      store.saveGameState(game);
    }
    store.saveLedger(game);
    if (game.countdownEndsAt && !game.paused && !game.ended) {
      dealTimer = setTimeout(deal, Math.max(0, game.countdownEndsAt - Date.now()));
    }
    broadcast();
  }

  function apply(effects) {
    for (const effect of effects) {
      if (effect.type === 'LOG') {
        log(effect.message);
        if (!game.inHand) game.handActions.push(effect.message);
      }
      if (effect.type === 'TOAST') notify(effect.playerId, effect.message);
      if (effect.type === 'SAVE_HAND') {
        store.appendHandHistory({
          handNumber: game.handNumber, timestamp: Date.now(), gameType: game.gameType,
          community: game.community, pots: game.pots, winners: effect.winners,
          players: game.players.filter(p => p.inHand).map(p => ({
            id: p.id, name: p.name, finalStack: p.stack,
            ...(p.revealed ? { hole: p.hole } : {}),
          })),
          actions: game.handActions,
        });
        for (const p of game.players.filter(p => p.leaving)) remove(p);
      }
    }
  }

  function deal() {
    if (!game || game.inHand || game.paused || game.ended) return;
    game.countdownEndsAt = null;
    game.showdownResult = null;
    apply(machine.startHand(game).effects);
    publish();
  }

  function sitOut(player, out) {
    if (out === player.sittingOut || player.leaving) return;
    player.sittingOut = out;
    player.needsBigBlindOnReturn = !out;
    log(player.name + (out ? ' is sitting out.' : ' will return next hand.'));
    if (out) apply(machine.withdraw(game, player));
    publish();
  }

  function finish() {
    chat = null;
    revokeAllCustom();
    resetPinThrottle();
    game.ended = true;
    game.ending = false;
    game.paused = false;
    game.countdownEndsAt = null;
    game.currentTurn = null;
    game.previousHandSnapshot = null;
    log('Game ended by host. Final balances saved.');
  }

  io.on('connection', (socket) => {
    const error = message => socket.emit('game:toast', { message });
    const warning = message => socket.emit('admin:warning', { message });
    function room(event, handler) {
      socket.on('room:' + event, (data, reply) => {
        if (typeof reply !== 'function') return;
        const fail = error => reply({ ok: false, error });
        if (!data || typeof data !== 'object') return fail('Invalid request.');
        if (seats.has(socket)) return fail('Already seated.');
        expireIfDue();
        handler(data, reply, fail);
      });
    }
    function addSeat(name, host, reply) {
      const id = crypto.randomUUID();
      const token = genToken();
      const player = freshPlayer(id, name, game.startingStack);
      player.boughtIn = player.stack / game.rate;
      player.buyInChips = player.stack;
      player.needsBigBlindOnReturn = game.started;
      game.players.push(player);
      if (host) game.hostId = id;
      seats.set(socket, id);
      tokens[id] = token;
      store.saveTokens(tokens);
      log(name + ' joined the table.');
      publish();
      reply({ ok: true, token, playerId: id, roomCode: game.roomCode, isHost: host });
    }
    room('create', (data, reply, fail) => {
      if (game && !game.ended) return fail('A game is already in progress.');
      const name = nameOf(data.name);
      const pin = typeof data.pin === 'string' ? data.pin.trim() : '';
      if (!name || !pin || pin.length > 64) return fail('Enter a name and PIN.');
      const smallBlind = number(data.smallBlind ?? 5);
      const bigBlind = number(data.bigBlind ?? 10);
      const startingStack = number(data.startingStack ?? 1000);
      const rate = number(data.rate ?? 100);
      const disconnectSeconds = number(data.disconnectSeconds ?? DEFAULT_TIMEOUT);
      if (disconnectSeconds < 5 || disconnectSeconds > 180) return fail('Use a reconnect time of 5–180 seconds.');
      if (!smallBlind || !bigBlind || smallBlind > bigBlind || !startingStack || !rate)
        return fail('Use positive whole numbers. The small blind cannot exceed the big blind.');
      const gameType = data.gameType === 'omaha' ? 'omaha' : 'holdem';
      const includePinInInvite = Boolean(data.includePinInInvite);
      revokeAllCustom();
      resetPinThrottle();
      seats.clear();
      chat = createChat();
      tokens = {};
      cosmetics = { theme: 'classic', avatars: {} };
      game = { ...createGame({ pin, includePinInInvite, gameType, smallBlind, bigBlind, startingStack, rate }),
        disconnectSeconds, inviteOrigin: inviteOrigin(options.publicUrl),
        gameId: crypto.randomUUID(), revision: 0, departed: [], handActions: [] };
      addSeat(name, true, reply);
    });
    room('join', (data, reply, fail) => {
      if (!game || game.ended || game.ending) return fail('Table closed to new players.');
      const now = nowMs();
      globalPinFailures = globalPinFailures.filter(t => now - t < PIN_WINDOW_MS);
      const socketFails = (socketPinFailures.get(socket) || []).filter(t => now - t < PIN_WINDOW_MS);
      socketPinFailures.set(socket, socketFails);
      if (socketFails.length >= PIN_SOCKET_MAX_FAILURES) {
        const waitSec = Math.max(1, Math.ceil((PIN_WINDOW_MS - (now - socketFails[0])) / 1000));
        return fail('Too many incorrect PIN attempts. Wait ' + waitSec + 's and try again.');
      }
      if (globalPinFailures.length >= PIN_GLOBAL_THRESHOLD && now - lastGlobalCheckAt < PIN_GLOBAL_SPACING_MS) {
        const waitSec = Math.max(1, Math.ceil((PIN_GLOBAL_SPACING_MS - (now - lastGlobalCheckAt)) / 1000));
        return fail('Too many incorrect PIN attempts. Wait ' + waitSec + 's and try again.');
      }
      lastGlobalCheckAt = now;
      if (!pinMatches(data.pin, game.pin)) {
        socketFails.push(now);
        globalPinFailures.push(now);
        return fail('Incorrect PIN.');
      }
      socketPinFailures.delete(socket);
      const name = nameOf(data.name);
      if (!name) return fail('Enter a name.');
      if (game.players.length >= CAPACITY) return fail('Table is full (10 players).');
      if (game.players.some(p => p.name.toLowerCase() === name.toLowerCase()))
        return fail('Name already seated. Rejoin your seat or use another name.');
      addSeat(name, false, reply);
    });
    room('reconnect', (data, reply, fail) => {
      const player = find(data.playerId);
      if (!player || game.ended || player.leaving || !data.token || tokens[player.id] !== data.token)
        return fail('Your previous seat is no longer available.');
      seats.set(socket, player.id);
      const alreadyConnected = player.connected;
      player.connected = true;
      reply({ ok: true, isHost: game.hostId === player.id });
      if (alreadyConnected) socket.emit('game:state', buildState(game, player));
      else publish();
    });

    function chatMember(socket) {
      const player = find(seats.get(socket));
      return chat && player && !player.leaving ? player : null;
    }
    socket.on('chat:history', (query, reply) => {
      if (typeof reply !== 'function') return;
      reply(chatMember(socket) ? chat.history(query) : { error: 'Chat unavailable.' });
    });
    socket.on('chat:send', (data, reply) => {
      if (typeof reply !== 'function') return;
      const sender = chatMember(socket);
      if (!sender) return reply({ error: 'Chat unavailable.' });
      const { message, error } = chat.send(sender, data?.text);
      if (error) return reply({ error });
      for (const recipient of seats.keys()) {
        if (chatMember(recipient)) recipient.emit('chat:message', message);
      }
      reply({ ok: true, id: message.id });
    });

    // Private customization events: strictly gated by isCustomAuthorized(socket)
    // and completely separate from publish() so revision, clocks, and betting stay untouched.
    socket.on('custom:config', (_, reply) => {
      if (typeof reply !== 'function') return;
      if (!isCustomAuthorized(socket)) return reply({ ok: true, enabled: false });
      const config = customPack.getClientConfig();
      const state = { theme: cosmetics.theme, avatars: { ...cosmetics.avatars } };
      if (!isCustomAuthorized(socket)) return reply({ ok: true, enabled: false });
      reply({ ok: true, enabled: true, config, state });
    });

    socket.on('custom:media', (data, reply) => {
      if (typeof reply !== 'function') return;
      if (!isCustomAuthorized(socket) || typeof data?.id !== 'string')
        return reply({ ok: false, error: 'Media unavailable.' });
      const asset = customPack.readMedia(data.id);
      if (!asset || !isCustomAuthorized(socket))
        return reply({ ok: false, error: 'Media unavailable.' });
      reply({ ok: true, mime: asset.mime, data: asset.buffer });
    });

    socket.on('custom:setAvatar', (data, reply) => {
      const done = typeof reply === 'function' ? reply : () => {};
      if (!isCustomAuthorized(socket)) return done({ ok: false, error: 'Customization unavailable.' });
      const me = find(seats.get(socket));
      const next = data?.id === null || data?.id === '' ? null : data?.id;
      if (next !== null && !customPack.hasAvatar(next))
        return done({ ok: false, error: 'Unknown picture.' });
      const prev = cosmetics.avatars[me.id] || null;
      if (prev === next) return done({ ok: true, id: next });
      if (next === null) delete cosmetics.avatars[me.id];
      else cosmetics.avatars[me.id] = next;
      store.saveCosmetics?.(game.gameId, cosmetics);
      broadcastCustomState();
      done({ ok: true, id: next });
    });

    socket.on('table:taunt', data => {
      if (!isCustomAuthorized(socket)) return;
      const me = find(seats.get(socket));
      if (!customPack.hasTaunt(data?.id)) return;
      const now = nowMs();
      if (now - (taunted.get(me.id) ?? -Infinity) < customPack.tauntCooldownMs)
        return error('Slow down. Wait before taunting again.');
      taunted.set(me.id, now);
      for (const recipient of seats.keys()) {
        if (isCustomAuthorized(recipient)) recipient.emit('table:taunt', { playerId: me.id, id: data.id });
      }
    });

    socket.on('admin:theme', data => {
      if (!isCustomAuthorized(socket)) return;
      const me = find(seats.get(socket));
      if (me.id !== game.hostId) return;
      const id = data?.id;
      if (!customPack.hasBackground(id)) return warning('Unknown background.');
      if (cosmetics.theme === id) return;
      cosmetics.theme = id;
      store.saveCosmetics?.(game.gameId, cosmetics);
      broadcastCustomState();
    });

    function on(event, handler) {
      socket.on(event, (data = {}) => {
        const me = find(seats.get(socket));
        if (!me || me.leaving || game.ended || !data || typeof data !== 'object') return;
        if (event.startsWith('admin:') && me.id !== game.hostId) return;
        if (expireIfDue()) return error('Turn expired. Check the table and try again.');
        handler(data, me);
      });
    }
    on('game:action', (data, me) => {
      if (game.paused) return error('Game paused.');
      if (data.revision !== game.revision || data.turnNumber !== game.clock?.number)
        return error('Table changed. Check your action and try again.');
      const result = machine.applyAction(game, me.id, data);
      apply(result.effects);
      if (result.ok) publish();
    });
    socket.on('game:clock', (_, reply) => {
      const me = find(seats.get(socket));
      if (!me || me.leaving || game.ended || typeof reply !== 'function') return;
      clock.tick(game);
      reply({ revision: game.revision, clock: game.clock,
        bankMs: find(game.currentTurn)?.timeBankMs });
    });
    on('admin:timeBank', ({ playerId, operation, revision }) => {
      const p = find(playerId);
      if (revision !== game.revision || !p || p.leaving || !['add', 'refill'].includes(operation))
        return warning('Check the seat and try again.');
      const before = p.timeBankMs;
      p.timeBankMs = operation === 'refill' ? BANK_MS : Math.min(BANK_MS, before + 15000);
      if (before === p.timeBankMs) return warning('Time bank already full.');
      const message = p.name + '’s time bank increased to ' + Math.ceil(p.timeBankMs / 1000) + 's.';
      log(message);
      publish();
      for (const socket of seats.keys()) socket.emit('game:toast', { message });
    });
    on('player:sitout', (data, me) => {
      if (game.paused) return error('Game paused.');
      if (typeof data.sitOut === 'boolean') sitOut(me, data.sitOut);
    });
    on('player:reveal', (_, me) => {
      if (!me.folded || me.revealed) return;
      me.revealed = true;
      log(me.name + ' reveals their cards.');
      publish();
    });
    on('player:rebuyRequest', (data, me) => {
      const amount = number(data.amount);
      if (!amount || me.pendingRebuy) return error('Choose a valid rebuy amount.');
      me.pendingRebuy = { amount };
      notify(game.hostId, me.name + ' requested ' + amount + ' chips.', 'admin:warning');
      publish();
    });
    on('admin:start', () => {
      if (game.paused || game.inHand || game.countdownEndsAt || machine.eligiblePlayers(game).length < 2)
        return error('Wait for two active seats and the next deal.');
      game.started = true;
      deal();
    });
    on('admin:pause', ({ paused }) => {
      if (typeof paused !== 'boolean' || paused === game.paused) return;
      game.paused = paused;
      log(paused ? 'Game paused.' : 'Game resumed.');
      if (!paused && expireIfDue()) return;
      if (!paused && !game.inHand && game.started && !game.countdownEndsAt) return deal();
      publish();
    });
    on('admin:end', ({ cancel, handNumber }) => {
      if (handNumber != null && game.handNumber !== handNumber)
        return warning('A new hand started. Confirm again.');
      if (cancel && !game.ending) return;
      if (game.inHand) {
        game.ending = !cancel;
        log(cancel ? 'Game will continue.' : 'Final hand. The game ends after payout.');
      } else finish();
      publish();
    });
    on('admin:settings', ({ disconnectSeconds, publicUrl }) => {
      const delay = number(disconnectSeconds);
      const origin = publicUrl ? inviteOrigin(publicUrl) : null;
      if (delay < 5 || delay > 180 || (publicUrl && !origin))
        return warning('Check the invite address and 5–180 second reconnect time.');
      game.disconnectSeconds = delay;
      game.inviteOrigin = origin;
      publish();
      notify(game.hostId, 'Table settings saved.');
    });
    on('admin:setBlinds', data => {
      const smallBlind = number(data.smallBlind), bigBlind = number(data.bigBlind);
      if (!smallBlind || !bigBlind || smallBlind > bigBlind) return warning('Invalid blind amounts.');
      if (game.inHand) game.nextBlinds = { smallBlind, bigBlind };
      else Object.assign(game, { smallBlind, bigBlind, nextBlinds: null });
      log('Blinds ' + smallBlind + '/' + bigBlind + ' for the next deal.');
      publish();
    });
    function credit(player, amount) {
      player.buyInChips = (player.buyInChips ?? Math.round(player.boughtIn * game.rate)) + amount;
      player.boughtIn = player.buyInChips / game.rate;
      player.stack += amount;
    }
    on('admin:rebuyDecision', ({ playerId, approve }) => {
      const p = find(playerId);
      if (!p?.pendingRebuy || p.leaving || typeof approve !== 'boolean') return;
      const { amount } = p.pendingRebuy;
      if (approve) {
        credit(p, amount);
        store.appendRebuyHistory({ timestamp: Date.now(), playerId, playerName: p.name, amount });
        log(p.name + ' rebought ' + amount + ' chips.');
      }
      p.pendingRebuy = null;
      notify(playerId, approve ? 'Rebuy approved: +' + amount : 'Rebuy declined.');
      publish();
    });
    on('admin:addChips', ({ playerId, amount }) => {
      const p = find(playerId);
      if (!p || p.leaving || !Number.isInteger(amount) || !number(Math.abs(amount)) || amount < -p.stack)
        return warning('Invalid chip amount.');
      if (amount < 0 && game.inHand && p.inHand && !p.folded)
        return warning('Wait until the hand ends to cash out active chips.');
      if (amount > 0) credit(p, amount);
      else {
        p.stack += amount;
        p.cashedOut = (p.cashedOut || 0) - amount;
      }
      log(p.name + (amount > 0 ? ' bought ' : ' cashed out ') + Math.abs(amount) + ' chips.');
      publish();
    });
    on('admin:sitout', data => {
      if (game.paused) return warning('Resume before changing active seats.');
      const p = find(data.playerId);
      if (p && typeof data.sitOut === 'boolean') sitOut(p, data.sitOut);
    });
    on('admin:kick', ({ playerId }) => {
      const p = find(playerId);
      if (!p || p.id === game.hostId || p.leaving) return;
      if (game.paused && game.inHand) return warning('Resume the hand before removing seats.');
      p.leaving = true;
      p.sittingOut = true;
      p.pendingRebuy = null;
      for (const [sock, id] of seats) {
        if (id === p.id) sock.emit('custom:revoked', { enabled: false });
      }
      log(p.name + ' is leaving the table.');
      if (game.inHand && p.inHand) apply(machine.withdraw(game, p));
      else remove(p);
      publish();
    });
    on('admin:overrule', data => {
      const result = correctShowdown(game, data);
      if (result.ok) {
        log(result.message);
        store.clearOverruleSnapshot();
        publish();
        store.appendCorrection({ gameId: game.gameId, ...result });
      }
      warning(result.message);
    });
    on('admin:transferHost', ({ toPlayerId }) => {
      const p = find(toPlayerId);
      if (!p?.connected || p.leaving || game.hostId === p.id) return;
      game.hostId = p.id;
      log(p.name + ' is now hosting.');
      publish();
    });
    socket.on('disconnect', () => {
      expireIfDue();
      const me = find(seats.get(socket));
      seats.delete(socket);
      if (!me || game.ended || [...seats.values()].includes(me.id)) return;
      me.connected = false;
      publish();
    });
  });
  function enableCustom(roomCode) {
    if (!customPack) return { ok: false, error: 'No customization pack loaded.' };
    if (!game || game.ended) return { ok: false, error: 'No active table.' };
    if (typeof roomCode !== 'string' || roomCode.trim().toUpperCase() !== game.roomCode.toUpperCase())
      return { ok: false, error: 'Room code mismatch. Active room is ' + game.roomCode + '.' };
    sharedGameId = game.gameId;
    cosmetics = sanitizeCosmetics(store.loadCosmetics?.(game.gameId));
    for (const recipient of seats.keys()) {
      if (isCustomAuthorized(recipient)) recipient.emit('custom:ready', { enabled: true });
    }
    return { ok: true, roomCode: game.roomCode, summary: customPack.summary() };
  }

  function disableCustom() {
    const wasEnabled = Boolean(sharedGameId);
    revokeAllCustom();
    return { ok: true, wasEnabled };
  }

  function customStatus() {
    return {
      packLoaded: Boolean(customPack),
      summary: customPack ? customPack.summary() : null,
      roomCode: game && !game.ended ? game.roomCode : null,
      sharingEnabled: Boolean(customPack && game && !game.ended && sharedGameId === game.gameId),
    };
  }

  return {
    enableCustom,
    disableCustom,
    customStatus,
    close({ crash = false } = {}) {
      if (closed) return;
      closed = true;
      clearTimeout(dealTimer);
      clearTimeout(turnTimer);
      if (!crash && game && !game.ended) {
        clock.tick(game);
        game.paused = true;
        clock.sync(game);
        store.saveGameState(game);
      }
    },
  };
}

module.exports = { attachTable, buildState };
