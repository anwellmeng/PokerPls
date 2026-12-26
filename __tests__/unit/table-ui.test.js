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

test('renderClock updates the live active seat after renderSeats replaces the table', () => {
  jest.useFakeTimers();
  try {
    const makeSeat = () => {
      const props = {};
      const classes = new Set();
      return {
        props,
        style: { setProperty: (k, v) => { props[k] = v; } },
        classList: {
          toggle: (k, force) => { if (force) classes.add(k); else classes.delete(k); },
          contains: (k) => classes.has(k),
        },
      };
    };
    const elements = {};
    const tableChildren = [];
    const makeEl = (tag) => {
      const classes = new Set();
      return {
        tag, style: { setProperty() {} }, textContent: '', dataset: {},
        parentNode: { querySelectorAll: () => [] },
        classList: {
          toggle: (k, force) => { if (force) classes.add(k); else classes.delete(k); },
          contains: (k) => classes.has(k),
        },
        append(...kids) { if (tag === 'table') tableChildren.push(...kids); },
        replaceChildren() { tableChildren.length = 0; },
        setAttribute() {},
      };
    };
    let activeSeat = makeSeat();
    const document = {
      body: { classList: { toggle: jest.fn() } },
      addEventListener: jest.fn(),
      createElement: () => makeEl('div'),
      getElementById: id => elements[id] ||= makeEl(id === 'table' ? 'table' : 'div'),
      querySelector: sel => (sel === '.seat.active' ? activeSeat : null),
    };
    const ui = {
      document,
      localStorage: { getItem: () => null, setItem() {} },
      window: {},
      setInterval,
      clearInterval,
      performance: { now: () => Date.now() },
      showToast: jest.fn(),
    };
    vm.runInNewContext(source, ui);

    const state = {
      youId: 'a', paused: false, ended: false, currentBet: 10, currentTurn: 'a',
      players: [{ id: 'a', name: 'Alex', stack: 1000, bet: 0, timeBankMs: 0, connected: true, inHand: true, hole: [] }],
      clock: { number: 1, actorId: 'a', regularMs: 12000, offlineMs: null },
    };
    ui.renderClock(state);
    expect(activeSeat.props['--progress']).toBe('40%');
    expect(activeSeat.classList.contains('urgent')).toBe(false);

    // Simulate renderSeats() detaching old seat and inserting a brand new active seat.
    const oldSeat = activeSeat;
    jest.advanceTimersByTime(3000);
    activeSeat = makeSeat();
    ui.renderSeats(state);

    expect(oldSeat.props['--progress']).toBe('30%');
    expect(activeSeat.props['--progress']).toBe('30%');
    expect(activeSeat.classList.contains('urgent')).toBe(true);

    jest.advanceTimersByTime(2000);
    expect(oldSeat.props['--progress']).toBe('30%');
    expect(activeSeat.props['--progress']).toMatch(/^23\./);
  } finally {
    jest.useRealTimers();
  }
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

test('formatStack keeps exact values under 10k and compacts large stacks', () => {
  const { ui } = loadUI();
  expect(ui.formatStack(0)).toBe('0');
  expect(ui.formatStack(450)).toBe('450');
  expect(ui.formatStack(1000)).toBe('1,000');
  expect(ui.formatStack(9999)).toBe('9,999');
  expect(ui.formatStack(10000)).toBe('10k');
  expect(ui.formatStack(12500)).toBe('12.5k');
  expect(ui.formatStack(150000)).toBe('150k');
  expect(ui.formatStack(1200000)).toBe('1.2M');
});

test('dynamic bet/raise labels and stepper clamp safely to bounds', () => {
  const { ui } = loadUI();
  expect(ui.betActionLabel(0)).toBe('Bet');
  expect(ui.betActionLabel(20)).toBe('Raise');
  expect(ui.confirmRaiseLabel(40, 0, 1000)).toBe('Bet 40');
  expect(ui.confirmRaiseLabel(120, 40, 1000)).toBe('Raise to 120');
  expect(ui.confirmRaiseLabel('', 0, 1000)).toBe('Bet');
  expect(ui.confirmRaiseLabel('   ', 40, 1000)).toBe('Raise to');
  expect(ui.confirmRaiseLabel(null, 40, 1000)).toBe('Raise to');
  expect(ui.confirmRaiseLabel(1000, 40, 1000)).toBe('All-in 1,000');
  expect(ui.confirmRaiseLabel(1200, 40, 1000)).toBe('All-in 1,000');
  expect(ui.stepRaise(40, 10, 20, 100)).toBe(50);
  expect(ui.stepRaise(25, -10, 20, 100)).toBe(20);
  expect(ui.stepRaise(95, 10, 20, 100)).toBe(100);
});

test('pre-actions offer safe options, auto-cancel on price/street changes, and resolve cleanly', () => {
  const { ui } = loadUI();
  const base = {
    handNumber: 3, stage: 'flop', inHand: true, paused: false, ended: false,
    currentBet: 0, currentTurn: 'b',
  };
  const me = { id: 'a', inHand: true, folded: false, allIn: false, bet: 0, stack: 500 };

  // No bet to face
  expect(ui.preActionOptions(base, me)).toEqual([
    { key: 'check-fold', label: 'Check / Fold' },
    { key: 'check', label: 'Check' },
  ]);
  const armedCheck = { key: 'check', handNumber: 3, stage: 'flop' };
  expect(ui.reconcilePreAction(armedCheck, base, me)).toBe(armedCheck);
  // Someone bets -> auto-cancel Check
  expect(ui.reconcilePreAction(armedCheck, { ...base, currentBet: 50 }, me)).toBeNull();
  // Street changes -> auto-cancel
  expect(ui.reconcilePreAction(armedCheck, { ...base, stage: 'turn' }, me)).toBeNull();
  // Hand changes -> auto-cancel
  expect(ui.reconcilePreAction(armedCheck, { ...base, handNumber: 4 }, me)).toBeNull();
  // Resolves to check when free
  expect(ui.resolvePreAction(armedCheck, { ...base, currentTurn: 'a' }, me)).toBe('check');

  // Facing a bet
  const facing = { ...base, currentBet: 50 };
  expect(ui.preActionOptions(facing, me)).toEqual([
    { key: 'check-fold', label: 'Fold' },
    { key: 'call', label: 'Call 50', expectedCall: 50 },
  ]);
  const armedCall = { key: 'call', handNumber: 3, stage: 'flop', expectedCall: 50 };
  expect(ui.reconcilePreAction(armedCall, facing, me)).toBe(armedCall);
  // Someone raises -> auto-cancel Call 50
  expect(ui.reconcilePreAction(armedCall, { ...facing, currentBet: 120 }, me)).toBeNull();
  // Resolves to call when price unchanged
  expect(ui.resolvePreAction(armedCall, { ...facing, currentTurn: 'a' }, me)).toBe('call');

  // Check/Fold adapts safely
  const armedCF = { key: 'check-fold', handNumber: 3, stage: 'flop' };
  expect(ui.resolvePreAction(armedCF, { ...base, currentTurn: 'a' }, me)).toBe('check');
  expect(ui.resolvePreAction(armedCF, { ...facing, currentTurn: 'a' }, me)).toBe('fold');

  // Unavailable when it is already my turn or folded
  expect(ui.preActionOptions({ ...base, currentTurn: 'a' }, me)).toEqual([]);
  expect(ui.preActionOptions(base, { ...me, folded: true })).toEqual([]);
});

test('showRaisePanel replaces actions in place via raise-open class on decision', () => {
  const { ui, elements } = loadUI();
  const decisionToggle = jest.fn();
  const panelToggle = jest.fn();
  elements.raiseToggle = { setAttribute: jest.fn() };
  elements.raisePanel = {
    classList: { toggle: panelToggle },
    closest: selector => (selector === '.decision' ? { classList: { toggle: decisionToggle } } : null),
  };
  ui.showRaisePanel(true);
  expect(elements.raiseToggle.setAttribute).toHaveBeenCalledWith('aria-expanded', 'true');
  expect(panelToggle).toHaveBeenCalledWith('hidden', false);
  expect(decisionToggle).toHaveBeenCalledWith('raise-open', true);

  ui.showRaisePanel(false);
  expect(elements.raiseToggle.setAttribute).toHaveBeenCalledWith('aria-expanded', 'false');
  expect(panelToggle).toHaveBeenCalledWith('hidden', true);
  expect(decisionToggle).toHaveBeenCalledWith('raise-open', false);
});
