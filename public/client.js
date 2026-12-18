/* ============================================================================
 * client.js — shared Socket.io client logic for player + host views.
 * Clients are "dumb": they render server state and emit actions.
 * ==========================================================================*/

const SESSION_KEY = 'poker_session';

function saveSession(playerId, token, isHost) {
  const value = JSON.stringify({ playerId, token, isHost });
  sessionStorage.setItem(SESSION_KEY, value);
  localStorage.setItem(SESSION_KEY, value);
}
function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}
function clearSession() {
  if (!sessionStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY) === localStorage.getItem(SESSION_KEY))
    localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}

let socket = null;
let state = null;
let countdownTimer = null;

/* ---------- Card rendering ---------- */
function renderCard(card, small) {
  const el = document.createElement('div');
  el.className = 'pcard' + (small ? ' small' : '');
  if (!card) {
    el.className += ' empty';
    return el;
  }
  if (card === '??') {
    el.className += ' back';
    el.textContent = '?';
    return el;
  }
  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = card[1];
  const suitChar = { c: '♣', d: '♦', h: '♥', s: '♠' }[suit];
  if (suit === 'h' || suit === 'd') el.classList.add('red');
  el.innerHTML = `<div>${rank}</div><div>${suitChar}</div>`;
  return el;
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3500);
}

function showWarning(msg) {
  const w = document.getElementById('warning');
  if (!w) return;
  w.textContent = msg;
  w.classList.remove('hidden');
  clearTimeout(w._timer);
  // Warnings (e.g. overrule shortfall) stay longer so host can read them.
  w._timer = setTimeout(() => w.classList.add('hidden'), 10000);
}

/* ---------- Connection setup ---------- */
function connectAndReconnect(onState) {
  socket = io();
  const sess = getSession();

  socket.on('connect', () => {
    if (sess && sess.playerId && sess.token) {
      socket.emit('room:reconnect', { playerId: sess.playerId, token: sess.token }, (res) => {
        if (!res.ok) {
          clearSession();
          location.href = 'index.html';
        }
      });
    } else {
      location.href = 'index.html';
    }
  });

  socket.on('game:state', (s) => {
    if (s.noGame) {
      clearSession();
      location.href = 'index.html';
      return;
    }
    if (s.isHost !== document.body.classList.contains('host-body')) {
      saveSession(sess.playerId, sess.token, s.isHost);
      location.replace(s.isHost ? 'host.html' : 'player.html');
      return;
    }
    document.getElementById('connection').classList.add('hidden');
    document.body.classList.remove('offline');
    state = s;
    if (s.ended) clearSession();
    onState(s);
  });

  socket.on('disconnect', () => {
    if (state?.ended) return;
    document.getElementById('connection').classList.remove('hidden');
    document.body.classList.add('offline');
  });
  socket.on('game:toast', (d) => showToast(d.message));
  socket.on('game:error', (d) => showToast(d.message));
  socket.on('admin:warning', (d) => showWarning(d.message));
}

