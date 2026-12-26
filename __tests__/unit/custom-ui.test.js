'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = file => fs.readFileSync(path.resolve(__dirname, '../../public', file), 'utf8');

function node(tag, opts = {}) {
  const datasetStore = {};
  const n = {
    tag, children: [], style: {}, textContent: opts.text || '', hidden: Boolean(opts.hidden),
    open: Boolean(opts.open), disabled: false, value: '',
    attributes: { ...(opts.attrs || {}) }, options: [], placeholder: opts.placeholder || '',
    firstChild: null,
    // Match real DOM: element.dataset is a read-only getter!
    get dataset() { return datasetStore; },
    classList: {
      values: new Set(opts.classes || []),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); },
      toggle(v, force) {
        const next = force === undefined ? !this.values.has(v) : force;
        if (next) this.values.add(v); else this.values.delete(v);
        return next;
      },
    },
    append(...children) {
      this.children.push(...children);
      if (this.tag === 'select') this.options.push(...children);
      this.firstChild = this.children[0] || null;
    },
    prepend(...children) {
      this.children.unshift(...children);
      this.firstChild = this.children[0] || null;
    },
    replaceChildren(...children) {
      this.children = [...children];
      if (this.tag === 'select') this.options = [...children];
      this.firstChild = this.children[0] || null;
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    querySelector(sel) { return opts.query?.[sel] || null; },
    contains(target) { return target === this || this.children.includes(target); },
    getBoundingClientRect: () => ({ top: 640 }),
    remove() {},
  };
  return n;
}

function createHarness(options = {}) {
  const elements = {};
  const listeners = {};
  const revokedUrls = [];
  let urlCounter = 0;
  const felt = node('div');
  const board = node('div');
  const tableEl = node('section');
  const makePreset = (text) => {
    const span = node('span', { text });
    const small = node('small');
    const btn = node('button', { query: { span, small } });
    btn.span = span;
    btn.small = small;
    return btn;
  };
  elements.foldBtn = node('button', { text: 'Fold' });
  elements.sitoutBtn = node('button', { text: 'Sit Out' });
  elements.pauseBtn = node('button', { text: 'Pause' });
  elements.endBtn = node('button', { text: 'End Game' });
  elements.adminToggle = node('button', { text: 'Admin' });
  elements.adminView = node('main', { classes: ['hidden'] });
  elements.soundBtn = node('button', { text: 'Sound off' });
  elements.startBtn = node('button', { text: 'Start Hand' });
  elements.minRaiseBtn = makePreset('Min');
  elements.halfPotBtn = makePreset('½ pot');
  elements.potBtn = makePreset('Pot');
  elements.allInBtn = makePreset('All-In');
  elements.tauntPanel = node('div', { hidden: true });
  elements.tauntButtons = node('div');
  elements.tauntPrefs = node('div', { hidden: true });
  elements.tauntMuteBtn = node('button', { text: 'Mute reaction sounds' });
  elements.tauntHideBubblesBtn = node('button', { text: 'Hide reaction bubbles' });
  elements.tauntToggle = node('button', { hidden: true, text: 'Taunts' });
  elements.tauntClose = node('button', { attrs: { 'aria-label': 'Close' } });
  elements.themeSection = node('section', { hidden: true });
  elements.themeHeading = node('h3', { text: 'Background' });
  elements.themeLabelText = node('span', { text: 'Table theme for everyone' });
  elements.themeSelect = node('select');
  elements.tableMenu = node('dialog', { open: false });
  elements.avatarPickerInTable = node('div', { hidden: true });
  elements.avatarPickerHeading = node('span', { text: 'Profile picture' });
  elements.avatarChoices = node('div');
  elements.myAvatar = node('span', { hidden: true });
  elements.chatInput = node('input', { placeholder: 'Message the table' });
  elements.table = tableEl;

  const document = {
    body: node('body', { classes: ['host-body'] }),
    title: 'PokerPls — Host',
    activeElement: null,
    getElementById: id => elements[id] ||= node('button'),
    querySelector: sel => (sel === '.board' ? board : sel === '.felt' ? felt : null),
    querySelectorAll: () => [],
    createElement: tag => node(tag),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  };
  const URL = {
    createObjectURL: () => `blob:mem-${++urlCounter}`,
    revokeObjectURL: url => revokedUrls.push(url),
  };
  const Blob = class { constructor(parts, opts) { this.parts = parts; this.type = opts?.type; } };
  const window = { innerHeight: 800, addEventListener: jest.fn() };
  const socketEvents = {};
  const mediaEmit = options.mediaEmit || ((payload, cb) => {
    cb({ ok: true, mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]) });
  });
  const configEmit = options.configEmit || ((payload, cb) => cb({ ok: true, enabled: false }));
  const socket = {
    connected: true,
    on(event, fn) { socketEvents[event] = fn; },
    emit: jest.fn((event, payload, cb) => {
      if (event === 'custom:media' && cb) return mediaEmit(payload, cb);
      if (event === 'custom:config' && cb) return configEmit(payload, cb);
    }),
  };
  const chatHook = { setQuickChat: jest.fn() };
  const ctx = {
    document, window, URL, Blob, Uint8Array, ArrayBuffer, setTimeout, clearTimeout,
    localStorage: undefined,
    soundEnabled: options.soundEnabled ?? false,
    audioContext: options.audioContext ?? null,
    state: options.state ?? null,
    updateHostControls: jest.fn((s) => {
      elements.endBtn.textContent = s.ending
        ? ctx.customLabel('cancelEnd', 'Cancel end')
        : s.inHand ? ctx.customLabel('endAfterHand', 'End after this hand')
        : ctx.customLabel('endGame', 'End Game');
    }),
  };
  vm.runInNewContext(read('custom.js'), ctx);
  ctx.bindTaunts(socket, chatHook);
  return { ctx, elements, felt, body: document.body, listeners, socket, socketEvents, chatHook, revokedUrls, document };
}

