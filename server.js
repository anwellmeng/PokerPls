/* ============================================================================
 * POKER APP — server.js
 * Express + Socket.io. All game logic. In-memory state. One game at a time.
 *
 * ---------------------------------------------------------------------------
 * SOCKET.IO EVENT CONTRACT
 * ---------------------------------------------------------------------------
 *
 * CLIENT -> SERVER
 *   room:create      {name, gameType, startingStack, smallBlind, bigBlind,
 *                     rate, pin}                -> cb({ok, roomCode, playerId, token})
 *   room:join        {name, pin}                -> cb({ok, playerId, token, isHost, error})
 *   room:reconnect   {playerId, token}          -> cb({ok, isHost, error})
 *   game:action      {type:'fold'|'check'|'call'|'raise', amount?}
 *   player:sitout    {sitOut:boolean}
 *   player:reveal    {}                         (reveal own hole cards after fold)
 *   player:rebuyRequest {amount}
 *
 *   admin:start      {}
 *   admin:pause      {paused:boolean}
 *   admin:end        {}
 *   admin:setBlinds  {smallBlind, bigBlind}
 *   admin:rebuyDecision {playerId, approve:boolean, amount?}
 *   admin:addChips   {playerId, amount}
 *   admin:sitout     {playerId, sitOut:boolean}
 *   admin:kick       {playerId}
 *   admin:overrule   {winnerIds:[...]}          (host picks correct winner(s))
 *   admin:transferHost {toPlayerId}             (transfer host role to another player)
 *
 * SERVER -> CLIENT
 *   game:state       <full state tailored to recipient>  (broadcast per-socket)
 *   game:error       {message}
 *   game:toast       {message}
 *   admin:warning    {message}                  (e.g. overrule shortfall)
 *
 * NOTE: state is emitted per-socket so each player only ever receives their own
 * hole cards. Host sockets additionally receive ledger + rebuy queue.
 * ==========================================================================*/

const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

/* ===========================================================================
 * CARD / HAND EVALUATION
 * ==========================================================================*/

const { makeDeck, shuffle, combinations, eval5, compareScore, bestHand } = require('./lib/poker-logic');
const engine = require('./lib/game-engine');
const persistence = require('./lib/persistence');
persistence.ensureDataDir();

/* ===========================================================================
 * GAME STATE
 * ==========================================================================*/

let game = null; // single game at a time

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

let tokens = persistence.loadTokens(); // playerId -> token (for reconnect auth)

function findPlayer(id) {
  return game ? game.players.find((p) => p.id === id) : null;
}

/* ===========================================================================
 * STATE SERIALISATION (per-recipient)
 * ==========================================================================*/

function logEvent(msg) {
  game.actionLog.push(msg);
  if (game.actionLog.length > 200) game.actionLog.shift();
}

function publicPlayer(p, recipientId, includeAllHole) {
  // Reveal hole cards only to owner, or if player revealed, or at showdown,
  // or if recipient is host AND we explicitly allow (we don't for fairness).
  const showHole =
    p.id === recipientId ||
    p.revealed ||
    (includeAllHole && p.inHand && !p.folded);
  return {
    id: p.id,
    name: p.name,
    stack: p.stack,
    folded: p.folded,
    allIn: p.allIn,
    inHand: p.inHand,
    sittingOut: p.sittingOut,
    revealed: p.revealed,
    bet: p.bet,
    connected: p.connected,
    isDealer: false, // filled below
    hole: showHole ? p.hole : p.inHand ? p.hole.map(() => '??') : [],
    pendingRebuy: !!p.pendingRebuy,
  };
}

