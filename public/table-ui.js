'use strict';

// The player is always at six o'clock. Retain clockwise order around the rail.
const seatSlots = [
  [], [0], [0,5], [0,3,7], [0,2,5,8], [0,2,4,6,8],
  [0,2,3,5,7,8], [0,1,3,4,6,7,9], [0,1,2,4,5,6,8,9],
  [0,1,2,3,4,6,7,8,9], [0,1,2,3,4,5,6,7,8,9],
];

function formatStack(chips) {
  const n = Math.round(Number(chips) || 0);
  const abs = Math.abs(n);
  if (abs >= 1000000) return (n / 1000000).toFixed(abs >= 10000000 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (abs >= 10000) return (n / 1000).toFixed(abs >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return n.toLocaleString('en-US');
}

// Safe customization hook (custom.js is optional so unit tests can load table-ui.js standalone).
function uiText(key, fallback, vars) {
  if (typeof formatCustom === 'function') return formatCustom(key, fallback, vars);
  return typeof customLabel === 'function' ? customLabel(key, fallback) : fallback;
}
function uiBrand(key, fallback) {
  return typeof customBrand === 'function' ? customBrand(key, fallback) : fallback;
}

function renderSeats(s, winSet) {
  const table = document.getElementById('table');
  const hero = s.players.findIndex(p => p.id === s.youId);
  const n = s.players.length;
  table.replaceChildren();
  table.classList.toggle('full', n >= 7);
  for (let i = 0; i < n; i++) {
    const p = s.players[(i + hero) % n];
    const seat = document.createElement('div');
    seat.className = 'seat slot-' + seatSlots[n][i];
    seat.classList.toggle('active', !s.paused && p.id === s.currentTurn);
    seat.classList.toggle('folded', p.folded || p.sittingOut);
    seat.classList.toggle('mine', i === 0);
    seat.dataset.player = p.id;
    const status = p.leaving ? uiText('statusLeaving', 'Leaving')
      : !p.connected ? uiText('statusOffline', 'Offline')
      : p.folded ? uiText('statusFolded', 'Folded')
      : p.allIn ? uiText('statusAllIn', 'All-in')
      : p.sittingOut ? uiText('statusOut', 'Out')
      : p.bet ? uiText('statusBet', 'Bet ' + p.bet, { amount: p.bet })
      : '';
    seat.title = p.name + (p.id === s.hostId ? ' · Host' : '') + ' · ' + p.stack + ' chips';
    const label = document.createElement('div');
    label.className = 'seat-label';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = Array.from(p.name)[0].toUpperCase();
    avatar.style.setProperty('--hue', (s.players.indexOf(p) * 83 + 159) % 360);
    if (typeof applyAvatar === 'function') applyAvatar(avatar, p.id);
    const identity = document.createElement('div');
    identity.className = 'identity';
    const title = document.createElement('span');
    title.className = 'name';
    title.textContent = p.name + (i === 0 ? ' (you)' : '');
    const stack = document.createElement('strong');
    stack.className = 'stack';
    stack.textContent = formatStack(p.stack);
    identity.append(title, stack);
    label.append(avatar, identity);
    seat.append(label);
    if (p.isDealer) {
      const button = document.createElement('span');
      button.className = 'dealer';
      button.title = 'Dealer';
      button.textContent = 'D';
      seat.append(button);
    }
    if (status) {
      const bet = document.createElement('span');
      bet.className = 'bet';
      bet.textContent = status;
      seat.append(bet);
    }
    if (i && p.inHand && (!p.folded || p.revealed) && p.hole.length) {
      const cards = document.createElement('div');
      cards.className = 'seatcards';
      for (const card of p.hole) {
        const el = renderCard(card, true);
        if (winSet && winSet.size && card !== '??') {
          el.classList.add(winSet.has(card) ? 'win-card' : 'dim-card');
        }
        cards.append(el);
      }
      seat.append(cards);
    }
    table.append(seat);
  }
  if (typeof refreshClockNow === 'function') refreshClockNow();
}

// Raise-to total = current price plus a fraction of the pot after matching.
function potRaise(s, fraction) {
  const me = s.players.find(p => p.id === s.youId);
  const potAfterCall = s.totalPot + s.currentBet - me.bet;
  const raise = Math.max(s.minRaise, Math.round(potAfterCall * fraction));
  return Math.min(me.bet + me.stack, s.currentBet + raise);
}

function betActionLabel(toCall) {
  return toCall > 0 ? uiText('raise', 'Raise') : uiText('bet', 'Bet');
}

function confirmRaiseLabel(amount, currentBet, maxRaiseTo) {
  const emptyLabel = currentBet === 0 ? uiText('bet', 'Bet') : uiText('raiseTo', 'Raise to');
  if (amount == null || String(amount).trim() === '') return emptyLabel;
  const n = Number(amount);
  if (!Number.isFinite(n)) return emptyLabel;
  if (n >= maxRaiseTo) return uiText('allInConfirm', 'All-in') + ' ' + formatStack(maxRaiseTo);
  return emptyLabel + ' ' + formatStack(n);
}

function stepRaise(current, delta, min, max) {
  const base = Number.isFinite(Number(current)) ? Number(current) : min;
  return Math.max(min, Math.min(max, Math.round(base + delta)));
}

function preActionOptions(s, me) {
  if (!s || !me || s.paused || s.ended || !s.inHand || !me.inHand || me.folded || me.allIn) return [];
  if (s.currentTurn === me.id) return [];
  const toCall = Math.max(0, s.currentBet - me.bet);
  if (toCall === 0) {
    return [
      { key: 'check-fold', label: uiText('preCheckFold', 'Check / Fold') },
      { key: 'check', label: uiText('preCheck', 'Check') },
    ];
  }
  const callAmt = Math.min(toCall, me.stack);
  return [
    { key: 'check-fold', label: uiText('preFold', 'Fold') },
    { key: 'call', label: uiText('preCall', 'Call') + ' ' + formatStack(callAmt), expectedCall: callAmt },
  ];
}

function reconcilePreAction(armed, s, me) {
  if (!armed || !s || !me || s.paused || s.ended || !s.inHand || !me.inHand || me.folded || me.allIn) return null;
  if (armed.handNumber !== s.handNumber || armed.stage !== s.stage) return null;
  const toCall = Math.max(0, s.currentBet - me.bet);
  const callAmt = Math.min(toCall, me.stack);
  if (armed.key === 'check' && toCall > 0) return null;
  if (armed.key === 'call' && (toCall === 0 || callAmt !== armed.expectedCall)) return null;
  return armed;
}

function resolvePreAction(armed, s, me) {
  const valid = reconcilePreAction(armed, s, me);
  if (!valid || s.currentTurn !== me.id) return null;
  const toCall = Math.max(0, s.currentBet - me.bet);
  if (valid.key === 'check-fold') return toCall > 0 ? 'fold' : 'check';
  if (valid.key === 'check') return toCall === 0 ? 'check' : null;
  if (valid.key === 'call') return toCall > 0 ? 'call' : null;
  return null;
}

function showRaisePanel(open) {
  const panel = document.getElementById('raisePanel');
  const toggle = document.getElementById('raiseToggle');
  toggle.setAttribute('aria-expanded', String(open));
  panel.classList.toggle('hidden', !open);
  const decision = panel.closest?.('.decision');
  if (decision) decision.classList.toggle('raise-open', open);
}

let audioContext;
let soundEnabled = localStorage.getItem('poker_sound') === 'on';
let lastTurn;

function chime() {
  if (!soundEnabled || audioContext?.state !== 'running') return;
  const start = audioContext.currentTime;
  for (const [freq, delay] of [[660,0], [880,0.10]]) {
    const note = audioContext.createOscillator();
    const volume = audioContext.createGain();
    note.frequency.value = freq;
    volume.gain.setValueAtTime(0, start + delay);
    volume.gain.linearRampToValueAtTime(0.075, start + delay + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.24);
    note.connect(volume).connect(audioContext.destination);
    note.start(start + delay);
    note.stop(start + delay + 0.25);
  }
}

function displayTurn(s, me) {
  const actor = s.players.find(p => p.id === s.currentTurn);
  const mine = !s.paused && s.inHand && s.currentTurn === me.id;
  const tag = mine ? (s.clock?.number ?? s.handNumber + '/' + s.stage) : null;
  if (tag && tag !== lastTurn) {
    chime();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(40); } catch {}
    }
  }
  lastTurn = tag;
  document.body.classList.toggle('my-turn', mine);
  const message = s.paused ? uiText('paused', 'Paused')
    : s.ended ? uiText('gameOver', 'Game over')
    : actor ? mine ? uiText('yourTurn', 'Your turn') : uiText('playerToAct', actor.name + ' to act', { name: actor.name })
    : !s.started ? uiText('waitingToStart', 'Waiting to start')
    : s.showdownResult ? uiText('handComplete', 'Hand complete')
    : uiText('betweenHands', 'Between hands');
  document.getElementById('turnIndicator').textContent = message;
  const appName = uiBrand('appName', 'PokerPls');
  const prefix = uiBrand('yourTurnTabPrefix', 'Your turn · ');
  document.title = (mine ? prefix : '') + appName + ' · ' + s.roomCode;
}