/* ---------- Shared game-area rendering (used by both views) ---------- */
function renderGameArea(s) {
  const me = s.players.find((p) => p.id === s.youId);

  updateNotice(s);
  setText('seated', s.players.length + '/' + s.capacity + ' seated');
  // top info
  setText('roomCode', 'Room ' + s.roomCode);
  setText('blinds', `Blinds ${s.smallBlind}/${s.bigBlind}` + (s.nextBlinds ? ' → ' + s.nextBlinds.smallBlind + '/' + s.nextBlinds.bigBlind : ''));
  setText('gameType', s.gameType === 'omaha' ? 'Omaha' : "Hold'em");

  // pot + stage
  setText('potDisplay', `Pot: ${s.totalPot}`);
  let stageTxt = s.stage;
  if (s.paused) stageTxt = 'PAUSED';
  else if (s.ended) stageTxt = 'GAME OVER';
  else if (!s.started) stageTxt = 'Waiting to start';
  setText('stageLabel', stageTxt.toUpperCase());

  // community
  const comm = document.getElementById('community');
  if (comm) {
    comm.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      comm.appendChild(renderCard(s.community[i] || null, false));
    }
  }

  // seats
  const table = document.getElementById('table');
  if (table) {
    table.innerHTML = '';
    s.players.forEach((p) => {
      const seat = document.createElement('div');
      seat.className = 'seat';
      if (p.id === s.currentTurn) seat.classList.add('active');
      if (p.folded) seat.classList.add('folded');

      let badges = '';
      if (p.id === s.hostId) badges += '<span class="badge">Host</span>';
      if (p.isDealer) badges += '<span class="badge d">D</span>';
      if (p.allIn) badges += '<span class="badge allin">ALL-IN</span>';
      if (p.sittingOut) badges += '<span class="badge out">OUT</span>';
      if (p.id === s.youId) badges += '<span class="badge you">YOU</span>';
      const off = p.connected ? '' : '<span class="tag-off">●off</span>';

      seat.innerHTML = `
        <div class="name">${escapeHtml(p.name)} ${badges} ${off}</div>
        <div class="stack">${p.stack} chips</div>
        <div class="bet">${p.bet > 0 ? 'bet ' + p.bet : ''}</div>
      `;
      // seat cards (only shown when inHand)
      if (p.inHand && p.hole && p.hole.length) {
        const cc = document.createElement('div');
        cc.className = 'seatcards';
        p.hole.forEach((c) => cc.appendChild(renderCard(c, true)));
        seat.appendChild(cc);
      }
      table.appendChild(seat);
    });
  }

  // my hole cards
  const myHole = document.getElementById('myHole');
  if (myHole && me) {
    myHole.innerHTML = '';
    if (me.hole && me.hole.length) {
      me.hole.forEach((c) => myHole.appendChild(renderCard(c, false)));
    }
  }
  setText('myStack', me ? `Your stack: ${me.stack}` : '');

  // showdown box + countdown
  renderShowdown(s);

  // action log
  const log = document.getElementById('log');
  if (log) {
    log.innerHTML = s.actionLog.map((l) => `<div>${escapeHtml(l)}</div>`).join('');
    log.scrollTop = log.scrollHeight;
  }

  return me;
}

function renderShowdown(s) {
  const box = document.getElementById('showdownBox');
  if (!box) return;
  if (s.showdownResult) {
    const r = s.showdownResult;
    const winners = r.winners
      .map((w) => `${escapeHtml(w.name)} — ${w.amount} (${escapeHtml(w.handName)})`)
      .join('<br>');
    box.innerHTML = `<div class="winner">Hand #${r.handNumber} Winner${
      r.winners.length > 1 ? 's' : ''
    }</div><div>${winners}</div><div class="countdown" id="cd"></div>`;
    box.classList.remove('hidden');
    startCountdown(s.paused || s.ended ? null : s.countdownEndsAt);
  } else {
    box.classList.add('hidden');
    if (countdownTimer) clearInterval(countdownTimer);
  }
}

function startCountdown(endsAt) {
  if (countdownTimer) clearInterval(countdownTimer);
  if (!endsAt) return;
  const update = () => {
    const cd = document.getElementById('cd');
    if (!cd) return clearInterval(countdownTimer);
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    cd.textContent = `Next hand in ${left}s…`;
    if (left <= 0) clearInterval(countdownTimer);
  };
  update();
  countdownTimer = setInterval(update, 250);
}

/* ---------- Action controls (shared) ---------- */
function wireActionControls(s, me) {
  const actions = document.getElementById('actionButtons');
  const raisePanel = document.getElementById('raisePanel');
  const waitMsg = document.getElementById('waitMsg');
  if (!actions) return;

  const myTurn = !s.paused && !s.ended && me && s.currentTurn === me.id && s.inHand && !me.folded && !me.allIn;

  if (myTurn) {
    actions.classList.remove('hidden');
    waitMsg.classList.add('hidden');

    const toCall = s.currentBet - me.bet;
    const ccBtn = document.getElementById('checkCallBtn');
    if (toCall > 0) {
      ccBtn.textContent = `Call ${Math.min(toCall, me.stack)}`;
      ccBtn.dataset.act = 'call';
    } else {
      ccBtn.textContent = 'Check';
      ccBtn.dataset.act = 'check';
    }

    // raise slider bounds
    const minRaiseTo = Math.min(s.currentBet + s.minRaise, me.bet + me.stack);
    const maxRaiseTo = me.bet + me.stack;
    const slider = document.getElementById('raiseSlider');
    const input = document.getElementById('raiseInput');
    slider.min = minRaiseTo;
    slider.max = maxRaiseTo;
    slider.value = minRaiseTo;
    input.min = minRaiseTo;
    input.max = maxRaiseTo;
    input.value = minRaiseTo;
    // hide raise if can't raise (not enough chips to exceed)
    const raiseToggle = document.getElementById('raiseToggle');
    raiseToggle.disabled = !s.canRaise;
  } else {
    actions.classList.add('hidden');
    raisePanel.classList.add('hidden');
    if (s.paused || (s.inHand && me && !me.inHand)) {
      waitMsg.textContent = s.paused ? 'Game paused.' : 'Waiting for next hand.';
      waitMsg.classList.remove('hidden');
    } else if (s.inHand && me && !me.folded && !me.allIn) {
      waitMsg.textContent = 'Waiting for your turn…';
      waitMsg.classList.remove('hidden');
    } else if (s.inHand && me && me.allIn) {
      waitMsg.textContent = 'You are all-in.';
      waitMsg.classList.remove('hidden');
    } else if (s.inHand && me && me.folded) {
      waitMsg.textContent = 'You folded this hand.';
      waitMsg.classList.remove('hidden');
    } else {
      waitMsg.classList.add('hidden');
    }
  }

  // reveal button (player view only): show when folded and not yet revealed
  const revealBtn = document.getElementById('revealBtn');
  if (revealBtn) {
    if (me && me.folded && !me.revealed && s.inHand) revealBtn.classList.remove('hidden');
    else revealBtn.classList.add('hidden');
  }

  // rebuy button state
  const rebuyBtn = document.getElementById('rebuyBtn');
  if (rebuyBtn) rebuyBtn.disabled = s.ended || (me && me.pendingRebuy);
}

