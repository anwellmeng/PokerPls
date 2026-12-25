'use strict';
const fs = require('fs');
const path = require('path');
const { openTable } = require('../helpers/tableHarness');
let room;
beforeEach(() => { jest.useFakeTimers(); room = openTable(); });
afterEach(() => { room.close(); jest.useRealTimers(); });
const total = (list, key) => list.reduce((s, p) => s + p[key], 0);
function play(group) {
  const [host] = group;
  let actions = 0;
  while (host.state.inHand && ++actions <= 50) {
    const actor = group.find(p => p.me.id === host.state.currentTurn);
    actor.action(actor.me.bet < host.state.currentBet ? 'call' : 'check');
  }
  expect(host.state.stage).toBe('showdown');
}

test.each(['holdem', 'omaha'])('%s ten seats, reconnect, showdown, second deal', gameType => {
  const group = room.seats(10, {gameType});
  const [h, g] = group;
  expect(room.client('join', { name: 'Extra', pin: '1234' }).reply.error).toMatch(/full/);
  h.send('admin:start');
  expect(h.state.totalPot).toBe(15);
  const cards = group.flatMap(c => c.me.hole);
  expect(new Set(cards).size).toBe(gameType === 'holdem' ? 20 : 40);
  expect(h.state.players.slice(1).every(p => p.hole.every(v => v === '??'))).toBe(true);
  expect(g.state.ledger).toBeUndefined();
  const before = g.me.hole;
  g.disconnect();
  group[1] = room.client('reconnect', g.reply);
  expect(group[1].me.hole).toEqual(before);
  play(group);
  expect(total(h.state.players,'stack')).toBe(10000);
  jest.advanceTimersByTime(10000);
  expect(room.store.loadGameState()).toMatchObject({ handNumber: 2, stage: 'preflop' });
});

test('fold-only win stays private on every output and preserves previous correction', () => {
  const group = room.seats();
  const [h, g] = group;
  h.send('admin:start');
  play(group);
  jest.advanceTimersByTime(10000);
  g.action('fold');
  expect(g.state.players[0].hole).toEqual(['??','??']);
  expect(g.state.showdownResult.contenders[0].hole).toBeNull();
  expect(h.state.overrulePrevious.handNumber).toBe(1);
  const last = JSON.parse(fs.readFileSync(path.join(room.folder,'hand-history.jsonl'),'utf8').trim().split('\n').pop());
  expect(last.players.every(p => !p.hole)).toBe(true);
  expect(last.actions.join(' ')).not.toMatch(/Hand #1/);
});

test('cannot start alone, guest cannot start, paused and stale actions are inert', () => {
  const [h] = room.seats(1);
  h.send('admin:start');
  expect(h.state.started).toBe(false);
  const g = room.client('join',{name:'Guest', pin:'1234'});
  g.send('admin:start');
  expect(h.state.canStart).toBe(true);
  h.send('admin:start');
  const rev = h.state.revision;
  h.send('admin:pause',{paused:true});
  h.action('call');
  expect(h.me.stack).toBe(995);
  h.send('admin:pause',{paused:false});
  h.send('game:action',{type:'fold',revision:rev});
  for (const amt of [null, 10, 19, 1001, 21.5, NaN, 'abc', Infinity]) h.action('raise',amt);
  expect(h.me.stack).toBe(995);
  h.action('call');
  expect(h.me.stack).toBe(990);
});

test('restart persists rebuy, cards, turn, queued blinds and resets connectivity', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  h.action('call');
  h.send('admin:setBlinds',{smallBlind:10,bigBlind:20});
  g.send('player:rebuyRequest',{amount:500});
  h.send('admin:rebuyDecision',{playerId:g.me.id,approve:true,amount:6000});
  room.restart();
  const host = room.client('reconnect', h.reply);
  expect(host.state).toMatchObject({paused:true, currentTurn:g.me.id, bigBlind:10, nextBlinds:{bigBlind:20}});
  expect(host.me.hole).toEqual(h.me.hole);
  expect(host.state.players[1]).toMatchObject({stack:1490,connected:false});
  const guest = room.client('reconnect',g.reply);
  host.send('admin:pause',{paused:false});
  guest.action('check');
  expect(host.state.minRaise).toBe(10);
  guest.action('fold');
  jest.advanceTimersByTime(10000);
  expect(host.state.bigBlind).toBe(20);
});

