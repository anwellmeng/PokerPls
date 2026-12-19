'use strict';
const { randomUUID } = require('crypto');
const PAGE = 50;

// One conversation per live room. Never attach messages or limits to the game.
function createChat() {
  const session = randomUUID();
  const messages = [];
  const recent = new Map();
  function send(player, text) {
    if (typeof text !== 'string' || !text.trim()) return { error: 'Enter a message.' };
    if (text.length > 1000 || Array.from(text).length > 500)
      return { error: 'Use up to 500 characters.' };
    const now = performance.now();
    const times = (recent.get(player.id) || []).filter(time => now - time < 5000);
    if (times.length >= 5) return { error: 'Slow down. Send up to 5 messages in 5 seconds.' };
    recent.set(player.id, [...times, now]);
    const message = { session, id: messages.length + 1, playerId: player.id, name: player.name, text };
    messages.push(message);
    return { message };
  }

  function history(query) {
    const total = messages.length;
    let end = total;
    const valid = n => Number.isSafeInteger(n) && n >= 0 && n <= total;
    if (query?.session === session) {
      if (valid(query.after)) {
        end = Math.min(total, query.after + PAGE);
        return { session, total, messages: messages.slice(query.after, end) };
      }
      if (valid(query.before) && query.before > 0) end = query.before - 1;
    }
    return { session, total, messages: messages.slice(Math.max(0, end - PAGE), end) };
  }
  return { send, history };
}

module.exports = { createChat };