const sampleConfig = {
  branding: { appName: 'CrewPoker', hostTitle: 'Crew — Host', avatarPickerLabel: 'Pick Face' },
  labels: {
    fold: 'Bail', min: 'Tiny', bet: 'Lead', raise: 'Bump', raiseTo: 'Bump to', allInConfirm: 'Ship it',
    preCheckFold: 'Meh', preCheck: 'Tap', preFold: 'Muck', preCall: 'Match',
    pause: 'Hold', resume: 'Go!', endGame: 'Kill', endAfterHand: 'Wrap up', cancelEnd: 'Keep going',
    admin: 'Ops', game: 'Table', soundOn: 'Beep on', soundOff: 'Beep off',
    sitOut: 'AFK', sitBack: 'Back', close: 'Dismiss', noAvatar: 'Clear',
    muteReactions: 'Quiet', unmuteReactions: 'Loud', hideBubbles: 'Stealth', showBubbles: 'Visible',
  },
  handNames: { pair: 'Two {rankPlural}!' },
  taunts: [{ id: 't1', label: 'Taunt', text: 'Hey!', soundId: 'snd-1' }],
  quickChat: ['Nice hand'],
  avatars: [
    { id: 'a1', label: 'A1', imageId: 'img-1' },
    { id: 'a2', label: 'A2', imageId: 'img-2' },
    { id: 'a3', label: 'A3', imageId: 'img-3' },
    { id: 'a4', label: 'A4', imageId: 'img-4' },
    { id: 'a5', label: 'A5', imageId: 'img-5' },
    { id: 'a6', label: 'A6', imageId: 'img-6' },
  ],
  backgrounds: [
    { id: 'classic', label: 'Classic', pageId: null, feltId: null },
    { id: 'night', label: 'Night', pageId: 'img-p', feltId: 'img-f' },
  ],
};

const flush = () => new Promise(resolve => setImmediate(resolve));

test('stock state keeps all optional controls hidden and does not add custom-enabled', () => {
  const { elements, body } = createHarness();
  expect(body.classList.contains('custom-enabled')).toBe(false);
  expect(elements.tauntToggle.hidden).toBe(true);
  expect(elements.tauntPanel.hidden).toBe(true);
  expect(elements.tauntPrefs.hidden).toBe(true);
  expect(elements.themeSection.hidden).toBe(true);
  expect(elements.avatarPickerInTable.hidden).toBe(true);
  expect(elements.myAvatar.hidden).toBe(true);
});

