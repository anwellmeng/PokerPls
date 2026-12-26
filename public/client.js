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
let armedPreAction = null;
let preActionTimer = null;

function cancelPreActionTimer() {
  if (preActionTimer) {
    clearTimeout(preActionTimer);
    preActionTimer = null;
  }
}

// custom.js is optional: keep the built-in wording without it.
const buttonText = (key, fallback, vars) => {
  if (typeof formatCustom === 'function') return formatCustom(key, fallback, vars);
  return typeof customLabel === 'function' ? customLabel(key, fallback) : fallback;
};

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
    el.setAttribute('aria-label', 'Face down');
    return el;
  }
  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = card[1];
  const suitChar = { c: '♣', d: '♦', h: '♥', s: '♠' }[suit];
  if (suit === 'h' || suit === 'd') el.classList.add('red');
  el.setAttribute('aria-label', rank + ' of ' + ({ c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' })[suit]);
  el.innerHTML = `<b>${rank}</b><span>${suitChar}</span>`;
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
  const chat = bindChat(socket);
  if (typeof bindTaunts === 'function') bindTaunts(socket, chat);
  const sess = getSession();

  socket.on('connect', () => {
    if (sess && sess.playerId && sess.token) {
      socket.emit('room:reconnect', { playerId: sess.playerId, token: sess.token }, (res) => {
        if (!res.ok) {
          chat.clear();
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
      if (typeof clearCustom === 'function') clearCustom({ skipRender: true });
      chat.clear();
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
    chat.update(s);
    if (s.ended) clearSession();
    if (typeof prepareCustomForState === 'function') prepareCustomForState(s);
    onState(s);
    renderClock(s);
    if (typeof updateCustom === 'function') updateCustom(s);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !socket.connected || !state?.clock) return;
    socket.timeout(5000).emit('game:clock', {}, (err, data) => {
      if (!err && data.revision === state.revision && data.clock?.number === state.clock?.number)
        renderClock(state, data.clock, data.bankMs);
    });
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
  if (s.paused) stageTxt = buttonText('stagePaused', 'PAUSED');
  else if (s.ended) stageTxt = buttonText('stageEnded', 'GAME OVER');
  else if (!s.started || s.stage === 'idle') stageTxt = buttonText('stageIdle', 'WAITING TO START');
  setText('stageLabel', String(stageTxt).toUpperCase());

  // Showdown winning 5 cards set (empty unless contested showdown)
  const winSet = new Set(
    s.stage === 'showdown' && s.showdownResult?.winners
      ? s.showdownResult.winners.flatMap((w) => w.winningCards || [])
      : []
  );

  // community
  const comm = document.getElementById('community');
  if (comm) {
    comm.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const card = s.community[i] || null;
      const el = renderCard(card, false);
      if (winSet.size && card) el.classList.add(winSet.has(card) ? 'win-card' : 'dim-card');
      comm.appendChild(el);
    }
  }

  renderSeats(s, winSet);
  displayTurn(s, me);
  setText('handLabel', s.handNumber && s.stage !== 'idle' ? 'Hand ' + s.handNumber : '');

  // my hole cards
  const myHole = document.getElementById('myHole');
  if (myHole && me) {
    myHole.innerHTML = '';
    const hole = me.hole || [];
    myHole.classList.toggle('four-cards', hole.length > 2);
    if (hole.length) {
      hole.forEach((c) => {
        const el = renderCard(c, false);
        if (winSet.size && c !== '??') el.classList.add(winSet.has(c) ? 'win-card' : 'dim-card');
        myHole.appendChild(el);
      });
    }
  }
  if (typeof renderMyAvatar === 'function') renderMyAvatar(me);
  const handLabel = typeof customHandName === 'function'
    ? customHandName(s.myHandInfo, s.myHandName) : (s.myHandName || '');
  setText('myHandName', handLabel);
  setText('myStack', me ? `Stack: ${formatStack(me.stack)}` : '');
  const sit = document.getElementById('sitoutBtn');
  sit.disabled = s.paused || s.ended;
  sit.textContent = me.sittingOut ? buttonText('sitBack', 'Return') : buttonText('sitOut', 'Sit Out');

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
    const header = r.winners.length > 1
      ? buttonText('showdownWinners', 'Hand #{hand} Winners', { hand: r.handNumber })
      : buttonText('showdownWinner', 'Hand #{hand} Winner', { hand: r.handNumber });
    box.innerHTML = `<div class="winner">${escapeHtml(header)}</div><div>${winners}</div><div class="countdown" id="cd"></div>`;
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
    cd.textContent = buttonText('nextHandIn', `Next hand in ${left}s…`, { seconds: left });
    if (left <= 0) clearInterval(countdownTimer);
  };
  update();
  countdownTimer = setInterval(update, 250);
}

function syncRaiseLabels(s, me) {
  const input = document.getElementById('raiseInput');
  const confirmBtn = document.getElementById('confirmRaise');
  if (!input || !confirmBtn || !s || !me) return;
  const maxRaiseTo = me.bet + me.stack;
  confirmBtn.textContent = confirmRaiseLabel(input.value, s.currentBet, maxRaiseTo);
}

function renderPreActions(s, me) {
  const box = document.getElementById('preActions');
  if (!box) return;
  const options = preActionOptions(s, me);
  if (!options.length) {
    box.classList.add('hidden');
    box.replaceChildren();
    return;
  }
  box.classList.remove('hidden');
  box.replaceChildren();
  for (const opt of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn pre-btn';
    const active = armedPreAction && armedPreAction.key === opt.key;
    btn.setAttribute('aria-pressed', String(Boolean(active)));
    btn.classList.toggle('selected', Boolean(active));
    btn.textContent = opt.label;
    btn.onclick = () => {
      cancelPreActionTimer();
      if (armedPreAction && armedPreAction.key === opt.key) {
        armedPreAction = null;
      } else {
        armedPreAction = {
          key: opt.key,
          handNumber: s.handNumber,
          stage: s.stage,
          expectedCall: opt.expectedCall,
        };
      }
      renderPreActions(state, state.players.find((p) => p.id === state.youId));
    };
    box.appendChild(btn);
  }
}

/* ---------- Action controls (shared) ---------- */
function wireActionControls(s, me) {
  const actions = document.getElementById('actionButtons');
  const raisePanel = document.getElementById('raisePanel');
  const waitMsg = document.getElementById('waitMsg');
  if (!actions) return;

  armedPreAction = reconcilePreAction(armedPreAction, s, me);
  const myTurn = !s.paused && !s.ended && me && s.currentTurn === me.id && s.inHand && !me.folded && !me.allIn;

  if (myTurn) {
    const preAction = resolvePreAction(armedPreAction, s, me);
    armedPreAction = null;
    renderPreActions(s, me);
    if (preAction) {
      cancelPreActionTimer();
      const rev = s.revision;
      const turnNumber = s.clock?.number;
      preActionTimer = setTimeout(() => {
        preActionTimer = null;
        if (socket?.connected && state && !state.paused && state.revision === rev && state.clock?.number === turnNumber) {
          socket.emit('game:action', { type: preAction, revision: rev, turnNumber });
        }
      }, 180);
    }

    actions.classList.remove('hidden');
    waitMsg.classList.add('hidden');

    const toCall = s.currentBet - me.bet;
    const ccBtn = document.getElementById('checkCallBtn');
    if (toCall > 0) {
      ccBtn.textContent = `${buttonText('call', 'Call')} ${formatStack(Math.min(toCall, me.stack))}`;
      ccBtn.dataset.act = 'call';
    } else {
      ccBtn.textContent = buttonText('check', 'Check');
      ccBtn.dataset.act = 'check';
    }

    // raise slider bounds
    const minRaiseTo = Math.min(s.currentBet + s.minRaise, me.bet + me.stack);
    const maxRaiseTo = me.bet + me.stack;
    const slider = document.getElementById('raiseSlider');
    const input = document.getElementById('raiseInput');
    const editing = !raisePanel.classList.contains('hidden') && s.canRaise &&
      input.min === String(minRaiseTo) && input.max === String(maxRaiseTo);
    if (!s.canRaise) showRaisePanel(false);
    slider.min = minRaiseTo;
    slider.max = maxRaiseTo;
    if (!editing) slider.value = minRaiseTo;
    input.min = minRaiseTo;
    input.max = maxRaiseTo;
    if (!editing) input.value = minRaiseTo;

    setText('minRaiseVal', formatStack(minRaiseTo));
    setText('halfPotVal', formatStack(potRaise(s, 0.5)));
    setText('potVal', formatStack(potRaise(s, 1)));
    setText('allInVal', formatStack(maxRaiseTo));
    syncRaiseLabels(s, me);

    // hide raise if can't raise (not enough chips to exceed)
    const raiseToggle = document.getElementById('raiseToggle');
    raiseToggle.textContent = betActionLabel(toCall);
    raiseToggle.disabled = !s.canRaise;
  } else {
    cancelPreActionTimer();
    actions.classList.add('hidden');
    showRaisePanel(false);
    renderPreActions(s, me);
    if (s.paused || (s.inHand && me && !me.inHand)) {
      waitMsg.textContent = s.paused
        ? buttonText('pausedWait', 'Game paused.')
        : buttonText('waitingNextHand', 'Waiting for next hand.');
      waitMsg.classList.remove('hidden');
    } else if (s.inHand && me && !me.folded && !me.allIn) {
      waitMsg.classList.add('hidden');
    } else if (s.inHand && me && me.allIn) {
      waitMsg.textContent = buttonText('allInStatus', 'You are all-in.');
      waitMsg.classList.remove('hidden');
    } else if (s.inHand && me && me.folded) {
      waitMsg.textContent = buttonText('foldedStatus', 'You folded this hand.');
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
    cancelPreActionTimer();
    armedPreAction = null;
    if (socket.connected && state && !state.paused)
      socket.emit('game:action', { type, amount, revision: state.revision, turnNumber: state.clock?.number });
  };
  fold.onclick = () => {
    cancelPreActionTimer();
    const me = state?.players?.find((p) => p.id === state.youId);
    if (state && me && state.currentBet === me.bet) {
      return confirmAction(
        buttonText('freeCheckFoldMsg', 'You can check for free. Fold anyway?'),
        buttonText('freeCheckFoldConfirm', 'Fold'),
        () => act('fold')
      );
    }
    act('fold');
  };
  cc.onclick = () => act(cc.dataset.act || 'check');
  raiseToggle.onclick = () => {
    cancelPreActionTimer();
    showRaisePanel(raisePanel.classList.contains('hidden'));
  };
  bindTableTools();

  const slider = document.getElementById('raiseSlider');
  const input = document.getElementById('raiseInput');
  const updateConfirm = () => {
    const me = state?.players?.find((p) => p.id === state.youId);
    syncRaiseLabels(state, me);
  };
  slider.oninput = () => {
    input.value = slider.value;
    updateConfirm();
  };
  input.oninput = () => {
    slider.value = input.value;
    updateConfirm();
  };

  const choose = amount => {
    slider.value = amount;
    input.value = slider.value;
    updateConfirm();
  };
  const stepBy = sign => {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const step = state?.bigBlind || 1;
    choose(stepRaise(input.value, sign * step, min, max));
  };
  document.getElementById('minRaiseBtn').onclick = () => choose(slider.min);
  document.getElementById('allInBtn').onclick = () => choose(slider.max);
  document.getElementById('halfPotBtn').onclick = () => choose(potRaise(state, 0.5));
  document.getElementById('potBtn').onclick = () => choose(potRaise(state, 1));
  document.getElementById('raiseDownBtn').onclick = () => stepBy(-1);
  document.getElementById('raiseUpBtn').onclick = () => stepBy(1);
  document.getElementById('confirmRaise').onclick = () => {
    if (!input.reportValidity()) return;
    act('raise', Number(input.value));
    showRaisePanel(false);
  };
  document.getElementById('cancelRaise').onclick = () => showRaisePanel(false);
}

/* ---------- PLAYER VIEW ---------- */
function initPlayerView() {
  connectAndReconnect((s) => {
    const me = renderGameArea(s);
    wireActionControls(s, me);

    if (s.ended) {
      setText('waitMsg', 'Game over · Return to lobby');
      const wait = document.getElementById('waitMsg');
      wait.classList.remove('hidden');
      wait.replaceChildren(Object.assign(document.createElement('a'), {
        href: 'index.html',
        textContent: buttonText('returnToLobby', 'Return to lobby'),
      }));
    }
  });

  bindActionButtonsOnce();

  document.getElementById('rebuyBtn').onclick = () => {
    if (!state || state.ended) return;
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

}

/* ---------- HOST VIEW ---------- */
function initHostView() {


  connectAndReconnect((s) => {
    const me = renderGameArea(s);
    wireActionControls(s, me);

    // game control button states
    const startBtn = document.getElementById('startBtn');
    startBtn.disabled = !s.canStart;
    startBtn.classList.toggle('hidden', !s.canStart);
    document.getElementById('pauseBtn').disabled = s.ended;
    document.getElementById('pauseBtn').textContent = s.paused
      ? buttonText('resume', 'Resume') : buttonText('pause', 'Pause');

    updateHostControls(s);
    renderAdmin(s);
    if (s.ended) showToast('Game ended.');
  });

  bindActionButtonsOnce();

  // host controls
  document.getElementById('startBtn').onclick = () => socket.emit('admin:start', {});
  document.getElementById('pauseBtn').onclick = () => {
    document.getElementById('tableMenu')?.close?.();
    socket.emit('admin:pause', { paused: !(state && state.paused) });
  };
  document.getElementById('endBtn').onclick = () => {
    document.getElementById('tableMenu')?.close?.();
    if (!state || state.ended) return;
    if (state.ending) return socket.emit('admin:end', { cancel: true });
    const handNumber = state.handNumber;
    confirmAction(
      state.inHand
        ? buttonText('endGameHandMsg', 'Finish this hand, pay out the pot and close the table?')
        : buttonText('endGameNowMsg', 'End the game for everyone?'),
      state.inHand
        ? buttonText('endGameHandConfirm', 'Finish after payout')
        : buttonText('endGameNowConfirm', 'End game'),
      () => socket.emit('admin:end', { handNumber })
    );
  };

  const toggleAdmin = (forceShow) => {
    const a = document.getElementById('adminView');
    const g = document.getElementById('gameView');
    const showAdmin = typeof forceShow === 'boolean' ? forceShow : a.classList.contains('hidden');
    a.classList.toggle('hidden', !showAdmin);
    g.classList.toggle('hidden', showAdmin);
    document.getElementById('adminToggle').textContent = showAdmin
      ? buttonText('game', 'Game') : buttonText('admin', 'Admin');
    if (showAdmin) a.scrollIntoView?.({ block: 'start' });
    else if (typeof placeBubbles === 'function') placeBubbles();
  };
  document.getElementById('adminToggle').onclick = () => toggleAdmin();
  const backTop = document.getElementById('adminBackTop');
  if (backTop) backTop.onclick = () => toggleAdmin(false);
  const backBottom = document.getElementById('adminBackBottom');
  if (backBottom) backBottom.onclick = () => toggleAdmin(false);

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

  if (typeof renderThemePicker === 'function') renderThemePicker(s);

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
      confirmAction(
        buttonText('overruleMsg', 'Redistribute the pot for hand #' + prev.handNumber + '?', { hand: prev.handNumber }),
        buttonText('overruleConfirm', 'Apply correction'),
        () => socket.emit('admin:overrule', { handNumber: prev.handNumber, potWinners: selections.map(sel => [...sel]) })
      );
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
      if (!amt.value || !amt.reportValidity()) return;
      socket.emit('admin:addChips', { playerId: p.id, amount: amt.valueAsNumber });
      amt.value = '';
    };
    row.appendChild(amt);
    row.appendChild(addBtn);

    const sitBtn = document.createElement('button');
    sitBtn.className = 'btn tiny';
    sitBtn.dataset.sitOut = String(Boolean(p.sittingOut));
    sitBtn.textContent = p.sittingOut ? buttonText('bringIn', 'Bring In') : buttonText('sitOut', 'Sit Out');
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
    bankControls(row, p, s.revision);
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
  cancel.textContent = buttonText('cancel', 'Cancel');
  cancel.onclick = () => dialog.close();
  const action = document.createElement('button');
  action.className = 'btn warn';
  action.textContent = label;
  const unregister = typeof registerConfirmDialog === 'function'
    ? registerConfirmDialog(dialog, action) : () => {};
  action.onclick = () => {
    unregister();
    dialog.close();
    accept();
  };
  dialog.onclose = () => {
    unregister();
    dialog.remove();
  };
  dialog.append(title, cancel, action);
  document.body.appendChild(dialog);
  dialog.showModal();
}
