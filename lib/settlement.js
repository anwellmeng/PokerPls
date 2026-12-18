'use strict';

function ledger(game) {
  const dollars = chips => +(chips / game.rate).toFixed(2);
  return game.players.concat(game.departed).map(p => {
    const paid = p.buyInChips ?? Math.round(p.boughtIn * game.rate);
    const value = p.stack + (p.cashedOut || 0);
    return {
      id: p.id, name: p.name, stack: p.stack, buyInChips: paid, cashedOut: p.cashedOut || 0,
      boughtInDollars: dollars(paid), chipValueDollars: dollars(value),
      netChips: value - paid, netDollars: dollars(value - paid),
    };
  });
}

function cashOut(game, player) {
  const { id, name, buyInChips, boughtIn, stack, cashedOut = 0 } = player;
  game.departed.push({ id, name, buyInChips, boughtIn, stack: 0, cashedOut: cashedOut + stack });
}

// Validate the entire correction before touching stacks. A shortfall in one
// side pot can never be paid from a different pot or from an unrelated seat.
function correctShowdown(game, { winnerIds, handNumber, potWinners }) {
  const snap = game.previousHandSnapshot;
  const fail = message => ({ ok: false, message });
  if (!snap?.pots || (handNumber != null && snap.handNumber !== handNumber))
    return fail('That showdown is no longer available.');
  if (potWinners && (!Array.isArray(potWinners) || potWinners.length !== snap.pots.length))
    return fail('Check the selections for each pot.');
  const find = id => game.players.find(p => p.id === id && !p.leaving);
  const splits = [];
  for (const [i, pot] of snap.pots.entries()) {
    const selection = potWinners ? potWinners[i] : winnerIds;
    if (!Array.isArray(selection) || !selection.length || !selection.every(find))
      return fail('Select a seated winner for each pot.');
    const ids = pot.eligible.filter(id => selection.includes(id));
    if (potWinners && ids.length !== selection.length)
      return fail('Only eligible players can win each pot.');
    splits.push(ids.length ? ids : pot.winners);
  }
  const available = new Map(game.players.map(p => [p.id, p.stack]));
  const winnings = new Map();
  let shortfall = 0;
  const share = (amount, n, i) => Math.floor(amount / n) + (i < amount % n ? 1 : 0);
  for (const [i, pot] of snap.pots.entries()) {
    const ids = splits[i];
    let recoverable = 0;
    if (pot.winners.some(id => !find(id)) || ids.some(id => !find(id)))
      return fail('A player has cashed out. Settle the correction manually.');
    for (const [j, id] of pot.winners.entries()) {
      const amount = share(pot.amount, pot.winners.length, j);
      const take = Math.min(amount, available.get(id));
      available.set(id, available.get(id) - take);
      recoverable += take;
      shortfall += amount - take;
    }
    for (const [j, id] of ids.entries()) {
      winnings.set(id, (winnings.get(id) || 0) + share(recoverable, ids.length, j));
    }
  }
  const winners = [...winnings].map(([id, amount]) => ({
    id, name: find(id).name, amount, handName: 'Corrected by host',
  }));
  const balance = p => available.get(p.id) + (winnings.get(p.id) || 0);
  if (game.inHand && game.players.some(p =>
    p.inHand && !p.folded && !p.allIn && balance(p) === 0))
    return fail('This change would empty an active stack. Correct it between hands.');
  for (const p of game.players) p.stack = balance(p);
  game.previousHandSnapshot = null;
  game.lastShowdown = { handNumber: snap.handNumber, winners };
  if (game.showdownResult?.handNumber === snap.handNumber) game.showdownResult.winners = winners;
  const message = 'Hand #' + snap.handNumber + ' corrected: ' +
    winners.map(w => w.name + ' +' + w.amount).join(', ') +
    (shortfall ? '. SHORTFALL: settle ' + shortfall + ' chips manually.' : '.');
  return { ok: true, handNumber: snap.handNumber, winners, shortfall, message };
}

module.exports = { ledger, cashOut, correctShowdown };