test('full revocation clears generated DOM, private datasets, headings, labels, prefs, and pending audio', async () => {
  let resolveDecode;
  const startedSources = [];
  const stoppedSources = [];
  const audioContext = {
    state: 'running',
    destination: {},
    decodeAudioData: jest.fn(() => new Promise(resolve => { resolveDecode = resolve; })),
    createBufferSource: () => {
      const s = {
        buffer: null,
        onended: null,
        connect() {},
        disconnect() {},
        start() { startedSources.push(s); },
        stop() { stoppedSources.push(s); },
      };
      return s;
    },
  };

  const h = createHarness({ soundEnabled: true, audioContext });
  h.elements.tableMenu.open = true;
  h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'night', avatars: { me: 'a1' } });
  h.ctx.renderThemePicker({ isHost: true, ended: false });
  h.ctx.renderInTableAvatarPicker({ youId: 'me', ended: false });
  h.ctx.renderMyAvatar({ id: 'me' });
  await flush();

  // Verify custom values populated.
  expect(h.elements.avatarChoices.children.length).toBeGreaterThan(0);
  expect(h.elements.avatarChoices.dataset.sig).toBeTruthy();
  expect(h.elements.themeSelect.options.length).toBe(2);
  expect(h.elements.themeSelect.dataset.sig).toBeTruthy();
  expect(h.elements.avatarPickerHeading.textContent).toBe('Pick Face');
  expect(h.elements.tauntClose.getAttribute('aria-label')).toBe('Dismiss');
  expect(h.elements.tauntMuteBtn.textContent).toBe('Quiet');
  expect(h.elements.tauntHideBubblesBtn.textContent).toBe('Stealth');
  expect(h.elements.myAvatar.firstChild.dataset.avatarId).toBe('a1');

  // Toggle prefs and open panel.
  h.elements.tauntToggle.onclick();
  h.elements.tauntHideBubblesBtn.onclick();
  expect(h.elements.tauntHideBubblesBtn.getAttribute('aria-pressed')).toBe('true');

  // Trigger a taunt whose decodeAudioData resolves AFTER revocation!
  h.socketEvents['table:taunt']({ playerId: 'me', id: 't1' });
  await flush();
  expect(audioContext.decodeAudioData).toHaveBeenCalledTimes(1);

  // Revoke before decode resolves.
  h.ctx.clearCustom({ skipRender: true });
  resolveDecode({ decoded: true });
  await flush();

  // Delayed decode MUST NOT start playback.
  expect(startedSources).toHaveLength(0);
  // Every generated node, dataset attr, heading, label, pref, and URL must be cleared/restored.
  expect(h.revokedUrls.length).toBeGreaterThan(0);
  expect(h.body.classList.contains('custom-enabled')).toBe(false);
  expect(h.elements.avatarChoices.children).toHaveLength(0);
  expect(h.elements.avatarChoices.dataset.sig).toBeUndefined();
  expect(h.elements.themeSelect.options).toHaveLength(0);
  expect(h.elements.themeSelect.dataset.sig).toBeUndefined();
  expect(h.elements.themeSelect.value).toBe('');
  expect(h.elements.tauntButtons.children).toHaveLength(0);
  expect(h.elements.tauntPanel.hidden).toBe(true);
  expect(h.elements.tauntPanel.style.bottom).toBe('');
  expect(h.elements.tauntToggle.hidden).toBe(true);
  expect(h.elements.tauntToggle.getAttribute('aria-expanded')).toBe('false');
  expect(h.elements.tauntPrefs.hidden).toBe(true);
  expect(h.elements.tauntMuteBtn.textContent).toBe('Mute reaction sounds');
  expect(h.elements.tauntMuteBtn.getAttribute('aria-pressed')).toBe('false');
  expect(h.elements.tauntHideBubblesBtn.textContent).toBe('Hide reaction bubbles');
  expect(h.elements.tauntHideBubblesBtn.getAttribute('aria-pressed')).toBe('false');
  expect(h.elements.tauntClose.getAttribute('aria-label')).toBe('Close');
  expect(h.elements.avatarPickerHeading.textContent).toBe('Profile picture');
  expect(h.elements.myAvatar.hidden).toBe(true);
  expect(h.elements.myAvatar.children).toHaveLength(0);
  expect(h.elements.foldBtn.textContent).toBe('Fold');
  expect(h.elements.minRaiseBtn.span.textContent).toBe('Min');
  expect(h.chatHook.setQuickChat).toHaveBeenLastCalledWith([], '');
});

