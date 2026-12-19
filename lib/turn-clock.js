'use strict';

const TURN_MS = 60_000;
const BANK_MS = 60_000;

// Only remaining durations live on the game. A running process uses a monotonic
// clock, while recovery needs a wall-clock reference from the last snapshot.
function remaining(clock, actor) {
  return Math.min(clock.regularMs + actor.timeBankMs, clock.offlineMs ?? Infinity);
}

function spend(clock, actor, elapsed) {
  const used = Math.min(Math.max(0, elapsed), remaining(clock, actor));
  const regular = Math.min(used, clock.regularMs);
  clock.regularMs -= regular;
  actor.timeBankMs -= used - regular;
  if (clock.offlineMs != null) clock.offlineMs -= used;
}

function createClock(now = () => performance.now()) {
  let last;
  const sample = () => Math.floor(now());
  function tick(game) {
    const time = sample();
    const c = game.clock;
    if (c && !game.paused && last != null) {
      spend(c, game.players.find(p => p.id === c.actorId), time - last);
    }
    last = game.paused ? null : time;
  }

  // Called after a transition. A new street can open with the previous actor.
  function sync(game) {
    const actor = game.players.find(p => p.id === game.currentTurn);
    if (!actor || !game.inHand || game.ended) {
      game.clock = null;
      game.disconnectDeadline = null;
      last = null;
      return;
    }
    game.turnNumber ||= 1;
    if (game.clock?.number !== game.turnNumber || game.clock.actorId !== actor.id) {
      game.clock = { number: game.turnNumber, actorId: actor.id, regularMs: TURN_MS, offlineMs: null };
      last = sample();
    }
    const c = game.clock;
    if (actor.connected && c.offlineMs !== 0) c.offlineMs = null;
    if (!actor.connected) c.offlineMs ??= game.disconnectSeconds * 1000;
    game.disconnectDeadline = !game.paused && c.offlineMs != null ? Date.now() + c.offlineMs : null;
    if (game.paused) last = null;
    else last ??= sample();
    return remaining(c, actor);
  }

  function restore(game) {
    for (const player of game.players) player.timeBankMs ??= BANK_MS;
    const c = game.clock;
    if (c && !game.paused && game.clockSavedAt != null) {
      spend(c, game.players.find(p => p.id === c.actorId), Date.now() - game.clockSavedAt);
    }
    delete game.clockSavedAt;
    game.paused = true;
    sync(game);
  }

  return { tick, sync, restore };
}

module.exports = { createClock, remaining, BANK_MS };