function bindActionButtonsOnce() {
  const fold = document.getElementById('foldBtn');
  const cc = document.getElementById('checkCallBtn');
  const raiseToggle = document.getElementById('raiseToggle');
  const raisePanel = document.getElementById('raisePanel');
  if (!fold) return;

  const act = (type, amount) => {
    if (socket.connected && state && !state.paused)
      socket.emit('game:action', { type, amount, revision: state.revision });
  };
  fold.onclick = () => act('fold');
  cc.onclick = () => act(cc.dataset.act || 'check');
  raiseToggle.onclick = () => raisePanel.classList.toggle('hidden');

  const slider = document.getElementById('raiseSlider');
  const input = document.getElementById('raiseInput');
  slider.oninput = () => (input.value = slider.value);
  input.oninput = () => (slider.value = input.value);

  document.getElementById('minRaiseBtn').onclick = () => {
    slider.value = slider.min;
    input.value = slider.min;
  };
  document.getElementById('allInBtn').onclick = () => {
    slider.value = slider.max;
    input.value = slider.max;
  };
  document.getElementById('confirmRaise').onclick = () => {
    act('raise', Number(input.value));
    raisePanel.classList.add('hidden');
  };
  document.getElementById('cancelRaise').onclick = () => raisePanel.classList.add('hidden');
}

/* ---------- PLAYER VIEW ---------- */
function initPlayerView() {
  connectAndReconnect((s) => {
    const me = renderGameArea(s);
    wireActionControls(s, me);

    // sit-out toggle label
    const sb = document.getElementById('sitoutBtn');
    sb.disabled = s.paused || s.ended;
    if (me) sb.textContent = me.sittingOut ? 'Return' : 'Sit Out';

    if (s.ended) {
      setText('waitMsg', 'Game over · Return to lobby');
      const wait = document.getElementById('waitMsg');
      wait.classList.remove('hidden');
      wait.replaceChildren(Object.assign(document.createElement('a'), { href: 'index.html', textContent: 'Return to lobby' }));
    }
  });

  bindActionButtonsOnce();

  document.getElementById('sitoutBtn').onclick = () => {
    const me = state.players.find((p) => p.id === state.youId);
    socket.emit('player:sitout', { sitOut: !me.sittingOut });
  };
  document.getElementById('revealBtn').onclick = () => socket.emit('player:reveal', {});
  document.getElementById('rebuyBtn').onclick = () => {
    const panel = document.getElementById('rebuyDialog');
    panel.querySelector('input').value = state.startingStack || 1000;
    panel.showModal();
  };
  document.getElementById('rebuyForm').onsubmit = (event) => {
    event.preventDefault();
    const amount = Number(document.getElementById('rebuyAmount').value);
    socket.emit('player:rebuyRequest', { amount });
    document.getElementById('rebuyDialog').close();
  };

  document.getElementById('logToggle').onclick = () => {
    document.getElementById('log').classList.toggle('hidden');
  };
}

