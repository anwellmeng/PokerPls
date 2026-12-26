'use strict';
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { attachTable } = require('../../lib/table');

// Replace only the transport. Real game logic, timers, local persistence and
// per-player serialization are exercised without opening a public port.
function openTable(options = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'home-poker-'));
  const before = process.env.POKER_DATA_DIR;
  process.env.POKER_DATA_DIR = folder;
  jest.resetModules();
  let io, table;
  const store = require('../../lib/persistence');
  function restart(crash = false) {
    table?.close({ crash });
    io = new EventEmitter();
    table = attachTable(io, store, options);
  }
  restart();
  function client(event, data) {
    // Keep the two directions apart, as a real socket does (prevents table:taunt loops).
    const inbound = new EventEmitter(), socket = new EventEmitter();
    const server = { on: (type, fn) => inbound.on(type, fn), emit: (type, payload) => socket.emit(type, payload) };
    const c = {
      socket,
      messages: [],
      send(type, payload) {
        let reply;
        inbound.emit(type, payload, value => { reply = JSON.parse(JSON.stringify(value)); });
        return reply;
      },
      action(type, amount) { c.send('game:action', { type, amount, revision: c.state.revision, turnNumber: c.state.clock?.number }); },
      get me() { return c.state.players.find(p => p.id === c.state.youId); },
      disconnect() { c.send('disconnect'); },
    };
    socket.on('chat:message', m => c.messages.push(m));
    socket.on('game:state', s => { c.state = JSON.parse(JSON.stringify(s)); });
    socket.on('admin:warning', d => { c.warning = d.message; });
    io.emit('connection', server);
    inbound.emit('room:' + event, data, res => { c.reply = res; });
    return c;
  }
  function seats(n = 2, opts = {}) {
    const h = client('create', { name: 'Host', pin: '1234', ...opts });
    const group = [h];
    for (let i = 1; i < n; i++) group.push(client('join', { name: 'Guest' + i, pin: '1234' }));
    return group;
  }
  function close() {
    table.close();
    if (before === undefined) delete process.env.POKER_DATA_DIR;
    else process.env.POKER_DATA_DIR = before;
    fs.rmSync(folder, { recursive: true, force: true });
  }
  return { seats, client, close, store, folder, restart, get table() { return table; } };
}
module.exports = { openTable };