function syncDrawer() {
  const sheet = document.getElementById('drawerSheet');
  if (!sheet) return;
  const chatPanel = document.getElementById('chatPanel');
  const log = document.getElementById('log');
  const chatOpen = Boolean(chatPanel && !chatPanel.hidden);
  const logOpen = Boolean(log && !log.classList.contains('hidden'));
  const open = chatOpen || logOpen;
  sheet.classList.toggle('hidden', !open);
  document.body.classList.toggle('drawer-open', open);
  document.getElementById('tabChatBtn')?.classList.toggle('active', chatOpen);
  document.getElementById('tabLogBtn')?.classList.toggle('active', logOpen);
  document.getElementById('chatToggle')?.setAttribute('aria-expanded', String(chatOpen));
  document.getElementById('logToggle')?.setAttribute('aria-expanded', String(logOpen));
  document.getElementById('tabChatBtn')?.setAttribute('aria-selected', String(chatOpen));
  document.getElementById('tabLogBtn')?.setAttribute('aria-selected', String(logOpen));
  if (chatOpen) {
    const chatLog = document.getElementById('chatLog');
    if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
  }
  if (logOpen && log) log.scrollTop = log.scrollHeight;
}

function closeDrawer() {
  const chatPanel = document.getElementById('chatPanel');
  const log = document.getElementById('log');
  if (chatPanel) chatPanel.hidden = true;
  if (log) log.classList.add('hidden');
  syncDrawer();
}

