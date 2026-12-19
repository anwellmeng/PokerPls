'use strict';
const fs = require('fs');
const path = require('path');
const { openTable } = require('../helpers/tableHarness');
let room;
beforeEach(() => { jest.useFakeTimers(); room = openTable(); });
afterEach(() => { room.close(); jest.useRealTimers(); });
const send = (c,text) => c.send('chat:send', {text, name:'Forged', playerId:'other'});
const history = (c, query = {}) => c.send('chat:history',query);

test('only seats receive chat, including folded and sitting-out players while paused', () => {
  const [h,g,q] = room.seats(3);
  const stranger = room.client('join',{name:'X',pin:'wrong'});
  h.send('admin:start');
  h.action('fold');
  h.send('admin:pause',{paused:true});
  const text = '  <b>Damn!</b> 🃏 /admin:end  ';
  const rev = h.state.revision;
  expect(send(h,text)).toMatchObject({ok:true});
  expect(q.messages[0]).toMatchObject({name:'Host', playerId:h.me.id, text});
  expect(history(g).messages).toEqual(q.messages);
  expect(history(stranger).error).toBeTruthy();
  expect(send(stranger,'x').error).toBeTruthy();
  expect(stranger.messages).toHaveLength(0);
  expect(h.state.revision).toBe(rev);
  h.send('admin:pause',{paused:false});
  h.send('admin:kick',{playerId:q.me.id});
  expect(send(q,'denied').error).toBeTruthy();
  expect(history(q).error).toBeTruthy();
  g.send('player:sitout',{sitOut:true});
  expect(send(g,'ok').ok).toBe(true);
  expect(q.messages).toHaveLength(1);
});

test('pending raise, revision and deadlines are independent of chat, even across tabs', () => {
  const [h,g] = room.seats();
  const tab = room.client('reconnect',h.reply);
  h.send('admin:start');
  const {revision,clock} = h.state;
  jest.advanceTimersByTime(70000);
  for (const text of ['', ' ', null, {}, '🂱'.repeat(501)]) expect(send(h,text).error).toBeTruthy();
  for (let i = 0; i < 5; i++) expect(send(h,'🂱'.repeat(500)).ok).toBe(true);
  expect(send(tab,'sixth').error).toMatch(/5 messages/);
  expect(send(g,'first').ok).toBe(true);
  jest.advanceTimersByTime(5000);
  expect(send(tab,'allowed').ok).toBe(true);
  h.send('game:action',{revision, turnNumber:clock.number, type:'raise', amount:50});
  expect(h.me).toMatchObject({bet:50,timeBankMs:45000});
});

test('initial page, backwards history and reconnect replay have no gaps', () => {
  const [h,g] = room.seats();
  send(h,'one');
  const {session} = history(g);
  g.disconnect();
  for (let i=2; i<=53; i++) {
    jest.advanceTimersByTime(1000);
    send(h,String(i));
  }
  const back = room.client('reconnect',g.reply);
  const late = room.client('join',{name:'Late',pin:'1234'});
  const page = history(late);
  expect(page.messages).toHaveLength(50);
  expect(page.messages[0].id).toBe(4);
  const before = history(late,{session,before:4});
  expect(before.messages.concat(page.messages)).toEqual(h.messages);
  const missed = history(back,{session,after:1});
  expect(missed.total).toBe(53);
  expect(missed.messages.concat(history(back,{session,after:51}).messages)).toEqual(h.messages.slice(1));
});

test('no chat in persisted files or game state, on restart or after final payout', () => {
  const marker = 'CHAT_ONLY_9f0d8f';
  const [h,g] = room.seats();
  const {session} = history(h);
  send(h,marker);
  h.send('admin:start');
  room.restart();
  const host = room.client('reconnect',h.reply);
  room.client('reconnect',g.reply);
  expect(history(host,{session,after:1}).messages).toEqual([]);
  expect(history(host).session).not.toBe(session);
  host.send('admin:pause',{paused:false});
  host.send('admin:end',{});
  expect(send(host,marker).ok).toBe(true);
  host.action('fold');
  expect(history(host).error).toBeTruthy();
  expect(JSON.stringify(host.state)).not.toContain(marker);
  const [newHost] = room.seats();
  expect(history(newHost).messages).toEqual([]);
  for (const file of fs.readdirSync(room.folder)) {
    expect(fs.readFileSync(path.join(room.folder,file),'utf8')).not.toContain(marker);
  }
});
