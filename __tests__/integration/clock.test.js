'use strict';
const { openTable } = require('../helpers/tableHarness');
let room;
beforeEach(() => { jest.useFakeTimers(); room = openTable(); });
afterEach(() => { room.close(); jest.useRealTimers(); });
const advance = ms => jest.advanceTimersByTime(ms);
const read = c => c.send('game:clock', {});
const grant = (host, target, operation = 'add', revision = host.state.revision) =>
  host.send('admin:timeBank', { playerId: target.me.id, operation, revision });

test('only elapsed reserve is charged, resync and illegal actions do not publish or reset', () => {
  const [h, g] = room.seats();
  h.send('admin:start');
  const rev = h.state.revision;
  advance(59999);
  expect(read(h)).toMatchObject({ clock: { regularMs: 1 }, bankMs: 60000 });
  advance(1);
  expect(read(g)).toMatchObject({ clock: { regularMs: 0 }, bankMs: 60000 });
  advance(17000);
  h.action('raise', 11);
  expect(h.state.revision).toBe(rev);
  h.action('call');
  expect(h.me.timeBankMs).toBe(43000);
  const first = g.state.clock.number;
  advance(61111);
  g.action('check');
  expect(g.state.currentTurn).toBe(g.me.id);
  expect(g.state.clock).toMatchObject({ number: first + 1, regularMs: 60000 });
  expect(g.me.timeBankMs).toBe(58889);
  g.send('game:action', {type:'fold', revision:g.state.revision, turnNumber:first});
  expect(g.me.folded).toBe(false);
  g.action('raise', 40);
  expect(read(h)).toMatchObject({ clock: { regularMs: 60000 }, bankMs: 43000 });
  advance(103000);
  expect(h.me).toMatchObject({ timeBankMs:0, folded:true, sittingOut:false });
  expect(h.state.clock).toBeNull();
  advance(10000);
  expect(h.me.timeBankMs).toBe(0);
  expect(h.state.clock.regularMs).toBe(60000);
});

test.each(['game:action', 'admin:pause', 'admin:timeBank'])('late %s cannot beat a delayed timer', event => {
  room.close();
  let now = 0;
  room = openTable({ now: () => now });
  const [h] = room.seats();
  h.send('admin:start');
  now = 120000;
  h.send(event, { revision: h.state.revision, turnNumber:h.state.clock.number, type:'call',
    playerId:h.me.id, operation:'refill', paused:true });
  expect(h.me).toMatchObject({ folded:true, timeBankMs:0, sittingOut:false });
  expect(h.state.paused).toBe(false);
  advance(120000);
  expect(h.state.handNumber).toBe(2);
  expect(h.state.actionLog.filter(m => m.includes('ran out'))).toHaveLength(1);
});

test('checks for free exactly once and grants a fresh decision on the next street', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  h.action('call');
  advance(119999);
  expect(h.state.stage).toBe('preflop');
  advance(1);
  expect(h.state.stage).toBe('flop');
  expect(g.me).toMatchObject({ timeBankMs:0, folded:false, sittingOut:false });
  expect(read(g).clock.regularMs).toBe(60000);
});

test('host grants are capped, applied once, pause-safe, and follow host transfer', () => {
  const [h, g] = room.seats();
  const tab = room.client('reconnect', h.reply);
  h.send('admin:start');
  advance(92000);
  const rev = h.state.revision;
  grant(g,h);
  grant(h,h,'invented');
  expect(read(tab).bankMs).toBe(28000);
  grant(h,h);
  grant(tab,h,'add',rev);
  expect(read(tab).bankMs).toBe(43000);
  advance(3000);
  h.send('admin:pause',{paused:true});
  advance(80000);
  expect(read(h).bankMs).toBe(40000);
  h.send('admin:transferHost',{toPlayerId:g.me.id});
  grant(h,h);
  expect(read(tab).bankMs).toBe(40000);
  grant(g,h,'refill');
  expect(read(h).bankMs).toBe(60000);
  g.send('admin:pause',{paused:false});
  advance(59999);
  expect(read(tab).bankMs).toBe(1);
  advance(1);
  expect(h.me.folded).toBe(true);
});