test('corrected showdown survives restart and cannot be corrected twice', () => {
  const group = room.seats();
  const [h,g] = group;
  h.send('admin:start');
  play(group);
  h.send('admin:overrule',{winnerIds:['unknown']});
  expect(h.state.overruleAvailable).toBe(true);
  h.send('admin:overrule',{handNumber:1,potWinners:[[g.me.id]]});
  expect(h.state.showdownResult.winners[0].id).toBe(g.me.id);
  room.restart();
  const host = room.client('reconnect',h.reply);
  expect(host.state.players.map(p=>p.stack)).toEqual([990,1010]);
  expect(host.state.overruleAvailable).toBe(false);
  host.send('admin:overrule',{winnerIds:[host.me.id]});
  expect(host.me.stack).toBe(990);
});

test('removal keeps posted chips and cash-out, then records a balanced final settlement', () => {
  const [h,p,q] = room.seats(3);
  h.send('admin:start');
  h.action('call');
  h.send('admin:kick',{playerId:p.me.id});
  expect(h.state.currentTurn).toBe(q.me.id);
  q.action('check');
  expect(h.state.totalPot).toBe(25);
  q.action('fold');
  expect(h.state.players).toHaveLength(2);
  expect(h.state.ledger).toHaveLength(3);
  expect(total(h.state.ledger,'netChips')).toBe(0);
  h.send('admin:end');
  expect(room.store.loadGameState()).toBeNull();
  expect(fs.readdirSync(room.folder).some(f => f.startsWith('settlement-'))).toBe(true);
});

test('out-of-turn sitout does not skip the active player', () => {
  const [h,g,q] = room.seats(3);
  h.send('admin:start');
  g.send('player:sitout',{sitOut:true});
  expect(h.state.currentTurn).toBe(h.me.id);
  h.action('call');
  expect(h.state.currentTurn).toBe(q.me.id);
  expect(g.me.folded).toBe(true);
});

test('both blind stacks exhausted runs all streets without input', () => {
  const [h] = room.seats(2,{startingStack:5});
  h.send('admin:start');
  expect(h.state.stage).toBe('showdown');
  expect(h.state.community).toHaveLength(5);
  expect(total(h.state.players,'stack')).toBe(10);
});

test('unequal all-ins produce independent correction choices', () => {
  const [h,g,q] = room.seats(3,{startingStack:50});
  for(const p of [g,q]) h.send('admin:addChips',{playerId:p.me.id,amount:50});
  h.send('admin:start');
  h.action('raise',50);
  g.action('raise',100);
  q.action('call');
  expect(h.state.pots.map(p=>p.amount)).toEqual([150,100]);
  h.send('admin:overrule',{potWinners:[[h.me.id],[h.me.id]]});
  expect(h.state.overruleAvailable).toBe(true);
  h.send('admin:overrule',{potWinners:[[h.me.id],[q.me.id]]});
  expect(h.state.players.map(p=>p.stack)).toEqual([150,0,100]);
});

test('a disconnect auto-folds after the configured grace and skips the next deal', () => {
  const [h,g,q] = room.seats(3,{disconnectSeconds:5});
  h.send('admin:start');
  h.disconnect();
  expect(g.state.disconnectDeadline).toBe(Date.now()+5000);
  jest.advanceTimersByTime(4999);
  expect(g.state.currentTurn).toBe(h.me.id);
  jest.advanceTimersByTime(1);
  expect(g.state.players[0]).toMatchObject({folded:true,sittingOut:true});
  expect(g.state.currentTurn).toBe(g.me.id);
  g.action('fold');
  jest.advanceTimersByTime(10000);
  expect(q.state.players[0].inHand).toBe(false);
});

test('reconnect cancels timeout, pause suspends it, free option auto-checks', () => {
  const [h,g] = room.seats(2,{disconnectSeconds:5});
  h.send('admin:start');
  h.action('call');
  g.disconnect();
  jest.advanceTimersByTime(4500);
  const back = room.client('reconnect',g.reply);
  jest.advanceTimersByTime(1000);
  expect(h.state.stage).toBe('preflop');
  back.disconnect();
  h.send('admin:pause',{paused:true});
  jest.advanceTimersByTime(20000);
  expect(h.state.stage).toBe('preflop');
  h.send('admin:pause',{paused:false});
  jest.advanceTimersByTime(5000);
  expect(h.state.stage).toBe('flop');
  expect(h.state.players[1]).toMatchObject({folded:false,sittingOut:true});
});

