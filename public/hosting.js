'use strict';

let lastInvite;
let previousStarted = false;

function updateNotice(s) {
  const el = document.getElementById('tableNotice');
  const info = [];
  if (s.ending) info.push('Final hand · Game ends after payout');
  if (s.started && !s.inHand && !s.countdownEndsAt && !s.paused && !s.ended)
    info.push(s.canStart ? 'Ready to deal · Host can press Start' : 'Waiting for two active players');
  el.textContent = info.join(' · ');
  el.classList.toggle('hidden', !info.length);
}

function bankControls(row, p, revision) {
  const box = document.createElement('div');
  box.className = 'bank-controls';
  const balance = document.createElement('strong');
  balance.id = 'bank-' + p.id;
  balance.textContent = 'Bank ' + Math.ceil(p.timeBankMs / 1000) + 's';
  box.append(balance);
  for (const [operation, label] of [['add', '+15 s'], ['refill', 'Refill to 60 s']]) {
    const button = document.createElement('button');
    button.className = 'btn tiny';
    button.textContent = label;
    button.setAttribute('aria-label', p.name + ' · ' + label);
    button.disabled = p.leaving || p.timeBankMs >= 60000;
    button.onclick = () => {
      if (!socket.connected) return;
      socket.emit('admin:timeBank', { playerId:p.id, operation, revision });
    };
    box.append(button);
  }
  row.append(box);
}

async function copyText(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(success);
  } catch {
    const dialog = document.createElement('dialog');
    const input = document.createElement('textarea');
    input.readOnly = true;
    input.value = text;
    input.rows = 8;
    const close = document.createElement('button');
    close.className = 'btn';
    close.textContent = typeof customLabel === 'function' ? customLabel('done', 'Done') : 'Done';
    const unregister = typeof registerRestoreNode === 'function'
      ? registerRestoreNode(close, 'Done') : () => {};
    close.onclick = () => dialog.close();
    dialog.onclose = () => {
      unregister();
      dialog.remove();
    };
    dialog.append('Copy the selected text', input, close);
    document.body.appendChild(dialog);
    dialog.showModal();
    input.select();
  }
}

function updateInvite(s) {
  const panel = document.getElementById('shareBox');
  panel.hidden = s.ended;
  if (s.started && !previousStarted) panel.open = false;
  previousStarted = s.started;
  const link = new URL('/index.html', s.inviteOrigin || location.origin);
  if (s.invitePin) link.searchParams.set('pin', s.invitePin);
  if (link.href === lastInvite) return;
  lastInvite = link.href;
  const local = /^(localhost|127\..*|0\.0\.0\.0|\[::1\])$/.test(link.hostname);
  const qr = document.getElementById('qrcode');
  qr.hidden = local;
  const copy = document.getElementById('copyInvite');
  const share = document.getElementById('shareInvite');
  const copyCode = document.getElementById('copyCode');
  copy.disabled = local;
  if (share) share.hidden = local || typeof navigator.share !== 'function';
  if (copyCode) copyCode.onclick = () => copyText(s.roomCode, 'Room code copied');
  setText('shareLink', link.href);
  const note = local
    ? 'This address only works on your computer. Set a public invite address in the Admin Panel.'
    : s.invitePin
      ? 'PIN is included in this invite link — anyone with it can join directly.'
      : 'Share the PIN separately. Use a public HTTPS link for remote friends.';
  setText('shareNote', note);
  if (local) return;
  const img = document.createElement('img');
  img.width = img.height = 110;
  img.alt = 'Join table QR code';
  img.src = '/invite.svg?url=' + encodeURIComponent(link.href);
  qr.replaceChildren(img);
  const shareMessage = s.invitePin
    ? 'Join my PokerPls table at ' + link.href
    : 'Join my PokerPls table at ' + link.href + ' — enter your name and the PIN I send separately.';
  copy.onclick = () => copyText(shareMessage, 'Invite copied');
  if (share) {
    share.onclick = () => navigator.share({
      title: 'PokerPls · Room ' + s.roomCode,
      text: shareMessage,
      url: link.href,
    }).catch(() => {});
  }
}

function settlementText(s) {
  const money = n => (n < 0 ? '−' : '+') + '$' + Math.abs(n).toFixed(2);
  const hands = s.handNumber + (s.handNumber === 1 ? ' hand' : ' hands');
  return ['PokerPls · ' + s.roomCode + ' · ' + hands + ' · ' + s.rate + ' chips/$',
    ...s.ledger.map(p => p.name + ' · bought ' + p.buyInChips + ' · stack ' + p.stack +
      ' · cashed out ' + p.cashedOut + ' · net ' + p.netChips + ' chips (' + money(p.netDollars) + ')'),
  ].join('\n');
}

function updateHostControls(s) {
  updateInvite(s);
  const end = document.getElementById('endBtn');
  end.disabled = s.ended;
  const lbl = (key, fallback) => typeof customLabel === 'function' ? customLabel(key, fallback) : fallback;
  end.textContent = s.ending ? lbl('cancelEnd', 'Cancel end')
    : s.inHand ? lbl('endAfterHand', 'End after this hand') : lbl('endGame', 'End Game');
  const config = document.getElementById('publicUrl');
  const grace = document.getElementById('reconnectTime');
  if (!config.dataset.set) {
    config.value = s.inviteOrigin || '';
    grace.value = s.disconnectSeconds;
    config.dataset.set = 'yes';
  }
  const net = s.ledger.reduce((n, row) => n + row.netChips, 0);
  const copy = document.getElementById('copySettlement');
  copy.disabled = s.inHand || net !== 0;
  copy.onclick = () => copyText(settlementText(s), 'Settlement copied');
  setText('ledgerTitle', s.ended ? 'Final settlement' : 'Ledger');
  setText('ledgerNote', s.inHand ? 'Balances exclude the live pot. Copy after payout.'
    : net === 0 ? 'Balanced · Net 0 chips. Dollar amounts rounded.' : 'Check the totals before settling.');
  document.getElementById('newTable').classList.toggle('hidden', !s.ended);
  if (s.ended) {
    document.getElementById('adminView').classList.remove('hidden');
    document.getElementById('gameView').classList.add('hidden');
    document.getElementById('adminToggle').hidden = true;
    document.querySelectorAll('#adminView .admin-section').forEach(section => {
      section.hidden = !section.contains(copy);
    });
  }
}