function bindTableTools() {
  document.getElementById('sitoutBtn').onclick = () => {
    document.getElementById('tableMenu')?.close?.();
    if (!state || state.ended || state.paused) return;
    const me = state.players.find(p => p.id === state.youId);
    const send = () => socket.emit('player:sitout', { sitOut: !me.sittingOut });
    if (state.inHand && me.inHand && !me.sittingOut && !me.folded && !me.allIn)
      confirmAction(uiText('sitOutHandMsg', 'Sitting out folds this hand.'),
        uiText('sitOutHandConfirm', 'Fold and sit out'), send);
    else send();
  };
  document.getElementById('revealBtn').onclick = () => socket.emit('player:reveal');
  const toggle = document.getElementById('logToggle');
  toggle.onclick = () => {
    const log = document.getElementById('log');
    const chatPanel = document.getElementById('chatPanel');
    const willOpen = log.classList.contains('hidden');
    if (willOpen && chatPanel) chatPanel.hidden = true;
    log.classList.toggle('hidden', !willOpen);
    toggle.setAttribute('aria-expanded', String(willOpen));
    if (typeof syncDrawer === 'function') syncDrawer();
    if (willOpen) {
      log.scrollTop = log.scrollHeight;
      log.scrollIntoView?.({ block: 'nearest' });
    }
  };
  const drawerClose = document.getElementById('drawerClose');
  if (drawerClose) drawerClose.onclick = closeDrawer;
  const drawerActBtn = document.getElementById('drawerActBtn');
  if (drawerActBtn) drawerActBtn.onclick = closeDrawer;
  const tabChatBtn = document.getElementById('tabChatBtn');
  if (tabChatBtn) tabChatBtn.onclick = () => {
    const chatPanel = document.getElementById('chatPanel');
    if (chatPanel?.hidden) document.getElementById('chatToggle')?.click();
  };
  const tabLogBtn = document.getElementById('tabLogBtn');
  if (tabLogBtn) tabLogBtn.onclick = () => {
    const log = document.getElementById('log');
    if (log?.classList.contains('hidden')) toggle.click();
  };
  const menuBtn = document.getElementById('menuBtn');
  const menuDialog = document.getElementById('tableMenu');
  if (menuBtn && menuDialog) {
    menuBtn.onclick = () => {
      menuDialog.showModal();
      if (typeof loadAvatarGalleryThumbnails === 'function') loadAvatarGalleryThumbnails();
    };
    menuDialog.onclick = (e) => { if (e.target === menuDialog) menuDialog.close(); };
  }
  const menuClose = document.getElementById('menuClose');
  if (menuClose && menuDialog) menuClose.onclick = () => menuDialog.close();
  const inviteBtn = document.getElementById('inviteBtn');
  const shareBox = document.getElementById('shareBox');
  if (inviteBtn && shareBox) {
    inviteBtn.onclick = () => {
      shareBox.open = !shareBox.open;
      inviteBtn.setAttribute('aria-expanded', String(shareBox.open));
    };
    shareBox.addEventListener?.('toggle', () => {
      inviteBtn.setAttribute('aria-expanded', String(shareBox.open));
    });
  }
  const sound = document.getElementById('soundBtn');
  function updateSound() {
    sound.setAttribute('aria-pressed', String(soundEnabled));
    sound.textContent = soundEnabled ? uiText('soundOn', 'Sound on') : uiText('soundOff', 'Sound off');
  }
  async function unlock() {
    if (!soundEnabled) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      await audioContext.resume();
    } catch {
      soundEnabled = false;
      localStorage.setItem('poker_sound', 'off');
      showToast('Turn sound unavailable on this device.');
      updateSound();
    }
  }
  document.addEventListener('pointerdown', unlock, { once: true });
  sound.onclick = async () => {
    soundEnabled = !soundEnabled;
    updateSound();
    localStorage.setItem('poker_sound', soundEnabled ? 'on' : 'off');
    await unlock();
    chime();
  };
  updateSound();
}

