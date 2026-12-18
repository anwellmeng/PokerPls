'use strict';

// The player is always at six o'clock. Retain clockwise order around the rail.
const seatSlots = [
  [], [0], [0,5], [0,3,7], [0,2,5,8], [0,2,4,6,8],
  [0,2,3,5,7,8], [0,1,3,4,6,7,9], [0,1,2,4,5,6,8,9],
  [0,1,2,3,4,6,7,8,9], [0,1,2,3,4,5,6,7,8,9],
];

function renderSeats(s) {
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
    const status = p.leaving ? 'Leaving' : !p.connected ? 'Offline' : p.folded ? 'Folded' :
      p.allIn ? 'All-in' : p.sittingOut ? 'Out' : p.bet ? 'Bet ' + p.bet : '';
    seat.title = p.name + (p.id === s.hostId ? ' · Host' : '') + ' · ' + p.stack + ' chips';
    const label = document.createElement('div');
    label.className = 'seat-label';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = Array.from(p.name)[0].toUpperCase();
    avatar.style.setProperty('--hue', (s.players.indexOf(p) * 83 + 159) % 360);
    const identity = document.createElement('div');
    identity.className = 'identity';
    const title = document.createElement('span');
    title.className = 'name';
    title.textContent = p.name + (i === 0 ? ' (you)' : '');
    const stack = document.createElement('strong');
    stack.className = 'stack';
    stack.textContent = p.stack + ' chips';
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
      for (const card of p.hole) cards.append(renderCard(card, true));
      seat.append(cards);
    }
    table.append(seat);
  }
}

// Raise-to total = current price plus a fraction of the pot after matching.
function potRaise(s, fraction) {
  const me = s.players.find(p => p.id === s.youId);
  const potAfterCall = s.totalPot + s.currentBet - me.bet;
  const raise = Math.max(s.minRaise, Math.round(potAfterCall * fraction));
  return Math.min(me.bet + me.stack, s.currentBet + raise);
}

function showRaisePanel(open) {
  const panel = document.getElementById('raisePanel');
  document.getElementById('raiseToggle').setAttribute('aria-expanded', String(open));
  panel.classList.toggle('hidden', !open);
  if (open) panel.scrollIntoView({ block: 'nearest' });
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
  const tag = mine ? s.handNumber + '/' + s.stage : null;
  if (tag && tag !== lastTurn) chime();
  lastTurn = tag;
  document.body.classList.toggle('my-turn', mine);
  const message = s.paused ? 'Paused' : s.ended ? 'Game over' :
    actor ? mine ? 'Your turn' : actor.name + ' to act' :
    !s.started ? 'Waiting to start' : s.showdownResult ? 'Hand complete' : 'Between hands';
  document.getElementById('turnIndicator').textContent = message;
  document.title = (mine ? 'Your turn · ' : '') + 'AnPoke · ' + s.roomCode;
}

function bindTableTools() {
  document.getElementById('sitoutBtn').onclick = () => {
    if (!state || state.ended || state.paused) return;
    const me = state.players.find(p => p.id === state.youId);
    const send = () => socket.emit('player:sitout', { sitOut: !me.sittingOut });
    if (state.inHand && me.inHand && !me.sittingOut && !me.folded && !me.allIn)
      confirmAction('Sitting out folds this hand.', 'Fold and sit out', send);
    else send();
  };
  document.getElementById('revealBtn').onclick = () => socket.emit('player:reveal');
  const toggle = document.getElementById('logToggle');
  toggle.onclick = () => {
    const log = document.getElementById('log');
    toggle.setAttribute('aria-expanded', String(!log.classList.toggle('hidden')));
    log.scrollTop = log.scrollHeight;
    if (!log.classList.contains('hidden')) log.scrollIntoView({ block: 'nearest' });
  };
  const sound = document.getElementById('soundBtn');
  function updateSound() {
    sound.setAttribute('aria-pressed', String(soundEnabled));
    sound.textContent = soundEnabled ? 'Sound on' : 'Sound off';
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