function buildState(recipientId, isHost) {
  if (!game) return { noGame: true };

  // showAllHole when stage is showdown (so everyone sees revealed contenders)
  const showAll = game.stage === 'showdown';

  const players = game.players.map((p) => {
    const pp = publicPlayer(p, recipientId, showAll);
    return pp;
  });
  if (game.dealerIndex >= 0 && game.players[game.dealerIndex]) {
    const dId = game.players[game.dealerIndex].id;
    const dp = players.find((x) => x.id === dId);
    if (dp) dp.isDealer = true;
  }

  const totalPot = game.pots.reduce((s, p) => s + p.amount, 0);

  const state = {
    roomCode: game.roomCode,
    gameType: game.gameType,
    smallBlind: game.smallBlind,
    bigBlind: game.bigBlind,
    rate: game.rate,
    started: game.started,
    paused: game.paused,
    ended: game.ended,
    inHand: game.inHand,
    stage: game.stage,
    handNumber: game.handNumber,
    community: game.community,
    pots: game.pots.map((p) => ({ amount: p.amount, eligible: p.eligible })),
    totalPot,
    currentTurn: game.currentTurn,
    currentBet: game.currentBet,
    minRaise: game.minRaise,
    players,
    actionLog: game.actionLog.slice(-40),
    showdownResult: game.showdownResult,
    countdownEndsAt: game.countdownEndsAt,
    youId: recipientId,
    isHost,
    overruleAvailable: !!game.previousHandSnapshot,
  };

  if (isHost) {
    // Ledger: net = current chip value - bought in
    state.ledger = game.players.map((p) => ({
      id: p.id,
      name: p.name,
      boughtInDollars: +(p.boughtIn).toFixed(2),
      chipValueDollars: +(p.stack / game.rate).toFixed(2),
      netDollars: +(p.stack / game.rate - p.boughtIn).toFixed(2),
      stack: p.stack,
    }));
    state.rebuyQueue = game.players
      .filter((p) => p.pendingRebuy)
      .map((p) => ({ id: p.id, name: p.name, amount: p.pendingRebuy.amount }));
    state.overrulePrevious = game.previousHandSnapshot
      ? {
          handNumber: game.previousHandSnapshot.handNumber,
          winners: game.previousHandSnapshot.winners,
          contenders: game.previousHandSnapshot.contenders,
        }
      : null;
  }

  return state;
}

const socketsByPlayer = {}; // playerId -> Set of socket ids
const socketIsHost = {}; // socketId -> bool
const socketPlayer = {}; // socketId -> playerId

function broadcastState() {
  if (!game) {
    io.emit('game:state', { noGame: true });
    return;
  }
  for (const [pid, set] of Object.entries(socketsByPlayer)) {
    const p = findPlayer(pid);
    if (!p) continue;
    for (const sid of set) {
      const host = socketIsHost[sid] || false;
      io.to(sid).emit('game:state', buildState(pid, host));
    }
  }
}

function emitToast(playerId, message) {
  const set = socketsByPlayer[playerId];
  if (set) for (const sid of set) io.to(sid).emit('game:toast', { message });
}

function emitHostWarning(message) {
  if (!game) return;
  const set = socketsByPlayer[game.hostId];
  if (set) for (const sid of set) io.to(sid).emit('admin:warning', { message });
}

/* ===========================================================================
 * HAND FLOW
 * ==========================================================================*/

function eligiblePlayersForHand() {
  // players that can be dealt in: have chips and not sitting out
  return game.players.filter((p) => p.stack > 0 && !p.sittingOut);
}

function startNextHand() {
  if (!game || game.ended || game.paused) return;
  const eligible = eligiblePlayersForHand();
  if (eligible.length < 2) {
    game.inHand = false;
    game.stage = 'idle';
    game.currentTurn = null;
    logEvent('Waiting for at least 2 active players to start a hand.');
    broadcastState();
    return;
  }

  game.handNumber++;
  game.inHand = true;
  game.stage = 'preflop';
  game.community = [];
  game.pots = [];
  game.currentBet = 0;
  game.minRaise = game.bigBlind;
  game.lastAggressor = null;
  game.showdownResult = null;
  game.countdownEndsAt = null;
  game.deck = shuffle(makeDeck());

  // reset players
  for (const p of game.players) {
    p.hole = [];
    p.folded = false;
    p.allIn = false;
    p.bet = 0;
    p.totalCommitted = 0;
    p.hasActed = false;
    p.revealed = false;
    p.inHand = p.stack > 0 && !p.sittingOut;
  }

  // advance dealer button to next eligible player
  game.dealerIndex = nextOccupiedSeat(game.dealerIndex, (p) => p.inHand);

  const order = handOrderFromDealer();
  // Post blinds. Heads-up: dealer is SB.
  let sbSeat, bbSeat;
  if (order.length === 2) {
    sbSeat = game.dealerIndex;
    bbSeat = order.filter((i) => i !== game.dealerIndex)[0];
  } else {
    sbSeat = order[1];
    bbSeat = order[2];
  }

  postBlind(game.players[sbSeat], game.smallBlind, 'small blind');
  postBlind(game.players[bbSeat], game.bigBlind, 'big blind');

  // Players returning from sit-out owe a big blind regardless of position.
  // We charge it as a dead-ish blind into the pot the same as a posted blind.
  for (const p of game.players) {
    if (p.inHand && p.needsBigBlindOnReturn && p !== game.players[bbSeat] && p !== game.players[sbSeat]) {
      postBlind(p, game.bigBlind, 'returning big blind');
      p.needsBigBlindOnReturn = false;
    } else if (p === game.players[bbSeat]) {
      p.needsBigBlindOnReturn = false;
    }
  }

  game.currentBet = game.bigBlind;
  game.lastAggressor = game.players[bbSeat].id; // BB has option

  // deal hole cards
  const numCards = game.gameType === 'omaha' ? 4 : 2;
  for (let n = 0; n < numCards; n++) {
    for (const seat of order) {
      const p = game.players[seat];
      if (p.inHand) p.hole.push(game.deck.pop());
    }
  }

  logEvent(`--- Hand #${game.handNumber} dealt (${game.gameType}) ---`);

  // first to act preflop: seat after BB
  game.currentTurn = playerToActAfter(bbSeat);
  // reset hasActed (blinds count as not having acted for option purposes)
  for (const p of game.players) p.hasActed = false;

  broadcastState();
}