// Project a server sample locally. No per-second socket events or state renders.
function clockView(clock, bank, elapsed) {
  const regular = Math.max(0, clock.regularMs - elapsed);
  const reserve = Math.max(0, bank - Math.max(0, elapsed - clock.regularMs));
  const offline = clock.offlineMs == null ? Infinity : Math.max(0, clock.offlineMs - elapsed);
  const left = Math.min(regular + reserve, offline);
  return { reserve, offline, left, phase: regular ? 'Turn' : 'Time bank',
    phaseMs: regular || reserve, offlineFirst: offline < regular + reserve };
}

let clockInterval, announcedTurn, announcedBank, announcedLow, refreshClockNow = null;
function renderClock(s, clock = s.clock, bank) {
  clearInterval(clockInterval);
  refreshClockNow = null;
  const el = id => document.getElementById(id);
  const strip = el('clockStrip');
  const me = s.players.find(p => p.id === s.youId);
  const seconds = ms => Math.ceil(ms / 1000) + 's';
  el('myBank').textContent = 'Bank ' + seconds(me.timeBankMs);
  strip.hidden = !clock;
  if (!clock) {
    el('clockAlert').textContent = '';
    return;
  }
  const actor = s.players.find(p => p.id === clock.actorId);
  const mine = actor.id === s.youId;
  const label = mine ? 'You' : actor.name;
  const started = performance.now();
  if (announcedTurn !== clock.number) {
    announcedTurn = clock.number;
    announcedBank = announcedLow = false;
    el('clockAlert').textContent = label + ' to act.';
  }
  el('clockActor').textContent = label;
  function paint() {
    const elapsed = s.paused ? 0 : Math.max(0, performance.now() - started);
    const view = clockView(clock, bank ?? actor.timeBankMs, elapsed);
    const {phase, phaseMs, reserve, left, offlineFirst} = view;
    const spending = phase === 'Time bank';
    const low = left <= 10000;
    const action = actor.bet < s.currentBet ? 'fold' : 'check';
    strip.classList.toggle('spending', spending);
    strip.classList.toggle('urgent', low);
    el('turnClock').textContent = phase + ' · ' + seconds(phaseMs);
    const notes = [];
    if (s.paused) notes.push('Paused');
    if (left === 0) notes.push('Expired · Auto-' + action + (s.paused ? ' on resume' : ''));
    else if (offlineFirst) notes.push('Offline · Auto-' + action + ' in ' + seconds(left));
    el('clockNote').textContent = notes.join(' · ');
    const phaseMax = spending ? 60000 : 30000;
    // Re-query the live DOM so cosmetic seat re-renders never leave a detached reference.
    const seat = document.querySelector?.('.seat.active');
    seat?.style.setProperty('--progress', (Math.min(phaseMs, left) / phaseMax * 100) + '%');
    seat?.classList.toggle('urgent', low);
    const text = 'Bank ' + seconds(reserve);
    if (mine) el('myBank').textContent = text;
    const balance = el('bank-' + actor.id);
    if (balance) {
      balance.textContent = text;
      for (const button of balance.parentNode.querySelectorAll('button'))
        button.disabled = actor.leaving || reserve >= 60000;
    }
    if (s.paused || !left) return;
    const alerts = [];
    if (spending && !announcedBank) {
      announcedBank = true;
      alerts.push('Using time bank.');
    }
    if (low && !announcedLow) {
      announcedLow = true;
      alerts.push(seconds(left) + ' left.');
    }
    if (alerts.length) {
      el('clockAlert').textContent = label + ' · ' + alerts.join(' ');
      if (mine) chime();
    }
  }
  refreshClockNow = paint;
  paint();
  if (!s.paused) clockInterval = setInterval(paint, 200);
}