/* ---------- HOST VIEW ---------- */
function initHostView() {


  connectAndReconnect((s) => {
    const me = renderGameArea(s);
    wireActionControls(s, me);

    // game control button states
    document.getElementById('startBtn').disabled = !s.canStart;
    document.getElementById('pauseBtn').disabled = s.ended;
    document.getElementById('pauseBtn').textContent = s.paused ? 'Resume' : 'Pause';

    updateHostControls(s);
    renderAdmin(s);
    if (s.ended) showToast('Game ended.');
  });

  bindActionButtonsOnce();

  // host controls
  document.getElementById('startBtn').onclick = () => socket.emit('admin:start', {});
  document.getElementById('pauseBtn').onclick = () =>
    socket.emit('admin:pause', { paused: !(state && state.paused) });
  document.getElementById('endBtn').onclick = () => {
    if (state.ending) return socket.emit('admin:end', { cancel: true });
    const handNumber = state.handNumber;
    confirmAction(state.inHand ? 'Finish this hand, pay out the pot and close the table?' : 'End the game for everyone?',
      state.inHand ? 'Finish after payout' : 'End game', () => socket.emit('admin:end', { handNumber }));
  };

  document.getElementById('adminToggle').onclick = () => {
    const a = document.getElementById('adminView');
    const g = document.getElementById('gameView');
    const showAdmin = a.classList.contains('hidden');
    a.classList.toggle('hidden', !showAdmin);
    g.classList.toggle('hidden', showAdmin);
    document.getElementById('adminToggle').textContent = showAdmin ? 'Back to Game' : 'Admin Panel';
  };

  document.getElementById('saveSettings').onclick = () => {
    socket.emit('admin:settings', {
      disconnectSeconds: Number(document.getElementById('reconnectTime').value),
      publicUrl: document.getElementById('publicUrl').value.trim(),
    });
  };
  document.getElementById('setBlindsBtn').onclick = () => {
    socket.emit('admin:setBlinds', {
      smallBlind: document.getElementById('aSB').value,
      bigBlind: document.getElementById('aBB').value,
    });
  };
}