function postBlind(player, amount, label) {
  const pay = Math.min(amount, player.stack);
  player.stack -= pay;
  player.bet += pay;
  player.totalCommitted += pay;
  if (player.stack === 0) player.allIn = true;
  logEvent(`${player.name} posts ${label} ${pay}`);
}

function nextOccupiedSeat(fromIndex, predicate) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    if (predicate(game.players[idx])) return idx;
  }
  return fromIndex;
}

function handOrderFromDealer() {
  // seats in betting order starting at dealer, only inHand players
  const n = game.players.length;
  const order = [];
  for (let step = 0; step < n; step++) {
    const idx = (game.dealerIndex + step) % n;
    if (game.players[idx].inHand) order.push(idx);
  }
  return order;
}

function playerToActAfter(seatIndex) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (seatIndex + step) % n;
    const p = game.players[idx];
    if (p.inHand && !p.folded && !p.allIn) return p.id;
  }
  return null;
}

function activeNotAllIn() { return engine.activeNotAllIn(game); }
function stillInHand() { return engine.stillInHand(game); }
function bettingComplete() { return engine.bettingComplete(game); }

function advanceTurn() {
  if (!game.currentTurn) return;
  const seat = game.players.findIndex((p) => p.id === game.currentTurn);
  game.currentTurn = playerToActAfter(seat);
}

function handlePlayerAction(playerId, action) {
  if (!game || !game.inHand) return;
  if (game.currentTurn !== playerId) {
    emitToast(playerId, 'Not your turn.');
    return;
  }
  const p = findPlayer(playerId);
  if (!p || p.folded || p.allIn) return;

  const toCall = game.currentBet - p.bet;

  switch (action.type) {
    case 'fold': {
      p.folded = true;
      p.hasActed = true;
      logEvent(`${p.name} folds`);
      break;
    }
    case 'check': {
      if (toCall > 0) {
        emitToast(playerId, 'Cannot check facing a bet.');
        return;
      }
      p.hasActed = true;
      logEvent(`${p.name} checks`);
      break;
    }
    case 'call': {
      const pay = Math.min(toCall, p.stack);
      p.stack -= pay;
      p.bet += pay;
      p.totalCommitted += pay;
      if (p.stack === 0) p.allIn = true;
      p.hasActed = true;
      logEvent(`${p.name} calls ${pay}${p.allIn ? ' (all-in)' : ''}`);
      break;
    }
    case 'raise': {
      // amount is the total bet the player wants to make this round
      let target = Math.floor(action.amount);
      const maxTotal = p.bet + p.stack;
      if (target > maxTotal) target = maxTotal; // cap at all-in
      const raiseBy = target - game.currentBet;
      const isAllIn = target === maxTotal;
      // Must be at least a min-raise unless going all-in for less.
      if (!isAllIn && raiseBy < game.minRaise) {
        emitToast(playerId, `Minimum raise is to ${game.currentBet + game.minRaise}.`);
        return;
      }
      if (target <= game.currentBet && !isAllIn) {
        emitToast(playerId, 'Raise must exceed current bet.');
        return;
      }
      const pay = target - p.bet;
      if (pay > p.stack) return;
      p.stack -= pay;
      p.bet = target;
      p.totalCommitted += pay;
      if (p.stack === 0) p.allIn = true;
      // A full raise reopens action.
      if (raiseBy >= game.minRaise) {
        game.minRaise = raiseBy;
        game.lastAggressor = p.id;
        for (const other of activeNotAllIn()) {
          if (other.id !== p.id) other.hasActed = false;
        }
      }
      game.currentBet = target;
      p.hasActed = true;
      logEvent(`${p.name} raises to ${target}${p.allIn ? ' (all-in)' : ''}`);
      break;
    }
    default:
      return;
  }

  // Everyone but one folded?
  if (stillInHand().length === 1) {
    collectBetsIntoPots();
    awardUncontested();
    return;
  }

  if (bettingComplete()) {
    advanceStage();
  } else {
    advanceTurn();
    broadcastState();
  }
  persistence.saveGameState(game);
}