test('late seats, disconnect, other withdrawals, settings and rebuys do not restart time', () => {
  const [h,g,q] = room.seats(3);
  h.send('admin:start');
  advance(73000);
  const late = room.client('join',{name:'Late',pin:'1234'});
  expect(late.me.timeBankMs).toBe(60000);
  h.send('player:rebuyRequest',{amount:100});
  h.send('admin:rebuyDecision',{playerId:h.me.id,approve:true});
  q.send('player:sitout',{sitOut:true});
  h.send('admin:settings',{disconnectSeconds:30});
  h.disconnect();
  advance(10000);
  const back = room.client('reconnect',h.reply);
  expect(read(back)).toMatchObject({ bankMs:37000, clock:{offlineMs:null} });
  advance(35000);
  back.disconnect();
  advance(2000);
  expect(g.state.players[0]).toMatchObject({timeBankMs:0,folded:true,sittingOut:true});
});

test('pause freezes both clocks, including an already running offline grace', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  h.action('call');
  advance(12345);
  g.disconnect();
  advance(21000);
  h.send('admin:pause',{paused:true});
  advance(75000);
  expect(read(h).clock).toMatchObject({regularMs:26655,offlineMs:9000});
  advance(75000); // switching tabs while paused cannot start the clock
  h.send('admin:pause',{paused:false});
  advance(8999);
  expect(h.state.stage).toBe('preflop');
  advance(1);
  expect(h.state.stage).toBe('flop');
});

test('graceful shutdown freezes the bank, crash spends elapsed time only up to expiry', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  advance(71000);
  room.restart();
  advance(600000);
  const host = room.client('reconnect',h.reply);
  room.client('reconnect',g.reply);
  expect(read(host).bankMs).toBe(49000);
  host.send('admin:pause',{paused:false});
  jest.setSystemTime(Date.now()+55000);
  room.restart(true);
  const restored = room.client('reconnect',h.reply);
  expect(restored.state.paused).toBe(true);
  expect(restored.me).toMatchObject({folded:false,timeBankMs:0});
  restored.send('admin:pause',{paused:false});
  expect(restored.me.folded).toBe(true);
});

test('legacy snapshots migrate once and preserve an empty bank', () => {
  const [h] = room.seats();
  h.send('admin:start');
  const old = room.store.loadGameState();
  delete old.clock;
  delete old.turnNumber;
  delete old.players[0].timeBankMs;
  old.players[1].timeBankMs = 0;
  room.store.saveGameState(old);
  room.restart(true);
  const host = room.client('reconnect',h.reply);
  expect(host.state.players.map(p=>p.timeBankMs)).toEqual([60000,0]);
  expect(host.state.clock.regularMs).toBe(60000);
});

test('withdrawal advances the decision, all-in runout cancels it', () => {
  const [h,g,q] = room.seats(3);
  h.send('admin:start');
  advance(75000);
  h.send('player:sitout',{sitOut:true});
  expect(h.me.timeBankMs).toBe(45000);
  expect(g.state.clock).toMatchObject({ actorId:g.me.id, regularMs:60000 });
  g.action('raise',1000);
  q.action('call');
  expect(g.state.clock).toBeNull();
  expect(g.state.stage).toBe('showdown');
});

test('second tab and visibility resync do not invalidate a pending action or write snapshots', () => {
  const [h] = room.seats();
  h.send('admin:start');
  const rev = h.state.revision;
  const save = jest.spyOn(room.store, 'saveGameState');
  advance(65555);
  const tab = room.client('reconnect',h.reply);
  expect(tab.me.timeBankMs).toBe(54445);
  expect(read(tab).revision).toBe(rev);
  expect(save).not.toHaveBeenCalled();
  h.action('call');
  expect(h.me.bet).toBe(10);
});

test('host can restore an expired reserve while still paused after a crash', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  jest.setSystemTime(Date.now()+125000);
  room.restart(true);
  const host = room.client('reconnect',h.reply);
  room.client('reconnect',g.reply);
  expect(host.me.timeBankMs).toBe(0);
  grant(host,host);
  host.send('admin:pause',{paused:false});
  advance(14999);
  expect(host.me.folded).toBe(false);
  advance(1);
  expect(host.me.folded).toBe(true);
});
