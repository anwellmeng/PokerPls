'use strict';

// This view owns its draft and transcript. Betting renders never rebuild it.
function bindChat(socket) {
  const byId = id => document.getElementById(id);
  const toggle = byId('chatToggle'), panel = byId('chatPanel'), list = byId('chatLog');
  const older = byId('chatOlder'), input = byId('chatInput'), send = byId('chatSend');
  const status = byId('chatStatus'), badge = byId('chatBadge');
  let session, first, last, unread = 0, generation = 0;
  let connected = false, sending = false, authorized = false, loading = false;
  let newest = 0;
  const quick = byId('quickChat');
  let quickButtons = [];
  function setBlocked(blocked) {
    send.disabled = blocked;
    for (const button of quickButtons) button.disabled = blocked;
  }
  function setQuickChat(lines, heading) {
    quickButtons = [];
    if (!quick) return;
    quick.replaceChildren();
    const list = Array.isArray(lines) ? lines.filter(Boolean) : [];
    if (!list.length) {
      quick.hidden = true;
      return;
    }
    const title = document.createElement('span');
    title.textContent = heading || 'Quick chat';
    quickButtons = list.map(text => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn tiny';
      button.textContent = text;
      button.disabled = sending || !connected;
      button.onclick = () => deliver(text);
      return button;
    });
    quick.append(title, ...quickButtons);
    quick.hidden = false;
  }
  const atEnd = () => list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
  function setUnread(n) {
    unread = n;
    badge.hidden = !n;
    badge.textContent = n ? String(n) : '';
  }
  function reset() {
    session = first = last = undefined;
    newest = 0;
    setUnread(0);
    list.replaceChildren();
    older.hidden = true;
    input.value = status.textContent = '';
  }
  function clear() {
    generation++;
    authorized = connected = sending = loading = false;
    reset();
    toggle.hidden = panel.hidden = true;
    toggle.setAttribute('aria-expanded','false');
  }
  function row(message) {
    const line = document.createElement('p');
    const name = document.createElement('strong');
    name.textContent = message.name;
    line.append(name, document.createTextNode('  ' + message.text));
    return line;
  }
  function append(message, initial = false) {
    if (message.id <= last) return;
    const visible = !panel.hidden && !panel.closest('main').classList.contains('hidden') && !document.hidden;
    const stick = visible && atEnd();
    first ??= message.id;
    last = message.id;
    list.append(row(message));
    if (stick || (initial && visible)) list.scrollTop = list.scrollHeight;
    if (!stick && !initial && message.playerId !== state.youId) setUnread(unread + 1);
  }
  function history(backward = false) {
    if (!authorized || !socket.connected || (!backward && loading)) return;
    if (!backward) loading = true;
    const version = generation;
    const query = backward ? { session, before:first } : { session, after:last };
    if (backward) older.disabled = true;
    socket.timeout(8000).emit('chat:history', query, (err, page) => {
      if (version !== generation) return;
      if (!backward) loading = false;
      else older.disabled = false;
      if (err) {
        status.textContent = 'History unavailable. Reopen chat to retry.';
        return;
      }
      if (page.error) return clear();
      const initial = page.session !== session;
      if (initial) {
        if (session) reset();
        session = page.session;
      }
      if (backward && !initial) {
        const height = list.scrollHeight, top = list.scrollTop;
        const rows = page.messages.filter(m => m.id < first);
        list.prepend(...rows.map(row));
        first = rows[0]?.id ?? first;
        list.scrollTop = top + list.scrollHeight - height;
      } else {
        for (const message of page.messages) append(message, initial);
        last ??= 0;
        if (last < Math.max(page.total, newest)) history();
      }
      older.hidden = !(first > 1);
      connected = true;
      setBlocked(sending);
    });
  }

  socket.on('chat:message', message => {
    if (!authorized || !session) return; // initial history covers messages before its reply
    if (message.session !== session) return history();
    newest = Math.max(newest, message.id);
    if (message.id > last + 1) return history();
    append(message);
  });
  socket.on('disconnect', () => {
    generation++;
    connected = sending = loading = false;
    older.disabled = false;
    setBlocked(true);
    status.textContent = 'Offline. Messages won’t send until you reconnect.';
  });
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      document.getElementById('log')?.classList?.add('hidden');
      document.getElementById('logToggle')?.setAttribute('aria-expanded', 'false');
    }
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (typeof syncDrawer === 'function') syncDrawer();
    if (!panel.hidden) {
      if (!connected) history();
      list.scrollTop = list.scrollHeight;
      setUnread(0);
      panel.scrollIntoView({block:'nearest'});
    }
  };
  list.onscroll = () => { if (!panel.hidden && atEnd()) setUnread(0); };
  older.onclick = () => history(true);
  // Quick lines share the typed message path but leave the draft alone.
  function deliver(text, typed = false) {
    if (sending || !connected || !socket.connected) return;
    const version = generation;
    sending = true;
    setBlocked(true);
    status.textContent = '';
    socket.volatile.timeout(8000).emit('chat:send', {text}, (err, result) => {
      if (version !== generation) return;
      sending = false;
      setBlocked(!connected);
      if (err) status.textContent = 'Delivery unconfirmed. Check chat before resending.';
      else if (result.error) status.textContent = result.error;
      else if (typed && input.value === text) input.value = '';
    });
  }
  byId('chatForm').onsubmit = event => {
    event.preventDefault();
    deliver(input.value, true);
  };
  return { clear, setQuickChat, update(s) {
    if (s.ended || s.players.find(p => p.id === s.youId)?.leaving) return clear();
    if (authorized && connected) return;
    authorized = true;
    toggle.hidden = false;
    status.textContent = '';
    setBlocked(true);
    history();
  }};
}
