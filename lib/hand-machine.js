'use strict';

/* ============================================================================
 * HAND STATE MACHINE
 *
 * Pure hand-flow logic extracted from server.js. No socket.io, no fs.
 * Functions mutate the passed-in `game` object and return a result of shape:
 *
 *   { ok: boolean, effects: Effect[], data?: {...}, done?: boolean }
 *
 * The table controller drives side effects and persistence. The
 * machine never broadcasts, emits, or persists directly — it only describes
 * what should happen.
 *
 * Effect descriptors:
 *   { type: 'LOG',          message }
 *   { type: 'TOAST',        playerId, message }
 *   { type: 'BROADCAST' }
 *   { type: 'SAVE_GAME' }
 *   { type: 'SAVE_HAND',    winners, contenders }
 *   { type: 'SCHEDULE_NEXT', delayMs }
 *
 * State (game.stage): idle -> preflop -> flop -> turn -> river -> showdown
 * ==========================================================================*/

const { makeDeck, shuffle, bestHand, bestHandWithCards, compareScore } = require('./poker-logic');
const engine = require('./game-engine');

/* ---------------------------------------------------------------------------
 * Private helpers (seat/turn math, blind posting, street dealing)
 * ------------------------------------------------------------------------ */

function eligiblePlayers(game) {
  // players that can be dealt in: have chips and not sitting out
  return game.players.filter((p) => p.stack > 0 && !p.sittingOut && !p.leaving && p.connected !== false);
}

function nextOccupiedSeat(game, fromIndex, predicate) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    if (predicate(game.players[idx])) return idx;
  }
  return fromIndex;
}

function handOrderFromDealer(game) {
  // seats in betting order starting at dealer, only inHand players
  const n = game.players.length;
  const order = [];
  for (let step = 0; step < n; step++) {
    const idx = (game.dealerIndex + step) % n;
    if (game.players[idx].inHand) order.push(idx);
  }
  return order;
}

function playerToActAfter(game, seatIndex) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (seatIndex + step) % n;
    const p = game.players[idx];
    if (p.inHand && !p.folded && !p.allIn) return p.id;
  }
  return null;
}

function postBlind(player, amount, label) {
  // Mutates the player and returns the log message (caller wraps in a LOG effect).
  const pay = Math.min(amount, player.stack);
  player.stack -= pay;
  player.bet += pay;
  player.totalCommitted += pay;
  if (player.stack === 0) player.allIn = true;
  return `${player.name} posts ${label} ${pay}`;
}

function dealNextStreet(game) {
  // Advances game.stage one street and deals the community cards for it.
  // River has no next street to deal: returns { done:true } to signal showdown.
  if (game.stage === 'preflop') {
    game.stage = 'flop';
    game.deck.pop(); // burn
    game.community.push(game.deck.pop(), game.deck.pop(), game.deck.pop());
    return { log: `Flop: ${game.community.slice(0, 3).join(' ')}`, done: false };
  } else if (game.stage === 'flop') {
    game.stage = 'turn';
    game.deck.pop();
    game.community.push(game.deck.pop());
    return { log: `Turn: ${game.community[3]}`, done: false };
  } else if (game.stage === 'turn') {
    game.stage = 'river';
    game.deck.pop();
    game.community.push(game.deck.pop());
    return { log: `River: ${game.community[4]}`, done: false };
  }
  // already at river (or beyond): nothing to deal, go to showdown
  return { log: null, done: true };
}

function gatherContenders(game, showdown) {
  // snapshot of contenders' hole cards for overrule/showdown display
  return engine.stillInHand(game).map((p) => ({
    id: p.id,
    name: p.name,
    hole: showdown ? p.hole : null,
  }));
}

function beginDecision(game, seat) {
  game.currentTurn = playerToActAfter(game, seat);
  if (game.currentTurn) game.turnNumber = (game.turnNumber || 0) + 1;
}

function advanceTurnInternal(game) {
  if (!game.currentTurn) return;
  const seat = game.players.findIndex((p) => p.id === game.currentTurn);
  beginDecision(game, seat);
}

/* ---------------------------------------------------------------------------
 * Exported state-machine API
 * ------------------------------------------------------------------------ */