test('dynamic host controls (Pause/Resume, End Game/Cancel end, Admin/Game, Sound, Sit Out) restore on enable and disable', () => {
  const pausedEndingState = {
    roomCode: 'ABCD', isHost: true, youId: 'me', paused: true, ended: false, ending: true, inHand: true,
    players: [{ id: 'me', sittingOut: true }],
  };
  const h = createHarness({ state: pausedEndingState, soundEnabled: true });
  h.elements.adminView.classList.remove('hidden'); // admin view open

  h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: {} });
  expect(h.elements.pauseBtn.textContent).toBe('Go!');
  expect(h.elements.endBtn.textContent).toBe('Keep going');
  expect(h.elements.adminToggle.textContent).toBe('Table');
  expect(h.elements.soundBtn.textContent).toBe('Beep on');
  expect(h.elements.sitoutBtn.textContent).toBe('Back');

  h.ctx.clearCustom();
  expect(h.elements.pauseBtn.textContent).toBe('Resume');
  expect(h.elements.endBtn.textContent).toBe('Cancel end');
  expect(h.elements.adminToggle.textContent).toBe('Game');
  expect(h.elements.soundBtn.textContent).toBe('Sound on');
  expect(h.elements.sitoutBtn.textContent).toBe('Return');
});

test('avatar gallery lazy-loads only when menu opens, bounds concurrency to 4, and skips routine rebuilds', async () => {
  let active = 0;
  let maxConcurrent = 0;
  const mediaCalls = [];
  const pendingCbs = [];
  const h = createHarness({
    mediaEmit: (payload, cb) => {
      mediaCalls.push(payload.id);
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      pendingCbs.push(() => {
        active--;
        cb({ ok: true, mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]) });
      });
    },
  });
  h.elements.tableMenu.open = false;
  h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: { me: 'a1' } });
  const s = { roomCode: 'ABCD', youId: 'me', isHost: true, ended: false, players: [{ id: 'me' }] };
  h.ctx.renderInTableAvatarPicker(s);
  h.ctx.renderMyAvatar({ id: 'me' });
  await flush();

  // Menu closed: gallery MUST NOT have fetched img-2..img-6 yet (only selected seat avatar img-1!).
  expect(mediaCalls).toEqual(['img-1']);
  pendingCbs.shift()();
  await flush();

  // Routine state update MUST NOT rebuild gallery buttons.
  const firstChildRef = h.elements.avatarChoices.children[0];
  h.ctx.renderInTableAvatarPicker(s);
  expect(h.elements.avatarChoices.children[0]).toBe(firstChildRef);
  expect(mediaCalls).toEqual(['img-1']);

  // Now open menu: fetches remaining 5 gallery thumbnails (img-2..img-6), bounded to <= 4 concurrent!
  h.elements.tableMenu.open = true;
  h.ctx.loadAvatarGalleryThumbnails();
  await flush();
  expect(maxConcurrent).toBeLessThanOrEqual(4);
  expect(active).toBe(4);
  while (pendingCbs.length) {
    pendingCbs.shift()();
    await flush();
  }
  expect(mediaCalls).toEqual(['img-1', 'img-2', 'img-3', 'img-4', 'img-5', 'img-6']);
});

test('no redundant custom:config requests on stock updates, and stale replies after custom:ready are ignored', () => {
  const callbacks = [];
  const h = createHarness({
    configEmit: (payload, cb) => callbacks.push(cb),
  });
  const s = { roomCode: 'ABCD', youId: 'me', isHost: false, ended: false, players: [{ id: 'me' }] };

  // First update for room ABCD requests once.
  h.ctx.updateCustom(s);
  h.ctx.updateCustom(s);
  h.ctx.updateCustom(s);
  expect(callbacks).toHaveLength(1);

  // Server replies disabled; subsequent stock updates MUST NOT re-request.
  callbacks[0]({ ok: true, enabled: false });
  h.ctx.updateCustom(s);
  h.ctx.updateCustom(s);
  expect(callbacks).toHaveLength(1);

  // Disconnect + reconnect requests once again.
  h.socketEvents.disconnect();
  h.ctx.updateCustom(s);
  expect(callbacks).toHaveLength(2);

  // custom:ready fires while the previous request is still in flight -> older reply is stale!
  h.socketEvents['custom:ready']();
  expect(callbacks).toHaveLength(3);
  callbacks[2]({ ok: true, enabled: true, config: sampleConfig, state: { theme: 'classic', avatars: {} } });
  expect(h.body.classList.contains('custom-enabled')).toBe(true);
  // Stale disabled reply MUST be ignored and leave customization active!
  callbacks[1]({ ok: true, enabled: false });
  expect(h.body.classList.contains('custom-enabled')).toBe(true);
});