function collectBetsIntoPots() { engine.collectBetsIntoPots(game); }
function rebuildPots() { engine.rebuildPots(game); }

function advanceStage() {
  collectBetsIntoPots();
  // reset round
  game.currentBet = 0;
  game.minRaise = game.bigBlind;
  for (const p of game.players) p.hasActed = false;

  // If only one player can still act and others all-in -> run out board to showdown
  const canAct = activeNotAllIn();
  const contenders = stillInHand();

  const dealNext = () => {
    if (game.stage === 'preflop') {
      game.stage = 'flop';
      game.deck.pop(); // burn
      game.community.push(game.deck.pop(), game.deck.pop(), game.deck.pop());
      logEvent(`Flop: ${game.community.slice(0, 3).join(' ')}`);
    } else if (game.stage === 'flop') {
      game.stage = 'turn';
      game.deck.pop();
      game.community.push(game.deck.pop());
      logEvent(`Turn: ${game.community[3]}`);
    } else if (game.stage === 'turn') {
      game.stage = 'river';
      game.deck.pop();
      game.community.push(game.deck.pop());
      logEvent(`River: ${game.community[4]}`);
    } else if (game.stage === 'river') {
      doShowdown();
      return true; // done
    }
    return false;
  };

  // If no one can further act (≤1 non-all-in and bets settled), auto-run board.
  if (canAct.length <= 1 && contenders.length > 1) {
    // run remaining streets automatically then showdown
    let done = false;
    while (!done && game.stage !== 'showdown') {
      done = dealNext();
    }
    return;
  }

  const finished = dealNext();
  if (finished) return;

  // first to act post-flop: first inHand non-folded non-allin after dealer
  game.currentTurn = playerToActAfter(game.dealerIndex);
  game.lastAggressor = game.currentTurn;
  if (!game.currentTurn) {
    // nobody to act, continue
    advanceStage();
    return;
  }
  broadcastState();
}

function awardUncontested() {
  rebuildPots();
  const winner = stillInHand()[0];
  const total = game.pots.reduce((s, p) => s + p.amount, 0);
  winner.stack += total;
  logEvent(`${winner.name} wins ${total} (all others folded)`);

  const winners = [{ id: winner.id, name: winner.name, amount: total, handName: 'Uncontested' }];
  finishHand(winners, gatherContenders(false));
}

