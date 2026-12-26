'use strict';

const crypto = require('crypto');

const RANKS = '23456789TJQKA'; // index 0..12 -> value 2..14
const SUITS = 'cdhs';

function makeDeck() {
  const deck = [];
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s);
  return deck;
}

function shuffle(deck) {
  // Fisher-Yates with crypto randomness for fairer shuffles
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function rankVal(card) {
  return RANKS.indexOf(card[0]) + 2;
}

function suitOf(card) {
  return card[1];
}

function combinations(arr, k) {
  const res = [];
  const n = arr.length;
  const idx = Array.from({ length: k }, (_, i) => i);
  if (k > n) return res;
  while (true) {
    res.push(idx.map((i) => arr[i]));
    let i = k - 1;
    while (i >= 0 && idx[i] === i + n - k) i--;
    if (i < 0) break;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
  return res;
}

/* Evaluate exactly 5 cards -> comparable score object.
 * Returns {cat, tiebreak:[...], name}. Higher cat / lexicographically higher
 * tiebreak wins. Categories:
 * 8 straight flush, 7 quads, 6 full house, 5 flush, 4 straight,
 * 3 trips, 2 two pair, 1 pair, 0 high card */
function eval5(cards) {
  const vals = cards.map(rankVal).sort((a, b) => b - a);
  const suits = cards.map(suitOf);
  const isFlush = suits.every((s) => s === suits[0]);

  // unique descending values for straight detection
  const uniq = [...new Set(vals)].sort((a, b) => b - a);
  let straightHigh = 0;
  if (uniq.length >= 5) {
    for (let i = 0; i + 4 < uniq.length; i++) {
      if (uniq[i] - uniq[i + 4] === 4) {
        straightHigh = uniq[i];
        break;
      }
    }
    // wheel A-2-3-4-5
    if (
      !straightHigh &&
      uniq.includes(14) &&
      uniq.includes(5) &&
      uniq.includes(4) &&
      uniq.includes(3) &&
      uniq.includes(2)
    ) {
      straightHigh = 5;
    }
  }

  // count ranks
  const counts = {};
  for (const v of vals) counts[v] = (counts[v] || 0) + 1;
  // groups sorted by count desc then value desc
  const groups = Object.entries(counts)
    .map(([v, c]) => ({ v: +v, c }))
    .sort((a, b) => b.c - a.c || b.v - a.v);

  const NAMES = [
    'High Card',
    'Pair',
    'Two Pair',
    'Three of a Kind',
    'Straight',
    'Flush',
    'Full House',
    'Four of a Kind',
    'Straight Flush',
  ];

  if (isFlush && straightHigh) {
    return { cat: 8, tiebreak: [straightHigh], name: NAMES[8] };
  }
  if (groups[0].c === 4) {
    const kicker = groups.find((g) => g.c === 1).v;
    return { cat: 7, tiebreak: [groups[0].v, kicker], name: NAMES[7] };
  }
  if (groups[0].c === 3 && groups[1] && groups[1].c >= 2) {
    return { cat: 6, tiebreak: [groups[0].v, groups[1].v], name: NAMES[6] };
  }
  if (isFlush) {
    return { cat: 5, tiebreak: vals, name: NAMES[5] };
  }
  if (straightHigh) {
    return { cat: 4, tiebreak: [straightHigh], name: NAMES[4] };
  }
  if (groups[0].c === 3) {
    const kickers = groups.filter((g) => g.c === 1).map((g) => g.v);
    return { cat: 3, tiebreak: [groups[0].v, ...kickers], name: NAMES[3] };
  }
  if (groups[0].c === 2 && groups[1] && groups[1].c === 2) {
    const pairHi = Math.max(groups[0].v, groups[1].v);
    const pairLo = Math.min(groups[0].v, groups[1].v);
    const kicker = groups.find((g) => g.c === 1).v;
    return { cat: 2, tiebreak: [pairHi, pairLo, kicker], name: NAMES[2] };
  }
  if (groups[0].c === 2) {
    const kickers = groups.filter((g) => g.c === 1).map((g) => g.v);
    return { cat: 1, tiebreak: [groups[0].v, ...kickers], name: NAMES[1] };
  }
  return { cat: 0, tiebreak: vals, name: NAMES[0] };
}

function compareScore(a, b) {
  if (a.cat !== b.cat) return a.cat - b.cat;
  for (let i = 0; i < Math.max(a.tiebreak.length, b.tiebreak.length); i++) {
    const x = a.tiebreak[i] || 0;
    const y = b.tiebreak[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

/* Best hand for a player.
 * Hold'em: best 5 of (2 hole + 5 community).
 * Omaha: exactly 2 hole + exactly 3 community. */
function bestHand(hole, community, gameType) {
  let best = null;
  if (gameType === 'omaha') {
    const holeCombos = combinations(hole, 2);
    const commCombos = combinations(community, 3);
    for (const h of holeCombos) {
      for (const c of commCombos) {
        const score = eval5([...h, ...c]);
        if (!best || compareScore(score, best) > 0) best = score;
      }
    }
  } else {
    const all = [...hole, ...community];
    const combos = combinations(all, 5);
    for (const c of combos) {
      const score = eval5(c);
      if (!best || compareScore(score, best) > 0) best = score;
    }
  }
  return best;
}

function bestHandWithCards(hole, community, gameType) {
  let best = null;
  if (gameType === 'omaha') {
    if (hole.length < 2 || community.length < 3) return null;
    const holeCombos = combinations(hole, 2);
    const commCombos = combinations(community, 3);
    for (const h of holeCombos) {
      for (const c of commCombos) {
        const cards = [...h, ...c];
        const score = eval5(cards);
        if (!best || compareScore(score, best) > 0) best = { ...score, cards };
      }
    }
  } else {
    const all = [...hole, ...community];
    if (all.length < 5) return null;
    const combos = combinations(all, 5);
    for (const cards of combos) {
      const score = eval5(cards);
      if (!best || compareScore(score, best) > 0) best = { ...score, cards };
    }
  }
  return best;
}

const RANK_NAMES = {
  14: 'Ace', 13: 'King', 12: 'Queen', 11: 'Jack',
  10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2',
};
const RANK_SHORT = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2' };
const rankPlural = (v) => (v === 6 ? '6s' : RANK_NAMES[v] + 's');

function describeHandParts(hole, community, gameType) {
  if (!hole || !hole.length) return null;
  if (community.length < 3) {
    if (gameType === 'omaha' || hole.length < 2) return null;
    const vals = hole.map(rankVal).sort((a, b) => b - a);
    if (vals[0] === vals[1]) {
      return {
        key: 'pairPreflop',
        vars: { rank: RANK_NAMES[vals[0]], rankPlural: rankPlural(vals[0]), short: RANK_SHORT[vals[0]] },
      };
    }
    return {
      key: 'highCardPreflop',
      vars: { rank: RANK_NAMES[vals[0]], rankPlural: rankPlural(vals[0]), short: RANK_SHORT[vals[0]] },
    };
  }
  const best = bestHandWithCards(hole, community, gameType);
  if (!best) return null;
  const tb = best.tiebreak;
  const vars = {
    rank: RANK_NAMES[tb[0]],
    rankPlural: rankPlural(tb[0]),
    short: RANK_SHORT[tb[0]],
    ...(tb[1] != null ? { rank2: RANK_NAMES[tb[1]], short2: RANK_SHORT[tb[1]] } : {}),
  };
  switch (best.cat) {
    case 8: return { key: tb[0] === 14 ? 'royalFlush' : 'straightFlush', vars };
    case 7: return { key: 'quads', vars };
    case 6: return { key: 'fullHouse', vars };
    case 5: return { key: 'flush', vars };
    case 4: return { key: 'straight', vars };
    case 3: return { key: 'trips', vars };
    case 2: return { key: 'twoPair', vars };
    case 1: return { key: 'pair', vars };
    default: return { key: 'highCard', vars };
  }
}

function formatHandParts(parts) {
  if (!parts) return null;
  const { key, vars } = parts;
  switch (key) {
    case 'royalFlush': return 'Royal Flush';
    case 'straightFlush': return 'Straight Flush · ' + vars.short + '-high';
    case 'quads': return 'Quads · ' + vars.short;
    case 'fullHouse': return 'Full House · ' + vars.short + '/' + vars.short2;
    case 'flush': return 'Flush · ' + vars.short + '-high';
    case 'straight': return 'Straight · ' + vars.short + '-high';
    case 'trips': return 'Trips · ' + vars.short;
    case 'twoPair': return 'Two Pair · ' + vars.short + ' & ' + vars.short2;
    case 'pair':
    case 'pairPreflop': return 'Pair of ' + vars.rankPlural;
    default: return vars.rank + ' high';
  }
}

function describeHand(hole, community, gameType) {
  return formatHandParts(describeHandParts(hole, community, gameType));
}

module.exports = {
  makeDeck, shuffle, combinations, eval5, compareScore,
  bestHand, bestHandWithCards, describeHand, describeHandParts, formatHandParts,
};