test('table-ui dynamic helpers honor authorized custom labels', () => {
  const h = createHarness();
  h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: {} });
  const ui = { ...h.ctx, localStorage: { getItem: () => null } };
  vm.runInNewContext(read('table-ui.js'), ui);
  expect(ui.betActionLabel(0)).toBe('Lead');
  expect(ui.betActionLabel(10)).toBe('Bump');
  expect(ui.confirmRaiseLabel('200', 10, 500)).toBe('Bump to 200');
  expect(ui.confirmRaiseLabel('500', 10, 500)).toBe('Ship it 500');
  const s = { inHand: true, paused: false, ended: false, currentTurn: 'other', currentBet: 20, players: [] };
  const me = { id: 'me', inHand: true, folded: false, allIn: false, bet: 0, stack: 500 };
  expect(ui.preActionOptions(s, me).map(o => o.label)).toEqual(['Muck', 'Match 20']);
  expect(ui.preActionOptions({ ...s, currentBet: 0 }, me).map(o => o.label)).toEqual(['Meh', 'Tap']);
});

test('media transfer slots recover after disconnect drops acks, stale callbacks cannot corrupt, and ack timeouts release slots', async () => {
  jest.useFakeTimers();
  try {
    let inFlightGen2 = 0;
    let maxInFlightGen2 = 0;
    let gen = 1;
    const staleCbs = [];
    const gen2Cbs = [];
    const h = createHarness({
      mediaEmit: (payload, cb) => {
        if (gen === 1) {
          staleCbs.push(cb);
        } else {
          inFlightGen2++;
          maxInFlightGen2 = Math.max(maxInFlightGen2, inFlightGen2);
          gen2Cbs.push(() => {
            inFlightGen2--;
            cb({ ok: true, mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]) });
          });
        }
      },
    });

    // Generation 1: saturate all 4 transfer slots (+2 queued) with NO acknowledgements.
    h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: {} });
    const gen1Promises = sampleConfig.avatars.map(a => h.ctx.fetchMediaUrl(a.imageId));
    expect(staleCbs).toHaveLength(4);

    // Disconnect drops all Socket.IO ack callbacks without invoking them.
    h.socket.connected = false;
    h.socketEvents.disconnect();
    const gen1Results = await Promise.all(gen1Promises);
    expect(gen1Results).toEqual([null, null, null, null, null, null]);

    // Reconnect and re-authorize generation 2: ALL 4 slots must be available immediately.
    gen = 2;
    h.socket.connected = true;
    h.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: {} });
    const gen2Promises = sampleConfig.avatars.map(a => h.ctx.fetchMediaUrl(a.imageId));
    expect(gen2Cbs).toHaveLength(4);
    expect(inFlightGen2).toBe(4);

    // Fire late stale callbacks from generation 1: must NOT decrement gen 2 or raise concurrency above 4.
    for (const cb of staleCbs) cb({ ok: true, mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]) });
    expect(gen2Cbs).toHaveLength(4);
    expect(inFlightGen2).toBe(4);

    // Complete all 6 generation 2 downloads cleanly.
    while (gen2Cbs.length) {
      gen2Cbs.shift()();
      await Promise.resolve();
    }
    const gen2Results = await Promise.all(gen2Promises);
    expect(gen2Results.every(url => typeof url === 'string' && url.startsWith('blob:'))).toBe(true);
    expect(maxInFlightGen2).toBeLessThanOrEqual(4);
    expect(inFlightGen2).toBe(0);

    // Ack timeout test: unacknowledged requests release their slots after timeout.
    const timeoutCalls = [];
    const h2 = createHarness({
      mediaEmit: (payload, cb) => timeoutCalls.push(cb),
    });
    h2.ctx.applyAuthorizedBundle(sampleConfig, { theme: 'classic', avatars: {} });
    const p1 = sampleConfig.avatars.slice(0, 5).map(a => h2.ctx.fetchMediaUrl(a.imageId));
    expect(timeoutCalls).toHaveLength(4);
    jest.advanceTimersByTime(10_000);
    // 5th queued request should now have started after the first 4 timed out.
    expect(timeoutCalls).toHaveLength(5);
    timeoutCalls[4]({ ok: true, mime: 'image/png', data: new Uint8Array([137, 80, 78, 71]) });
    const results = await Promise.all(p1);
    expect(results.slice(0, 4)).toEqual([null, null, null, null]);
    expect(results[4]).toMatch(/^blob:/);
  } finally {
    jest.useRealTimers();
  }
});