function doShowdown() {
  game.stage = 'showdown';
  rebuildPots();

  const contenders = stillInHand();
  // Evaluate each contender's best hand
  const evals = {};
  for (const p of contenders) {
    evals[p.id] = bestHand(p.hole, game.community, game.gameType);
    p.revealed = true; // shown at showdown
  }

  const awardLog = [];
  const winnersAgg = {}; // id -> amount won

  for (const pot of game.pots) {
    const eligible = pot.eligible.filter((id) => evals[id]);
    if (eligible.length === 0) continue;
    // find best among eligible
    let best = null;
    let winnerIds = [];
    for (const id of eligible) {
      const s = evals[id];
      if (!best || compareScore(s, best) > 0) {
        best = s;
        winnerIds = [id];
      } else if (compareScore(s, best) === 0) {
        winnerIds.push(id);
      }
    }
    // split pot, give odd chip to earliest seat from dealer
    const share = Math.floor(pot.amount / winnerIds.length);
    let remainder = pot.amount - share * winnerIds.length;
    // order winners by seat from dealer for remainder distribution
    const ordered = handOrderFromDealer()
      .map((i) => game.players[i].id)
      .filter((id) => winnerIds.includes(id));
    for (const id of ordered) {
      let amt = share;
      if (remainder > 0) {
        amt += 1;
        remainder--;
      }
      const pl = findPlayer(id);
      pl.stack += amt;
      winnersAgg[id] = (winnersAgg[id] || 0) + amt;
    }
  }

  const winners = Object.entries(winnersAgg).map(([id, amount]) => {
    const pl = findPlayer(id);
    return { id, name: pl.name, amount, handName: evals[id].name };
  });
  for (const w of winners) logEvent(`${w.name} wins ${w.amount} with ${w.handName}`);

  finishHand(winners, gatherContenders(true));
}

function gatherContenders(showdown) {
  // snapshot of contenders' hole cards for overrule display
  return stillInHand().map((p) => ({
    id: p.id,
    name: p.name,
    hole: showdown ? p.hole : null,
  }));
}

function finishHand(winners, contenders) {
  game.inHand = false;

  // Snapshot for overrule. This REPLACES any older snapshot (one-hand window).
  game.previousHandSnapshot = {
    handNumber: game.handNumber,
    winners: winners.map((w) => ({ ...w })),
    contenders,
    // record stacks AFTER award so overrule can reverse precisely
    awardedTo: winners.map((w) => ({ id: w.id, amount: w.amount })),
  };

  game.showdownResult = {
    handNumber: game.handNumber,
    winners,
    community: game.community,
    contenders: contenders,
  };
  game.lastShowdown = { handNumber: game.handNumber, winners };

  // remove busted players' inHand flag handled at next deal
  game.currentTurn = null;
  game.stage = 'showdown';

  // 10-second countdown to next hand
  game.countdownEndsAt = Date.now() + 10000;

  persistence.saveOverruleSnapshot(game.previousHandSnapshot);
  persistence.saveLedger(game);
  persistence.appendHandHistory({
    handNumber: game.handNumber,
    timestamp: Date.now(),
    gameType: game.gameType,
    community: [...game.community],
    pots: game.pots.map((p) => ({ amount: p.amount, eligible: p.eligible })),
    players: game.players
      .filter((p) => p.inHand || p.hole.length > 0)
      .map((p) => ({ id: p.id, name: p.name, hole: p.hole, finalStack: p.stack })),
    winners,
    actions: [...game.actionLog],
  });
  persistence.saveGameState(game);

  broadcastState();

  setTimeout(() => {
    if (!game || game.ended || game.paused) return;
    // only proceed if no new hand already started
    if (game.countdownEndsAt && Date.now() >= game.countdownEndsAt - 200) {
      game.showdownResult = null;
      game.countdownEndsAt = null;
      startNextHand();
    }
  }, 10000);
}

/* ===========================================================================
 * OVERRULE
 * ==========================================================================*/

function applyOverrule(winnerIds) {
  const snap = game.previousHandSnapshot;
  if (!snap) {
    emitHostWarning('No hand is currently available to overrule.');
    return;
  }
  // 1. Reverse the original (possibly wrong) award.
  let shortfall = 0;
  for (const a of snap.awardedTo) {
    const pl = findPlayer(a.id);
    if (!pl) {
      // player kicked; treat full award as unrecoverable shortfall
      shortfall += a.amount;
      continue;
    }
    const deduct = Math.min(a.amount, pl.stack); // never below 0
    if (deduct < a.amount) shortfall += a.amount - deduct;
    pl.stack -= deduct;
  }

  // 2. Total pot that was distributed.
  const totalPot = snap.winners.reduce((s, w) => s + w.amount, 0);
  const recoverable = totalPot - shortfall;

  // 3. Award recoverable amount to the host-selected correct winner(s).
  const valid = winnerIds.filter((id) => findPlayer(id));
  if (valid.length === 0) {
    emitHostWarning('No valid winner selected for overrule.');
    // restore? We already deducted; safest: refund deductions back.
    for (const a of snap.awardedTo) {
      const pl = findPlayer(a.id);
      if (pl) pl.stack += Math.min(a.amount, a.amount);
    }
    return;
  }
  const share = Math.floor(recoverable / valid.length);
  let rem = recoverable - share * valid.length;
  for (const id of valid) {
    const pl = findPlayer(id);
    let amt = share;
    if (rem > 0) {
      amt++;
      rem--;
    }
    pl.stack += amt;
  }

  const names = valid.map((id) => findPlayer(id).name).join(', ');
  logEvent(`OVERRULE: Hand #${snap.handNumber} corrected. Winner(s): ${names}.`);

  if (shortfall > 0) {
    emitHostWarning(
      `Overrule applied with a SHORTFALL of ${shortfall} chips — the incorrectly ` +
        `awarded player(s) had already bet some chips. The correct winner received ` +
        `${recoverable} chips. Resolve the remaining ${shortfall} chips manually with the players.`
    );
  } else {
    emitHostWarning(`Overrule applied. ${names} received ${recoverable} chips.`);
  }

  // 4. Clear snapshot so this hand cannot be overruled twice.
  game.previousHandSnapshot = null;
  persistence.clearOverruleSnapshot();
  broadcastState();
}

