'use strict';

function stillInHand(game) {
  return game.players.filter((p) => p.inHand && !p.folded);
}

function activeNotAllIn(game) {
  return game.players.filter((p) => p.inHand && !p.folded && !p.allIn);
}

function bettingComplete(game) {
  const contenders = stillInHand(game);
  if (contenders.length <= 1) return true;
  const canAct = activeNotAllIn(game);
  if (canAct.length === 0) return true;
  for (const p of canAct) {
    if (!p.hasActed) return false;
    if (p.bet !== game.currentBet) return false;
  }
  return true;
}

function rebuildPots(game) {
  const committed = game.players
    .map((p) => ({ id: p.id, amount: p.totalCommitted, inHand: p.inHand && !p.folded }))
    .filter((c) => c.amount > 0);

  if (committed.length === 0) {
    game.pots = [];
    return;
  }

  const pots = [];
  const levels = [...new Set(committed.map((c) => c.amount))].sort((a, b) => a - b);
  let prev = 0;
  for (const level of levels) {
    const layer = level - prev;
    const contributorsAtLevel = committed.filter((c) => c.amount >= level);
    const amount = layer * contributorsAtLevel.length;
    const eligible = contributorsAtLevel
      .filter((c) => c.inHand)
      .map((c) => c.id);
    if (amount > 0) {
      const key = eligible.slice().sort().join(',');
      const existing = pots.find((p) => p._key === key);
      if (existing) existing.amount += amount;
      else pots.push({ amount, eligible, _key: key });
    }
    prev = level;
  }
  game.pots = pots.map((p) => ({ amount: p.amount, eligible: p.eligible }));
}

function collectBetsIntoPots(game) {
  const contributors = game.players.filter((p) => p.bet > 0);
  if (contributors.length === 0) return;
  for (const p of game.players) p.bet = 0;
  rebuildPots(game);
}

module.exports = { stillInHand, activeNotAllIn, bettingComplete, rebuildPots, collectBetsIntoPots };