test('revocation, disconnect, game end, and table replacement dismiss custom confirm dialogs without executing and restore clipboard fallback', async () => {
  const h = createHarness();
  h.document.body.appendChild = (el) => h.document.body.append(el);
  const dialogs = [];
  const origCreate = h.document.createElement;
  h.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === 'dialog') {
      el.closed = false;
      el.removed = false;
      el.showModal = () => { el.open = true; };
      el.close = () => {
        el.open = false;
        el.closed = true;
        if (el.onclose) el.onclose();
      };
      el.remove = () => { el.removed = true; };
      dialogs.push(el);
    }
    if (tag === 'textarea') {
      el.select = jest.fn();
    }
    return el;
  };
  h.ctx.navigator = { clipboard: { writeText: () => Promise.reject(new Error('denied')) } };
  h.ctx.showToast = jest.fn();
  vm.runInNewContext(read('hosting.js'), h.ctx);
  vm.runInNewContext(read('client.js'), h.ctx);

  const customWithDialogs = {
    ...sampleConfig,
    labels: { ...sampleConfig.labels, cancel: 'SYNTH_CANCEL', done: 'SYNTH_DONE' },
  };

  // Case 1: revocation via custom:revoked
  h.ctx.applyAuthorizedBundle(customWithDialogs, { theme: 'classic', avatars: {} });
  const accept1 = jest.fn();
  h.ctx.confirmAction('SYNTH_PRIVATE_MSG', 'SYNTH_CONFIRM', accept1);
  const confirm1 = dialogs.at(-1);
  const actionBtn1 = confirm1.children[2];
  await h.ctx.copyText('Stock settlement', 'Copied');
  const clip1 = dialogs.at(-1);
  expect(clip1.children[2].textContent).toBe('SYNTH_DONE');

  h.socketEvents['custom:revoked']();
  expect(confirm1.closed).toBe(true);
  expect(confirm1.removed).toBe(true);
  expect(actionBtn1.onclick).toBeNull();
  expect(accept1).not.toHaveBeenCalled();
  expect(clip1.children[2].textContent).toBe('Done');

  // Case 2: disconnect
  h.ctx.applyAuthorizedBundle(customWithDialogs, { theme: 'classic', avatars: {} });
  const accept2 = jest.fn();
  h.ctx.confirmAction('SYNTH_PRIVATE_MSG_2', 'SYNTH_CONFIRM_2', accept2);
  const confirm2 = dialogs.at(-1);
  h.socketEvents.disconnect();
  expect(confirm2.closed).toBe(true);
  expect(accept2).not.toHaveBeenCalled();

  // Case 3: game end & table replacement via prepareCustomForState
  h.ctx.applyAuthorizedBundle(customWithDialogs, { theme: 'classic', avatars: {} });
  const accept3 = jest.fn();
  h.ctx.confirmAction('SYNTH_PRIVATE_MSG_3', 'SYNTH_CONFIRM_3', accept3);
  const confirm3 = dialogs.at(-1);
  h.ctx.prepareCustomForState({ roomCode: 'ABCD', ended: true, players: [] });
  expect(confirm3.closed).toBe(true);
  expect(accept3).not.toHaveBeenCalled();

  h.ctx.renderGameArea = jest.fn();
  h.ctx.wireActionControls = jest.fn();
  vm.runInNewContext("state = { roomCode: 'ABCD', ended: false, youId: 'me', players: [{ id: 'me' }] };", h.ctx);
  h.ctx.applyAuthorizedBundle(customWithDialogs, { theme: 'classic', avatars: {} });
  const accept4 = jest.fn();
  h.ctx.confirmAction('SYNTH_PRIVATE_MSG_4', 'SYNTH_CONFIRM_4', accept4);
  const confirm4 = dialogs.at(-1);
  h.ctx.prepareCustomForState({ roomCode: 'WXYZ', ended: false, players: [{ id: 'me' }] });
  expect(confirm4.closed).toBe(true);
  expect(accept4).not.toHaveBeenCalled();
});