function startHand(game) {
  const eligible = eligiblePlayers(game);
  // Clear the previous hand even when the table must wait for a second seat.
  game.community = [];
  game.pots = [];
  game.deck = [];
  game.currentBet = 0;
  game.lastAggressor = null;
  game.showdownResult = null;
  game.countdownEndsAt = null;
  for (const p of game.players) {
    if (p.connected === false) p.needsBigBlindOnReturn = true;
    p.hole = [];
    p.folded = false;
    p.allIn = false;
    p.bet = 0;
    p.totalCommitted = 0;
    p.hasActed = false;
    p.revealed = false;
    p.inHand = eligible.length >= 2 && eligible.includes(p);
  }
  if (eligible.length < 2) {
    game.inHand = false;
    game.stage = 'idle';
    game.currentTurn = null;
    return {
      ok: false,
      effects: [
        { type: 'LOG', message: 'Waiting for at least 2 active players to start a hand.' },
        { type: 'BROADCAST' },
      ],
    };
  }

  if (game.nextBlinds) {
    Object.assign(game, game.nextBlinds);
    game.nextBlinds = null;
  }
  game.handNumber++;
  game.handActions = [];
  game.inHand = true;
  game.stage = 'preflop';
  game.minRaise = game.bigBlind;
  game.deck = shuffle(makeDeck());

  // advance dealer button to next eligible player
  game.dealerIndex = nextOccupiedSeat(game, game.dealerIndex, (p) => p.inHand);

  const order = handOrderFromDealer(game);
  const effects = [];

  // Post blinds. Heads-up: dealer is SB.
  let sbSeat, bbSeat;
  if (order.length === 2) {
    sbSeat = game.dealerIndex;
    bbSeat = order.filter((i) => i !== game.dealerIndex)[0];
  } else {
    sbSeat = order[1];
    bbSeat = order[2];
  }

  for (const seat of order) {
    const player = game.players[seat];
    const returning = player.needsBigBlindOnReturn;
    if (seat === bbSeat || returning || seat === sbSeat) {
      const small = seat === sbSeat && !returning;
      const label = small ? 'small blind' : returning ? 'returning big blind' : 'big blind';
      effects.push({ type: 'LOG', message: postBlind(player, small ? game.smallBlind : game.bigBlind, label) });
    }
    player.needsBigBlindOnReturn = false;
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

  effects.push({ type: 'LOG', message: `--- Hand #${game.handNumber} dealt (${game.gameType}) ---` });

  // first to act preflop: seat after BB
  beginDecision(game, bbSeat);

  const actors = engine.activeNotAllIn(game);
  if (actors.length === 0 || (actors.length === 1 &&
      actors[0].bet >= Math.max(...engine.stillInHand(game).map((p) => p.bet)))) {
    const runout = advanceStreet(game);
    return { ...runout, effects: [...effects, ...runout.effects] };
  }
  effects.push({ type: 'SAVE_GAME' }, { type: 'BROADCAST' });
  return { ok: true, effects };
}

// Short all-ins require a call but only a full raise (possibly cumulative)
// reopens raising for a player who has already acted.
function canRaise(game, p) {
  return p.inHand && !p.folded && !p.allIn && p.bet + p.stack > game.currentBet &&
    (!p.hasActed || game.currentBet - p.bet >= game.minRaise) &&
    engine.activeNotAllIn(game).some((other) => other.id !== p.id);
}

function applyAction(game, playerId, action) {
  if (game.paused || game.ended || !action) return { ok: false, effects: [] };
  if (!game.inHand) return { ok: false, effects: [] };
  if (game.currentTurn !== playerId) {
    return { ok: false, effects: [{ type: 'TOAST', playerId, message: 'Not your turn.' }] };
  }
  const p = game.players.find((x) => x.id === playerId);
  if (!p || p.folded || p.allIn) return { ok: false, effects: [] };

  const toCall = game.currentBet - p.bet;
  const effects = [];

  switch (action.type) {
    case 'fold': {
      p.folded = true;
      p.hasActed = true;
      effects.push({ type: 'LOG', message: `${p.name} folds` });
      break;
    }
    case 'check': {
      if (toCall > 0) {
        return { ok: false, effects: [{ type: 'TOAST', playerId, message: 'Cannot check facing a bet.' }] };
      }
      p.hasActed = true;
      effects.push({ type: 'LOG', message: `${p.name} checks` });
      break;
    }
    case 'call': {
      if (toCall <= 0) return { ok: false, effects: [] };
      const pay = Math.min(toCall, p.stack);
      p.stack -= pay;
      p.bet += pay;
      p.totalCommitted += pay;
      if (p.stack === 0) p.allIn = true;
      p.hasActed = true;
      effects.push({ type: 'LOG', message: `${p.name} calls ${pay}${p.allIn ? ' (all-in)' : ''}` });
      break;
    }
    case 'raise': {
      // amount is the total bet the player wants to make this round
      const target = action.amount;
      const maxTotal = p.bet + p.stack;
      if (!canRaise(game, p) || !Number.isSafeInteger(target) || target <= game.currentBet || target > maxTotal) {
        return { ok: false, effects: [{ type: 'TOAST', playerId, message: 'Choose a legal raise or call.' }] };
      }
      const raiseBy = target - game.currentBet;
      const isAllIn = target === maxTotal;
      // Must be at least a min-raise unless going all-in for less.
      if (!isAllIn && raiseBy < game.minRaise) {
        return {
          ok: false,
          effects: [{ type: 'TOAST', playerId, message: `Minimum raise is to ${game.currentBet + game.minRaise}.` }],
        };
      }
      const pay = target - p.bet;
      if (pay > p.stack) return { ok: false, effects: [] };
      p.stack -= pay;
      p.bet = target;
      p.totalCommitted += pay;
      if (p.stack === 0) p.allIn = true;
      // A full raise reopens action.
      if (raiseBy >= game.minRaise) {
        game.minRaise = raiseBy;
        game.lastAggressor = p.id;
        for (const other of engine.activeNotAllIn(game)) {
          if (other.id !== p.id) other.hasActed = false;
        }
      }
      game.currentBet = target;
      p.hasActed = true;
      effects.push({ type: 'LOG', message: `${p.name} raises to ${target}${p.allIn ? ' (all-in)' : ''}` });
      break;
    }
    default:
      return { ok: false, effects: [] };
  }

  const resolution = resolveAfterAction(game);
  effects.push(...resolution.effects);
  return { ok: true, effects, done: resolution.done };
}

function resolveAfterAction(game) {
  // Everyone but one folded?
  if (engine.stillInHand(game).length === 1) {
    engine.collectBetsIntoPots(game);
    const won = awardUncontested(game);
    const ended = endHand(game, won.data.winners, won.data.contenders);
    return { effects: [...won.effects, ...ended.effects], done: true };
  }

  if (engine.bettingComplete(game)) {
    return advanceStreet(game);
  }

  const actors = engine.activeNotAllIn(game);
  if (actors.length === 1 && actors[0].bet >= game.currentBet) return advanceStreet(game);
  advanceTurnInternal(game);
  return { effects: [{ type: 'BROADCAST' }, { type: 'SAVE_GAME' }], done: false };
}

function advanceStreet(game) {
  engine.collectBetsIntoPots(game);
  // reset round
  game.currentBet = 0;
  game.minRaise = game.bigBlind;
  for (const p of game.players) p.hasActed = false;

  const effects = [];
  const canAct = engine.activeNotAllIn(game);
  const contenders = engine.stillInHand(game);

  // Defensive: only one contender left -> award without showdown.
  if (contenders.length === 1) {
    const won = awardUncontested(game);
    const ended = endHand(game, won.data.winners, won.data.contenders);
    return { ok: true, effects: [...won.effects, ...ended.effects], done: true };
  }

  // If no one can further act (<=1 non-all-in, multiple contenders), auto-run
  // the remaining streets and go straight to showdown.
  if (canAct.length <= 1 && contenders.length > 1) {
    for (;;) {
      const step = dealNextStreet(game);
      if (step.log) effects.push({ type: 'LOG', message: step.log });
      if (step.done) break;
    }
    const sd = runShowdown(game);
    const ended = endHand(game, sd.data.winners, sd.data.contenders);
    return { ok: true, effects: [...effects, ...sd.effects, ...ended.effects], done: true };
  }

  // Normal: deal a single street.
  const step = dealNextStreet(game);
  if (step.log) effects.push({ type: 'LOG', message: step.log });
  if (step.done) {
    // river is complete -> showdown
    const sd = runShowdown(game);
    const ended = endHand(game, sd.data.winners, sd.data.contenders);
    return { ok: true, effects: [...effects, ...sd.effects, ...ended.effects], done: true };
  }

  // first to act post-flop: first inHand non-folded non-allin after dealer
  beginDecision(game, game.dealerIndex);
  game.lastAggressor = game.currentTurn;
  if (!game.currentTurn) {
    // nobody to act, continue to the next street
    const next = advanceStreet(game);
    return { ok: true, effects: [...effects, ...next.effects], done: next.done };
  }

  effects.push({ type: 'BROADCAST' }, { type: 'SAVE_GAME' });
  return { ok: true, effects, done: false };
}

function runShowdown(game) {
  game.stage = 'showdown';
  // A forced fold can leave the highest bet with no live claimant. Return
  // only the unmatched portion before the departing seat is cashed out.
  const [high, second] = [...game.players].sort((a, b) => b.totalCommitted - a.totalCommitted);
  const effects = [];
  if (high.folded && high.totalCommitted > second.totalCommitted) {
    const refund = high.totalCommitted - second.totalCommitted;
    high.totalCommitted -= refund;
    high.stack += refund;
    effects.push({ type: 'LOG', message: `${high.name} gets ${refund} uncalled chips back.` });
  }
  engine.rebuildPots(game);
  // Matched chips forfeited by multiple forced folds remain in play.
  const dead = game.pots.find(pot => !pot.eligible.length);
  if (dead) {
    game.pots = game.pots.filter(pot => pot !== dead);
    game.pots[game.pots.length - 1].amount += dead.amount;
  }

  const contenders = engine.stillInHand(game);
  // Evaluate each contender's best hand
  const evals = {};
  for (const p of contenders) {
    evals[p.id] = bestHandWithCards(p.hole, game.community, game.gameType) || bestHand(p.hole, game.community, game.gameType);
    p.revealed = true; // shown at showdown
  }

  const awards = [];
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
    const ordered = handOrderFromDealer(game)
      .map((i) => game.players[i].id)
      .filter((id) => winnerIds.includes(id));
    awards.push({ amount: pot.amount, eligible, winners: ordered });
    for (const id of ordered) {
      let amt = share;
      if (remainder > 0) {
        amt += 1;
        remainder--;
      }
      const pl = game.players.find((x) => x.id === id);
      pl.stack += amt;
      winnersAgg[id] = (winnersAgg[id] || 0) + amt;
    }
  }

  game.showdownPots = awards;
  const winners = Object.entries(winnersAgg).map(([id, amount]) => {
    const pl = game.players.find((x) => x.id === id);
    return {
      id, name: pl.name, amount, handName: evals[id].name,
      ...(evals[id].cards ? { winningCards: evals[id].cards } : {}),
    };
  });
  effects.push(...winners.map((w) => ({
    type: 'LOG',
    message: `${w.name} wins ${w.amount} with ${w.handName}`,
  })));

  return { ok: true, effects, data: { winners, contenders: gatherContenders(game, true) } };
}

