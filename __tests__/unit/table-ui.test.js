'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.resolve(__dirname, '../../public/table-ui.js'), 'utf8');

// Exercise the actual browser script without adding a DOM or audio dependency.
function loadUI() {
  const elements = {};
  const notes = [];
  class AudioContext {
    constructor() { this.currentTime = 0; }
    async resume() { this.state = 'running'; }
    createOscillator() {
      const note = { frequency: {}, connect: node => node,
        start(time) { notes.push([this.frequency.value, time]); }, stop() {} };
      return note;
    }
    createGain() {
      return { connect() {}, gain: {
        setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
      } };
    }
  }
  const document = {
    body: { classList: { toggle: jest.fn() } },
    addEventListener: jest.fn(),
    getElementById: id => elements[id] ||= { setAttribute: jest.fn() },
  };
  const localStorage = { getItem: jest.fn(), setItem: jest.fn() };
  const ui = { localStorage, document, window: { AudioContext }, showToast: jest.fn() };
  vm.runInNewContext(source, ui);
  ui.bindTableTools();
  return { ui, elements, notes };
}

test('each table size uses distinct clockwise positions with the viewer at the bottom', () => {
  const slots = vm.runInNewContext(source + '\nseatSlots', { localStorage: { getItem: () => null } });
  for (let count = 2; count <= 10; count++) {
    expect(slots[count][0]).toBe(0);
    expect(slots[count]).toHaveLength(count);
    expect(slots[count]).toEqual([...new Set(slots[count])].sort((a,b) => a-b));
    expect(Math.max(...slots[count])).toBeLessThan(10);
  }
});

test.each([
  // pot, current price, minimum increment, already posted, stack, half, full
  [15, 10, 10, 0, 1000, 23, 35],
  [50, 35, 25, 0, 1000, 78, 120],
  [15, 10, 10, 5, 995, 20, 30],
  [10, 0, 10, 0, 990, 10, 10],
  [15, 10, 10, 5, 11, 16, 16],
])('raise totals on a pot of %i facing %i with minimum %i and %i posted', (totalPot, currentBet, minRaise, bet, stack, half, full) => {
  const { ui } = loadUI();
  const state = { players: [{ id: 'me', bet, stack }], youId: 'me', totalPot, currentBet, minRaise };
  expect(ui.potRaise(state, 0.5)).toBe(half);
  expect(ui.potRaise(state, 1)).toBe(full);
});

test('opt-in sound previews once, alerts on a new turn, and ignores duplicate updates', async () => {
  const { ui, elements, notes } = loadUI();
  const me = { id: 'a', name: 'Alex' };
  const hand = { handNumber: 1, stage: 'preflop', inHand: true, roomCode: 'TEST',
    players: [me, { id: 'b', name: 'Sam' }], currentTurn: 'a' };
  const update = change => ui.displayTurn({ ...hand, ...change }, me);
  update();
  expect(notes).toHaveLength(0);
  expect(ui.document.title).toBe('Your turn · PokerPls · TEST');
  await elements.soundBtn.onclick();
  expect(notes).toEqual([[660, 0], [880, 0.1]]);
  update();
  expect(notes).toHaveLength(2);
  update({ currentTurn: 'b' });
  expect(elements.turnIndicator.textContent).toBe('Sam to act');
  expect(ui.document.title).toBe('PokerPls · TEST');
  update();
  update();
  expect(notes).toHaveLength(4);
  update({ stage: 'flop' });
  expect(notes).toHaveLength(6);
  update({ paused: true });
  expect(elements.turnIndicator.textContent).toBe('Paused');
  await elements.soundBtn.onclick();
  update({ handNumber: 2 });
  expect(notes).toHaveLength(6);
  expect(ui.localStorage.setItem).toHaveBeenLastCalledWith('poker_sound', 'off');
});

test('unsupported audio leaves the table usable and the sound toggle off', async () => {
  const { ui, elements, notes } = loadUI();
  ui.window.AudioContext = undefined;
  await elements.soundBtn.onclick();
  expect(elements.soundBtn.textContent).toBe('Sound off');
  expect(ui.showToast).toHaveBeenCalledWith(expect.stringMatching(/unavailable/));
  expect(notes).toHaveLength(0);
});

test('local clock display rounds only at presentation and respects earlier offline deadline', () => {
  const { ui } = loadUI();
  const clock = { regularMs: 60000, offlineMs: null };
  expect(ui.clockView(clock, 60000, 59999)).toMatchObject({phase:'Turn',phaseMs:1,reserve:60000});
  expect(ui.clockView(clock, 60000, 60000)).toMatchObject({phase:'Time bank',phaseMs:60000});
  expect(ui.clockView(clock, 60000, 77000)).toMatchObject({reserve:43000,left:43000});
  expect(ui.clockView(clock, 0, 60000).left).toBe(0);
  clock.offlineMs = 5000;
  expect(ui.clockView(clock, 10000, 3000)).toMatchObject({offlineFirst:true,left:2000});
});

test('one chime per bank transition or final warning, paused displays stay fixed', async () => {
  const { ui, notes, elements } = loadUI();
  await elements.soundBtn.onclick();
  let now = 0, paint;
  ui.performance = {now:()=>now};
  ui.document.querySelector = () => null;
  ui.document.getElementById = id => id.startsWith('bank-') ? null :
    elements[id] ||= {classList:{toggle:jest.fn()}};
  ui.setInterval = fn => { paint = fn; };
  ui.clearInterval = () => { paint = null; };
  const s = {players:[{id:'a',timeBankMs:60000}],youId:'a',
    clock:{number:1, actorId:'a', regularMs:60000,offlineMs:null}};
  ui.renderClock(s);
  now = 60000;
  paint();
  paint();
  expect(notes).toHaveLength(4);
  expect(elements.turnClock.textContent).toBe('Time bank · 60s');
  now = 110000;
  paint();
  paint();
  expect(notes).toHaveLength(6);
  expect(elements.clockAlert.textContent).toContain('10s left');
  ui.renderClock(s, {...s.clock,regularMs:0}, 9500);
  expect(notes).toHaveLength(6);
  ui.renderClock({...s,paused:true}, {...s.clock,regularMs:0},0);
  expect(paint).toBeNull();
  expect(elements.clockNote.textContent).toMatch(/Expired.*resume/);
});