function renderAdmin(s) {
  if (!s.isHost) return;

  // prefill blind inputs if empty
  const aSB = document.getElementById('aSB');
  const aBB = document.getElementById('aBB');
  if (aSB && document.activeElement !== aSB && !aSB.value) aSB.value = s.smallBlind;
  if (aBB && document.activeElement !== aBB && !aBB.value) aBB.value = s.bigBlind;

  // rebuy queue
  const rq = document.getElementById('rebuyQueue');
  if (s.rebuyQueue && s.rebuyQueue.length) {
    rq.innerHTML = '';
    s.rebuyQueue.forEach((r) => {
      const div = document.createElement('div');
      div.className = 'rebuy-item';
      div.innerHTML = `<span class="pm-name">${escapeHtml(r.name)} wants ${r.amount}</span>`;
      const approve = document.createElement('button');
      approve.className = 'btn primary tiny';
      approve.textContent = 'Approve';
      approve.onclick = () =>
        socket.emit('admin:rebuyDecision', { playerId: r.id, approve: true, amount: r.amount });
      const reject = document.createElement('button');
      reject.className = 'btn fold tiny';
      reject.textContent = 'Reject';
      reject.onclick = () => socket.emit('admin:rebuyDecision', { playerId: r.id, approve: false });
      div.appendChild(approve);
      div.appendChild(reject);
      rq.appendChild(div);
    });
  } else {
    rq.innerHTML = '<em>None</em>';
  }

  // overrule
  const ob = document.getElementById('overruleBox');
  if (s.overrulePrevious?.pots) {
    const prev = s.overrulePrevious;
    ob.innerHTML = `<div>Hand #${prev.handNumber} — current winner(s): ${prev.winners
      .map((w) => escapeHtml(w.name))
      .join(', ')}</div><p>Select the correct winner(s):</p>`;
    const pick = document.createElement('div');
    pick.className = 'overrule-pick';
    const selections = (prev.pots || []).map((pot, index) => {
      const selected = new Set(pot.winners);
      const row = document.createElement('div');
      row.textContent = (index ? 'Side pot ' + index : 'Main pot') + ' · ' + pot.amount + ' ';
      for (const c of prev.contenders.filter(c => pot.eligible.includes(c.id))) {
        const b = document.createElement('button');
        b.className = 'btn tiny' + (selected.has(c.id) ? ' primary' : '');
        b.textContent = c.name + ' (' + c.hole.join(' ') + ')';
        b.onclick = () => {
          if (selected.has(c.id)) selected.delete(c.id);
          else selected.add(c.id);
          b.classList.toggle('primary', selected.has(c.id));
        };
        row.appendChild(b);
      }
      pick.appendChild(row);
      return selected;
    });
    const apply = document.createElement('button');
    apply.className = 'btn warn';
    apply.textContent = 'Apply Overrule';
    apply.onclick = () => {
      if (selections.some(sel => !sel.size)) return showWarning('Select a winner for each pot.');
      confirmAction('Redistribute the pot for hand #' + prev.handNumber + '?', 'Apply correction', () =>
        socket.emit('admin:overrule', { handNumber: prev.handNumber, potWinners: selections.map(sel => [...sel]) }));
    };
    ob.appendChild(pick);
    ob.appendChild(apply);
  } else {
    ob.innerHTML = '<em>No hand available to overrule.</em>';
  }

  // player management
  const pm = document.getElementById('playerMgmt');
  pm.innerHTML = '';
  s.players.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'pm-row';
    row.innerHTML = `<span class="pm-name">${escapeHtml(p.name)}${
      p.id === s.youId ? ' (you/host)' : ''
    } — ${p.stack} chips ${p.sittingOut ? '[OUT]' : ''}</span>`;

    const amt = document.createElement('input');
    amt.type = 'number';
    amt.placeholder = '±chips';
    const addBtn = document.createElement('button');
    addBtn.className = 'btn tiny';
    addBtn.textContent = 'Adjust';
    addBtn.onclick = () => {
      if (amt.value) socket.emit('admin:addChips', { playerId: p.id, amount: parseInt(amt.value) });
      amt.value = '';
    };
    row.appendChild(amt);
    row.appendChild(addBtn);

    const sitBtn = document.createElement('button');
    sitBtn.className = 'btn tiny';
    sitBtn.textContent = p.sittingOut ? 'Bring In' : 'Sit Out';
    sitBtn.onclick = () => socket.emit('admin:sitout', { playerId: p.id, sitOut: !p.sittingOut });
    row.appendChild(sitBtn);

    if (p.id !== s.youId) {
      const transfer = document.createElement('button');
      transfer.className = 'btn tiny';
      transfer.textContent = 'Make host';
      transfer.disabled = !p.connected || p.leaving;
      transfer.onclick = () => confirmAction('Give admin controls to ' + p.name +
        '? Keep the original server running.', 'Transfer host', () =>
        socket.emit('admin:transferHost', { toPlayerId: p.id }));
      row.appendChild(transfer);
      const kick = document.createElement('button');
      kick.className = 'btn fold tiny';
      kick.textContent = 'Kick';
      kick.onclick = () => {
        confirmAction('Remove ' + p.name + ' and keep their cash-out?', 'Remove player', () =>
          socket.emit('admin:kick', { playerId: p.id }));
      };
      row.appendChild(kick);
    }
    pm.appendChild(row);
  });

  // ledger
  const tbody = document.querySelector('#ledger tbody');
  tbody.innerHTML = '';
  (s.ledger || []).forEach((l) => {
    const tr = document.createElement('tr');
    const netClass = l.netDollars >= 0 ? 'pos' : 'neg';
    const sign = l.netDollars >= 0 ? '+' : '−';
    tr.innerHTML = `<td>${escapeHtml(l.name)}</td><td>$${l.boughtInDollars.toFixed(
      2
    )}</td><td>$${l.chipValueDollars.toFixed(2)}</td><td class="${netClass}">${sign}$${Math.abs(l.netDollars).toFixed(
      2
    )}</td>`;
    tbody.appendChild(tr);
  });
}

/* ---------- utils ---------- */
function setText(id, txt) {
  const el = document.getElementById(id);
  if (el) el.textContent = txt;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function confirmAction(message, label, accept) {
  const dialog = document.createElement('dialog');
  const title = document.createElement('p');
  title.textContent = message;
  const cancel = document.createElement('button');
  cancel.className = 'btn';
  cancel.textContent = 'Cancel';
  cancel.onclick = () => dialog.close();
  const action = document.createElement('button');
  action.className = 'btn warn';
  action.textContent = label;
  action.onclick = () => { dialog.close(); accept(); };
  dialog.onclose = () => dialog.remove();
  dialog.append(title, cancel, action);
  document.body.appendChild(dialog);
  dialog.showModal();
}