function awardUncontested(game) {
  engine.rebuildPots(game);
  const winner = engine.stillInHand(game)[0];
  const total = game.pots.reduce((s, p) => s + p.amount, 0);
  winner.stack += total;
  const winners = [{ id: winner.id, name: winner.name, amount: total, handName: 'Uncontested' }];
  return {
    ok: true,
    effects: [{ type: 'LOG', message: `${winner.name} wins ${total} (all others folded)` }],
    data: { winners, contenders: gatherContenders(game, false) },
  };
}

function endHand(game, winners, contenders) {
  game.inHand = false;

  // A fold win is private and must not consume the last showdown correction.
  const contested = contenders.length > 1;
  if (contested) game.previousHandSnapshot = {
    pots: game.showdownPots,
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
    contenders,
  };
  if (contested) game.lastShowdown = { handNumber: game.handNumber, winners };

  game.currentTurn = null;
  game.stage = contested ? 'showdown' : 'uncontested';

  // 10-second countdown to next hand
  game.countdownEndsAt = Date.now() + 10000;

  return {
    ok: true,
    effects: [
      { type: 'SAVE_HAND', winners, contenders },
      { type: 'SAVE_GAME' },
      { type: 'BROADCAST' },
      { type: 'SCHEDULE_NEXT', delayMs: 10000 },
    ],
  };
}

// A departing player keeps their committed chips in the pot. An all-in
// hand stays live until showdown. Do not skip the current actor on a forced fold.
function withdraw(game, player) {
  if (!game.inHand || !player.inHand || player.folded || player.allIn) return [];
  const onTurn = player.id === game.currentTurn;
  player.folded = true;
  const effects = [{ type: 'LOG', message: player.name + ' folds' }];
  if (onTurn || engine.bettingComplete(game) || engine.stillInHand(game).length === 1 ||
      (engine.activeNotAllIn(game).length === 1 &&
       engine.activeNotAllIn(game)[0].bet >= game.currentBet)) {
    effects.push(...resolveAfterAction(game).effects);
  }
  return effects;
}

module.exports = {
  startHand,
  applyAction,
  advanceStreet,
  runShowdown,
  endHand,
  awardUncontested,
  withdraw,
  canRaise,
  eligiblePlayers,
};