/* ===========================================================================
 * SOCKET HANDLERS
 * ==========================================================================*/

function registerSocket(socketId, playerId, isHost) {
  socketPlayer[socketId] = playerId;
  socketIsHost[socketId] = isHost;
  if (!socketsByPlayer[playerId]) socketsByPlayer[playerId] = new Set();
  socketsByPlayer[playerId].add(socketId);
}

io.on('connection', (socket) => {
  socket.on('room:create', (data, cb) => {
    if (game && !game.ended) {
      return cb({ ok: false, error: 'A game is already in progress.' });
    }
    if (!data.name || !data.pin) return cb({ ok: false, error: 'Name and PIN required.' });
    game = createGame({
      pin: String(data.pin),
      gameType: data.gameType === 'omaha' ? 'omaha' : 'holdem',
      startingStack: Math.max(1, parseInt(data.startingStack) || 1000),
      smallBlind: Math.max(1, parseInt(data.smallBlind) || 5),
      bigBlind: Math.max(1, parseInt(data.bigBlind) || 10),
      rate: Math.max(0.0001, parseFloat(data.rate) || 100), // chips per $1
    });
    const id = crypto.randomUUID();
    const token = genToken();
    tokens[id] = token;
    persistence.saveTokens(tokens);
    const p = freshPlayer(id, data.name.slice(0, 16), game.startingStack);
    p.boughtIn = game.startingStack / game.rate;
    game.players.push(p);
    game.hostId = id;
    registerSocket(socket.id, id, true);
    cb({ ok: true, roomCode: game.roomCode, playerId: id, token });
    broadcastState();
  });

  socket.on('room:join', (data, cb) => {
    if (!game || game.ended) return cb({ ok: false, error: 'No active game. Ask the host to create one.' });
    if (String(data.pin) !== game.pin) return cb({ ok: false, error: 'Incorrect PIN.' });
    if (!data.name) return cb({ ok: false, error: 'Name required.' });
    if (game.players.length >= 10) return cb({ ok: false, error: 'Table is full (10 players).' });
    // reuse seat if name matches a disconnected player? Keep simple: new seat.
    const id = crypto.randomUUID();
    const token = genToken();
    tokens[id] = token;
    persistence.saveTokens(tokens);
    const p = freshPlayer(id, data.name.slice(0, 16), game.startingStack);
    p.boughtIn = game.startingStack / game.rate;
    // joining mid-game: must wait, will be dealt in next hand; owes BB if joining
    // after start (treated like returning from sit-out for fairness).
    if (game.started) p.needsBigBlindOnReturn = true;
    game.players.push(p);
    registerSocket(socket.id, id, false);
    cb({ ok: true, playerId: id, token, isHost: false });
    logEvent(`${p.name} joined the table.`);
    broadcastState();
  });

  socket.on('room:reconnect', (data, cb) => {
    if (!game || game.ended) return cb({ ok: false, error: 'No active game.' });
    const p = findPlayer(data.playerId);
    if (!p || tokens[data.playerId] !== data.token) {
      return cb({ ok: false, error: 'Reconnect failed.' });
    }
    p.connected = true;
    const isHost = p.id === game.hostId;
    registerSocket(socket.id, p.id, isHost);
    cb({ ok: true, isHost });
    broadcastState();
  });

  socket.on('game:action', (data) => {
    const pid = socketPlayer[socket.id];
    if (!pid) return;
    handlePlayerAction(pid, data);
  });

  socket.on('player:sitout', (data) => {
    const pid = socketPlayer[socket.id];
    const p = findPlayer(pid);
    if (!p) return;
    if (data.sitOut) {
      p.sittingOut = true;
      logEvent(`${p.name} is sitting out.`);
      // if currently their turn, auto-fold
      if (game.inHand && game.currentTurn === pid) {
        handlePlayerAction(pid, { type: 'fold' });
        return;
      }
    } else {
      p.sittingOut = false;
      p.needsBigBlindOnReturn = true; // posts BB on return
      logEvent(`${p.name} is back in (will post big blind).`);
    }
    broadcastState();
  });

  socket.on('player:reveal', () => {
    const pid = socketPlayer[socket.id];
    const p = findPlayer(pid);
    if (!p || !p.folded) return; // only after folding
    p.revealed = true;
    logEvent(`${p.name} reveals their cards.`);
    broadcastState();
  });

  socket.on('player:rebuyRequest', (data) => {
    const pid = socketPlayer[socket.id];
    const p = findPlayer(pid);
    if (!p || p.pendingRebuy) return;
    const amount = Math.max(1, parseInt(data.amount) || game.startingStack);
    p.pendingRebuy = { amount };
    emitHostWarning(`${p.name} requested a rebuy of ${amount} chips.`);
    broadcastState();
  });

  /* ---- ADMIN ---- */
  // Multi-device hosts work: all sockets for game.hostId have socketIsHost=true
  // via registerSocket(), so any open tab for the host player can issue admin commands.
  function requireHost() {
    return socketIsHost[socket.id] && socketPlayer[socket.id] === game.hostId;
  }

  socket.on('admin:start', () => {
    if (!requireHost() || !game) return;
    game.started = true;
    game.paused = false;
    if (!game.inHand) startNextHand();
    broadcastState();
  });

  socket.on('admin:pause', (data) => {
    if (!requireHost()) return;
    game.paused = !!data.paused;
    logEvent(game.paused ? 'Game paused by host.' : 'Game resumed by host.');
    if (!game.paused && !game.inHand && game.started) startNextHand();
    broadcastState();
  });

  socket.on('admin:end', () => {
    if (!requireHost()) return;
    game.ended = true;
    game.inHand = false;
    game.currentTurn = null;
    logEvent('Game ended by host.');
    persistence.clearGameState();
    broadcastState();
  });

  socket.on('admin:setBlinds', (data) => {
    if (!requireHost()) return;
    game.smallBlind = Math.max(1, parseInt(data.smallBlind) || game.smallBlind);
    game.bigBlind = Math.max(game.smallBlind, parseInt(data.bigBlind) || game.bigBlind);
    logEvent(`Blinds set to ${game.smallBlind}/${game.bigBlind} (applies next hand).`);
    broadcastState();
  });

  socket.on('admin:rebuyDecision', (data) => {
    if (!requireHost()) return;
    const p = findPlayer(data.playerId);
    if (!p || !p.pendingRebuy) return;
    if (data.approve) {
      const amount = data.amount ? parseInt(data.amount) : p.pendingRebuy.amount;
      p.stack += amount;
      p.boughtIn += amount / game.rate;
      logEvent(`Host approved ${p.name}'s rebuy of ${amount} chips.`);
      emitToast(p.id, `Rebuy approved: +${amount} chips.`);
      persistence.appendRebuyHistory({ timestamp: Date.now(), playerId: p.id, playerName: p.name, amount });
      persistence.saveLedger(game);
    } else {
      logEvent(`Host rejected ${p.name}'s rebuy.`);
      emitToast(p.id, 'Rebuy request rejected.');
    }
    p.pendingRebuy = null;
    broadcastState();
  });

  socket.on('admin:addChips', (data) => {
    if (!requireHost()) return;
    const p = findPlayer(data.playerId);
    if (!p) return;
    const amount = parseInt(data.amount) || 0;
    p.stack = Math.max(0, p.stack + amount);
    if (amount > 0) p.boughtIn += amount / game.rate; // treat manual add as buy-in
    logEvent(`Host adjusted ${p.name}'s stack by ${amount} chips.`);
    persistence.saveLedger(game);
    broadcastState();
  });

  socket.on('admin:sitout', (data) => {
    if (!requireHost()) return;
    const p = findPlayer(data.playerId);
    if (!p) return;
    if (data.sitOut) {
      p.sittingOut = true;
      if (game.inHand && game.currentTurn === p.id) {
        handlePlayerAction(p.id, { type: 'fold' });
        return;
      }
    } else {
      p.sittingOut = false;
      p.needsBigBlindOnReturn = true;
    }
    logEvent(`Host set ${p.name} ${data.sitOut ? 'sitting out' : 'back in'}.`);
    broadcastState();
  });

  socket.on('admin:kick', (data) => {
    if (!requireHost()) return;
    const idx = game.players.findIndex((p) => p.id === data.playerId);
    if (idx === -1 || game.players[idx].id === game.hostId) return;
    const p = game.players[idx];
    // if in hand, fold them first
    if (game.inHand && !p.folded && p.inHand) {
      p.folded = true;
      if (game.currentTurn === p.id) advanceTurn();
    }
    logEvent(`Host removed ${p.name} from the table.`);
    // adjust dealer index if needed
    game.players.splice(idx, 1);
    if (game.dealerIndex >= game.players.length) game.dealerIndex = 0;
    delete socketsByPlayer[p.id];
    broadcastState();
  });

  socket.on('admin:overrule', (data) => {
    if (!requireHost()) return;
    applyOverrule(data.winnerIds || []);
  });

  socket.on('admin:transferHost', (data) => {
    if (!requireHost()) return;
    const target = findPlayer(data.toPlayerId);
    if (!target || data.toPlayerId === game.hostId) return;

    const prevHostId = game.hostId;
    game.hostId = data.toPlayerId;

    for (const sid of (socketsByPlayer[prevHostId] || new Set())) socketIsHost[sid] = false;
    for (const sid of (socketsByPlayer[data.toPlayerId] || new Set())) socketIsHost[sid] = true;

    logEvent(`Host role transferred to ${target.name}.`);
    persistence.saveGameState(game);
    broadcastState();
  });

  socket.on('disconnect', () => {
    const pid = socketPlayer[socket.id];
    if (pid && socketsByPlayer[pid]) {
      socketsByPlayer[pid].delete(socket.id);
      if (socketsByPlayer[pid].size === 0) {
        const p = findPlayer(pid);
        if (p) p.connected = false;
        // Do NOT auto-fold on disconnect; host can manage. Keep seat for reconnect.
      }
    }
    delete socketPlayer[socket.id];
    delete socketIsHost[socket.id];
    broadcastState();
  });
});