test('host transfer survives restore and revokes the old host on every tab', () => {
  const [h,g] = room.seats();
  const tab = room.client('reconnect',h.reply);
  h.send('admin:settings',{publicUrl:'https://example.org/',disconnectSeconds:15});
  h.send('admin:transferHost',{toPlayerId:g.me.id});
  expect(tab.state.ledger).toBeUndefined();
  expect(g.state).toMatchObject({isHost:true,inviteOrigin:'https://example.org',disconnectSeconds:15});
  h.send('admin:start');
  expect(g.state.inHand).toBe(false);
  room.restart();
  expect(room.client('reconnect',g.reply).state.isHost).toBe(true);
});

test('finish after payout can be cancelled and never abandons chips or deals again', () => {
  const [h,g] = room.seats();
  h.send('admin:start');
  h.send('admin:end');
  expect(h.state).toMatchObject({ending:true,ended:false});
  h.send('admin:end',{cancel:true});
  expect(h.state.ending).toBe(false);
  h.send('admin:end');
  h.action('call');
  g.action('fold');
  expect(h.state.ended).toBe(true);
  expect(total(h.state.ledger,'netChips')).toBe(0);
  expect(room.store.loadGameState()).toBeNull();
  jest.advanceTimersByTime(60000);
  expect(h.state.handNumber).toBe(1);
});

test('idle after a hand clears the old board, bets and cards until enough players return', () => {
  const [h, g] = room.seats();
  h.send('admin:start');
  h.action('call');
  g.action('check');
  g.send('player:sitout', { sitOut: true });
  expect(h.state.totalPot).toBe(20);
  jest.advanceTimersByTime(10000);
  expect(h.state).toMatchObject({ stage: 'idle', totalPot: 0, community: [], canStart: false });
  expect(h.state.players.every(p => !p.inHand && !p.hole.length && !p.folded)).toBe(true);
  g.send('player:sitout', { sitOut: false });
  expect(h.state.canStart).toBe(true);
  h.send('admin:start');
  expect(h.state).toMatchObject({ handNumber: 2, stage: 'preflop', totalPot: 20 });
});

test('a removed raiser gets uncalled excess back when two short stacks go to showdown', () => {
  const [h, a, b, raiser] = room.seats(4, { startingStack: 40 });
  for (const p of [b, raiser]) h.send('admin:addChips', { playerId: p.me.id, amount: 960 });
  h.send('admin:start');
  raiser.action('raise', 100);
  h.action('call');
  a.action('call');
  h.send('admin:kick', { playerId: raiser.me.id });
  b.action('fold');
  expect(h.state.stage).toBe('showdown');
  expect(total(h.state.ledger, 'netChips')).toBe(0);
  expect(h.state.ledger.find(row => row.id === raiser.reply.playerId).cashedOut).toBe(960);
  expect(h.state.totalPot).toBe(130);
});

test('matched side bets remain in play if both covering seats withdraw', () => {
  const [h, a, b, raiser, caller] = room.seats(5, { startingStack: 40 });
  for (const p of [b, raiser, caller]) h.send('admin:addChips', { playerId: p.me.id, amount: 960 });
  h.send('admin:start');
  raiser.action('raise', 100);
  caller.action('call');
  h.action('call');
  a.action('call');
  for (const p of [raiser, caller]) h.send('admin:kick', { playerId: p.me.id });
  b.action('fold');
  expect(h.state.stage).toBe('showdown');
  expect(h.state.pots).toEqual([{ amount: 290, eligible: [h.me.id, a.me.id] }]);
  expect(total(h.state.ledger, 'netChips')).toBe(0);
});

test('includePinInInvite exposes invitePin only to host when opted in, and state includes myHandName & winningCards', () => {
  const [h, g] = room.seats(2, { includePinInInvite: true });
  expect(h.state.invitePin).toBe('1234');
  expect(g.state.invitePin).toBeUndefined();
  h.send('admin:start');
  expect(typeof h.state.myHandName).toBe('string');
  expect(h.state.myHandName.length).toBeGreaterThan(0);
  h.action('call');
  g.action('check');
  for (let i = 0; i < 6 && h.state.inHand; i++) {
    const actor = h.state.currentTurn === h.me.id ? h : g;
    actor.action('check');
  }
  expect(h.state.stage).toBe('showdown');
  expect(h.state.showdownResult.winners.length).toBeGreaterThan(0);
  expect(h.state.showdownResult.winners[0].winningCards).toHaveLength(5);
});

test('invitePin defaults to null when includePinInInvite is not enabled', () => {
  const [h] = room.seats(2, { pin: '9999' });
  expect(h.state.invitePin).toBeNull();
});