/* ===========================================================================
 * STARTUP RESTORE
 * ==========================================================================*/

(function restoreOnStartup() {
  const saved = persistence.loadGameState();
  if (!saved) return;

  game = saved;
  game.paused = true;

  // Restore overrule snapshot in case it was saved separately
  if (!game.previousHandSnapshot) {
    game.previousHandSnapshot = persistence.loadOverruleSnapshot();
  }

  // Re-evaluate the between-hand countdown timer
  if (game.countdownEndsAt) {
    const remaining = game.countdownEndsAt - Date.now();
    if (remaining <= 0) {
      // Countdown already expired — clear showdown display; host resume starts next hand
      game.showdownResult = null;
      game.countdownEndsAt = null;
    } else {
      // Still time left — restart the timer for the remaining duration
      setTimeout(() => {
        if (!game || game.ended || game.paused) return;
        if (game.countdownEndsAt && Date.now() >= game.countdownEndsAt - 200) {
          game.showdownResult = null;
          game.countdownEndsAt = null;
          startNextHand();
        }
      }, remaining);
    }
  }

  // logEvent requires game to be set (already is)
  logEvent('Server restarted. Game auto-paused — resume when players reconnect.');

  console.log(`\n  Restored game: room ${game.roomCode}, hand #${game.handNumber}, ` +
              `${game.players.length} player(s). AUTO-PAUSED.`);
})();

server.listen(PORT, () => {
  console.log(`\n  Poker app running at http://localhost:${PORT}`);
  console.log(`  Open the host view at  http://localhost:${PORT}/host.html\n`);
});
