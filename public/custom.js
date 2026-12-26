'use strict';

/* Renders optional private customization fetched over an authorized Socket.IO seat.
 * No private strings, filenames, choices, or bytes are persisted in browser storage. */
const TAUNT_MS = 3000;
const MAX_CONCURRENT_MEDIA = 4;
const MEDIA_ACK_TIMEOUT_MS = 10_000;

let activeConfig = null;
let customState = { theme: 'classic', avatars: {} };
let customGeneration = 0;
let configRequestSeq = 0;
let configAttempted = false;
let activeTableKey = null;
let tauntMuted = false;
let tauntBubblesHidden = false;
let customSocket = null;
let customChatHook = null;
let galleryThumbsLoadedSig = null;

const mediaQueue = []; // { active, run, cancel }
const activeTransfers = new Set(); // { gen, timer, cancel }
const mediaUrls = new Map(); // opaque mediaId -> objectURL
const pendingMedia = new Map(); // opaque mediaId -> Promise<string|null>
const mediaBuffers = new Map(); // opaque soundId -> Promise<ArrayBuffer|null>
const activeAudioSources = new Set(); // currently playing AudioBufferSourceNodes
const trackedConfirmDialogs = new Set(); // { dialog, action }
const trackedRestoreNodes = new Set(); // { node, stockText }
const stockTextCache = new Map(); // key -> original stock wording
const bubbles = new Map(); // player id -> { el, timer }

function registerConfirmDialog(dialog, action) {
  if (!activeConfig || !dialog) return () => {};
  const entry = { dialog, action };
  trackedConfirmDialogs.add(entry);
  return () => { trackedConfirmDialogs.delete(entry); };
}

function registerRestoreNode(node, stockText) {
  if (!activeConfig || !node) return () => {};
  const entry = { node, stockText };
  trackedRestoreNodes.add(entry);
  return () => { trackedRestoreNodes.delete(entry); };
}

function clearCustomDialogs() {
  for (const entry of [...trackedConfirmDialogs]) {
    trackedConfirmDialogs.delete(entry);
    if (entry.action) entry.action.onclick = null;
    try { entry.dialog.close?.(); } catch {}
    try { entry.dialog.remove?.(); } catch {}
  }
  for (const entry of [...trackedRestoreNodes]) {
    trackedRestoreNodes.delete(entry);
    if (entry.node) entry.node.textContent = entry.stockText;
  }
}

function customConfig() {
  return activeConfig || {};
}
function isCustomActive() {
  return Boolean(activeConfig);
}
function customItem(kind, id) {
  return (customConfig()[kind] || []).find(item => item.id === id);
}
function customBrand(key, fallback) {
  return customConfig().branding?.[key] || fallback;
}
function customLabel(key, fallback) {
  return customConfig().labels?.[key] || fallback;
}
function interpolate(template, vars) {
  if (!vars) return template;
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}
function formatCustom(key, fallback, vars) {
  const template = customLabel(key, fallback);
  return template != null ? interpolate(template, vars) : template;
}
function customHandName(info, fallback) {
  if (info && info.key) {
    const template = customConfig().handNames?.[info.key];
    if (template) return interpolate(template, info.vars);
  }
  return fallback || '';
}

function getButtonText(el) {
  if (!el) return '';
  const span = el.querySelector?.('span');
  if (span && el.querySelector?.('small')) return span.textContent;
  return el.textContent;
}
function setButtonText(el, text) {
  if (!el || text == null) return;
  const span = el.querySelector?.('span');
  if (span && el.querySelector?.('small')) span.textContent = text;
  else el.textContent = text;
}

const STATIC_BUTTON_LABELS = {
  foldBtn: 'fold',
  checkCallBtn: 'check',
  raiseToggle: 'raise',
  confirmRaise: 'raiseTo',
  minRaiseBtn: 'min',
  halfPotBtn: 'halfPot',
  potBtn: 'pot',
  allInBtn: 'allIn',
  sitoutBtn: 'sitOut',
  revealBtn: 'reveal',
  rebuyBtn: 'rebuy',
  tauntToggle: 'taunts',
  startBtn: 'startHand',
  inviteBtn: 'invite',
  adminToggle: 'admin',
  drawerActBtn: 'act',
  tabChatBtn: 'chat',
  tabLogBtn: 'actionLog',
  logToggle: 'actionLog',
  pauseBtn: 'pause',
  endBtn: 'endGame',
  adminBackTop: 'backToGame',
  adminBackBottom: 'backToGame',
  chatSend: 'send',
  chatOlder: 'loadOlder',
  newTable: 'returnToLobby',
  copyInvite: 'copyInvite',
  copyCode: 'copyCode',
  shareInvite: 'share',
};

const STATIC_TEXT_LABELS = {
  tauntTitle: 'taunts',
  themeHeading: 'themeSection',
  themeLabelText: 'themeLabel',
  avatarPickerHeading: 'avatarPickerLabel',
  rebuyDialogLabel: 'rebuyDialogLabel',
  rebuyConfirmBtn: 'rebuyConfirm',
  rebuyCancelBtn: 'cancel',
  tauntClose: 'close',
};

function cacheStock(key, value) {
  if (!stockTextCache.has(key)) stockTextCache.set(key, value);
  return stockTextCache.get(key);
}

function applyLabels() {
  for (const [id, key] of Object.entries(STATIC_BUTTON_LABELS)) {
    const el = document.getElementById(id);
    if (!el) continue;
    const stock = cacheStock('btn:' + id, getButtonText(el));
    const custom = customLabel(key);
    setButtonText(el, custom || stock);
  }

  const chatToggle = document.getElementById('chatToggle');
  if (chatToggle && chatToggle.firstChild?.nodeType === 3) {
    const stock = cacheStock('chatToggleText', chatToggle.firstChild.textContent);
    const custom = customLabel('chat');
    chatToggle.firstChild.textContent = custom ? custom + ' ' : stock;
  }

  for (const [id, key] of Object.entries(STATIC_TEXT_LABELS)) {
    const node = document.getElementById(id);
    if (!node) continue;
    if (id === 'tauntClose') {
      const stockAria = cacheStock('aria:' + id, node.getAttribute?.('aria-label') || 'Close');
      node.setAttribute?.('aria-label', customLabel('close') || stockAria);
      continue;
    }
    const stock = cacheStock('txt:' + id, node.textContent);
    const replacement = key === 'avatarPickerLabel' ? customBrand(key) : customLabel(key);
    node.textContent = replacement || stock;
  }

  const muteBtn = document.getElementById('tauntMuteBtn');
  if (muteBtn) {
    const stockMute = cacheStock('txt:tauntMuteBtn', muteBtn.textContent || 'Mute reaction sounds');
    muteBtn.setAttribute?.('aria-pressed', String(tauntMuted));
    muteBtn.textContent = tauntMuted
      ? customLabel('unmuteReactions', 'Unmute sounds')
      : customLabel('muteReactions', stockMute);
  }
  const hideBtn = document.getElementById('tauntHideBubblesBtn');
  if (hideBtn) {
    const stockHide = cacheStock('txt:tauntHideBubblesBtn', hideBtn.textContent || 'Hide reaction bubbles');
    hideBtn.setAttribute?.('aria-pressed', String(tauntBubblesHidden));
    hideBtn.textContent = tauntBubblesHidden
      ? customLabel('showBubbles', 'Show bubbles')
      : customLabel('hideBubbles', stockHide);
  }

  const menuTitle = document.querySelector?.('#tableMenu .menu-header strong');
  if (menuTitle) {
    const isHost = document.body.classList?.contains?.('host-body');
    const stock = cacheStock('menuTitle', menuTitle.textContent);
    menuTitle.textContent = customLabel(isHost ? 'hostMenu' : 'tableMenu') || stock;
  }
  const adminHeading = document.querySelector?.('#adminView .admin-header h2');
  if (adminHeading) {
    const stock = cacheStock('adminHeading', adminHeading.textContent);
    adminHeading.textContent = customLabel('adminPanel') || stock;
  }
  const chatInput = document.getElementById('chatInput');
  if (chatInput) {
    const stock = cacheStock('chatPlaceholder', chatInput.placeholder);
    chatInput.placeholder = customLabel('messagePlaceholder') || stock;
  }

  const wordmark = document.querySelector?.('.wordmark-text');
  if (wordmark) {
    const stock = cacheStock('wordmark', wordmark.textContent);
    wordmark.textContent = customBrand('appName') || stock;
  }

  const isHost = document.body.classList?.contains?.('host-body');
  const isPlayer = document.body.classList?.contains?.('player-body');
  if (isHost || isPlayer) {
    const stock = cacheStock('docTitle', document.title);
    document.title = customBrand(isHost ? 'hostTitle' : 'playerTitle') || stock;
  }
}

/* ---------- Ephemeral bounded-concurrency media delivery ---------- */
function stopAllAudio() {
  for (const source of [...activeAudioSources]) {
    try { source.stop(); } catch {}
    try { source.disconnect(); } catch {}
    activeAudioSources.delete(source);
  }
}

function drainMediaQueue() {
  while (mediaQueue.length) {
    const item = mediaQueue.shift();
    item.cancel();
  }
}

function pumpMediaQueue() {
  while (activeTransfers.size < MAX_CONCURRENT_MEDIA && mediaQueue.length) {
    const item = mediaQueue.shift();
    if (!item.active()) {
      item.cancel();
      continue;
    }
    const token = { gen: item.gen, timer: null, cancel: item.cancel };
    activeTransfers.add(token);
    const release = () => {
      if (token.timer) {
        clearTimeout(token.timer);
        token.timer = null;
      }
      if (!activeTransfers.delete(token)) return false;
      pumpMediaQueue();
      return true;
    };
    token.timer = setTimeout(() => {
      token.timer = null;
      if (!activeTransfers.delete(token)) return;
      token.cancel();
      pumpMediaQueue();
    }, MEDIA_ACK_TIMEOUT_MS);
    item.run(release);
  }
}

function enqueueMedia(gen, work, cancel) {
  mediaQueue.push({
    gen,
    active: () => gen === customGeneration && Boolean(activeConfig) && Boolean(customSocket?.connected),
    run: work,
    cancel,
  });
  pumpMediaQueue();
}

function revokeAllMedia() {
  drainMediaQueue();
  for (const token of [...activeTransfers]) {
    if (token.timer) {
      clearTimeout(token.timer);
      token.timer = null;
    }
    activeTransfers.delete(token);
    token.cancel();
  }
  stopAllAudio();
  for (const url of mediaUrls.values()) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  mediaUrls.clear();
  pendingMedia.clear();
  mediaBuffers.clear();
  galleryThumbsLoadedSig = null;
}

function toUint8Array(data) {
  if (!data) return null;
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data.type === 'Buffer' && Array.isArray(data.data)) return new Uint8Array(data.data);
  return null;
}

function fetchMediaUrl(mediaId) {
  if (!mediaId || !activeConfig || !customSocket?.connected) return Promise.resolve(null);
  if (mediaUrls.has(mediaId)) return Promise.resolve(mediaUrls.get(mediaId));
  if (pendingMedia.has(mediaId)) return pendingMedia.get(mediaId);
  const gen = customGeneration;
  const promise = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (gen === customGeneration) pendingMedia.delete(mediaId);
      resolve(val);
    };
    enqueueMedia(gen, (release) => {
      let released = false;
      const done = (val) => {
        if (!released) { released = true; release(); }
        finish(val);
      };
      if (gen !== customGeneration || !activeConfig || !customSocket?.connected) return done(null);
      try {
        customSocket.emit('custom:media', { id: mediaId }, (res) => {
          if (gen !== customGeneration || !activeConfig || !res?.ok) return done(null);
          const bytes = toUint8Array(res.data);
          if (!bytes || !res.mime) return done(null);
          const blob = new Blob([bytes], { type: res.mime });
          const url = URL.createObjectURL(blob);
          if (gen !== customGeneration || !activeConfig) {
            try { URL.revokeObjectURL(url); } catch {}
            return done(null);
          }
          mediaUrls.set(mediaId, url);
          done(url);
        });
      } catch {
        done(null);
      }
    }, () => finish(null));
  });
  pendingMedia.set(mediaId, promise);
  return promise;
}

function fetchAudioBuffer(mediaId) {
  if (!mediaId || !activeConfig || !customSocket?.connected) return Promise.resolve(null);
  if (mediaBuffers.has(mediaId)) return mediaBuffers.get(mediaId);
  const gen = customGeneration;
  const promise = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (!val && gen === customGeneration) mediaBuffers.delete(mediaId);
      resolve(val);
    };
    enqueueMedia(gen, (release) => {
      let released = false;
      const done = (val) => {
        if (!released) { released = true; release(); }
        finish(val);
      };
      if (gen !== customGeneration || !activeConfig || !customSocket?.connected) return done(null);
      try {
        customSocket.emit('custom:media', { id: mediaId }, (res) => {
          if (gen !== customGeneration || !activeConfig || !res?.ok) return done(null);
          const bytes = toUint8Array(res.data);
          if (!bytes) return done(null);
          done(bytes.slice().buffer);
        });
      } catch {
        done(null);
      }
    }, () => finish(null));
  });
  mediaBuffers.set(mediaId, promise);
  return promise;
}

/* ---------- Avatars (post-seat only, lazy gallery in menu) ---------- */
function avatarIdFor(playerId) {
  return customState.avatars?.[playerId] || null;
}

function mountAvatarImg(el, src, initial, avatarId) {
  const img = document.createElement('img');
  img.alt = '';
  if (avatarId) img.dataset.avatarId = avatarId;
  img.onerror = () => {
    el.classList.remove('has-image');
    el.textContent = initial;
  };
  img.src = src;
  el.classList.add('has-image');
  el.textContent = '';
  el.append(img);
}

function applyAvatar(el, playerId) {
  if (!el || !activeConfig) return;
  const avatarId = avatarIdFor(playerId);
  const item = customItem('avatars', avatarId);
  if (!item?.imageId) return;
  const initial = el.textContent;
  const cached = mediaUrls.get(item.imageId);
  if (cached) return mountAvatarImg(el, cached, initial, null);
  const gen = customGeneration;
  fetchMediaUrl(item.imageId).then((src) => {
    if (!src || gen !== customGeneration || !activeConfig) return;
    if (avatarIdFor(playerId) !== avatarId) return;
    mountAvatarImg(el, src, initial, null);
  });
}

// Mobile hero avatar shown inside .your-hand when a custom image avatar is selected.
function renderMyAvatar(me) {
  const el = document.getElementById('myAvatar');
  if (!el) return;
  const avatarId = activeConfig && me ? avatarIdFor(me.id) : null;
  const item = customItem('avatars', avatarId);
  if (!item?.imageId) {
    el.classList.remove('has-image');
    el.replaceChildren?.();
    el.textContent = '';
    el.hidden = true;
    return;
  }
  const existing = el.firstChild;
  if (existing && existing.dataset?.avatarId === avatarId) {
    el.hidden = false;
    return;
  }
  const cached = mediaUrls.get(item.imageId);
  if (cached) {
    el.hidden = false;
    return mountAvatarImg(el, cached, '', avatarId);
  }
  const gen = customGeneration;
  fetchMediaUrl(item.imageId).then((src) => {
    if (!src || gen !== customGeneration || !activeConfig) return;
    if (!me || avatarIdFor(me.id) !== avatarId) return;
    el.hidden = false;
    mountAvatarImg(el, src, '', avatarId);
  });
}

function loadAvatarGalleryThumbnails() {
  const section = document.getElementById('avatarPickerInTable');
  const grid = document.getElementById('avatarChoices');
  const menuDialog = document.getElementById('tableMenu');
  if (!activeConfig || !section || section.hidden || !grid || (menuDialog && !menuDialog.open)) return;
  const sig = grid.dataset.sig;
  if (!sig || galleryThumbsLoadedSig === sig) return;
  galleryThumbsLoadedSig = sig;
  const avatars = customConfig().avatars || [];
  const gen = customGeneration;
  for (const button of grid.children) {
    const avatarId = button.dataset?.avatarChoiceId;
    if (!avatarId) continue;
    const avatar = avatars.find(a => a.id === avatarId);
    if (!avatar?.imageId) continue;
    const cached = mediaUrls.get(avatar.imageId);
    const applyThumb = (src) => {
      if (!src || gen !== customGeneration || !activeConfig || grid.dataset.sig !== sig) return;
      const img = document.createElement('img');
      img.alt = '';
      img.onerror = () => (button.textContent = button.title);
      img.src = src;
      button.textContent = '';
      button.append(img);
    };
    if (cached) applyThumb(cached);
    else fetchMediaUrl(avatar.imageId).then(applyThumb);
  }
}

function renderInTableAvatarPicker(s) {
  const section = document.getElementById('avatarPickerInTable');
  const grid = document.getElementById('avatarChoices');
  const heading = document.getElementById('avatarPickerHeading');
  if (!section || !grid) return;
  const avatars = customConfig().avatars || [];
  if (!activeConfig || !avatars.length || !s || s.ended) {
    section.hidden = true;
    delete grid.dataset.sig;
    grid.replaceChildren();
    galleryThumbsLoadedSig = null;
    return;
  }
  section.hidden = false;
  const headingText = customBrand('avatarPickerLabel', 'Profile picture');
  if (heading) heading.textContent = headingText;
  const noneLabel = customLabel('noAvatar', 'None');
  const sig = avatars.map(a => a.id + ':' + (a.imageId || '') + ':' + (a.label || '')).join('|') +
    '|' + noneLabel + '|' + headingText;
  const selected = avatarIdFor(s.youId);

  // Only rebuild gallery DOM when the configured list or labels actually change.
  if (grid.dataset.sig !== sig) {
    grid.replaceChildren();
    galleryThumbsLoadedSig = null;
    const noneBtn = document.createElement('button');
    noneBtn.type = 'button';
    noneBtn.className = 'avatar-choice avatar-none';
    noneBtn.textContent = noneLabel;
    noneBtn.dataset.avatarChoiceId = '';
    noneBtn.onclick = () => customSocket?.connected && customSocket.emit('custom:setAvatar', { id: null });
    grid.append(noneBtn);

    for (const avatar of avatars) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'avatar-choice';
      button.title = avatar.label || avatar.id;
      button.setAttribute('aria-label', button.title);
      button.dataset.avatarChoiceId = avatar.id;
      button.textContent = Array.from(button.title)[0]?.toUpperCase() || '?';
      button.onclick = () => {
        if (!customSocket?.connected || !activeConfig) return;
        const myId = typeof state !== 'undefined' && state ? state.youId : s.youId;
        const next = avatarIdFor(myId) === avatar.id ? null : avatar.id;
        customSocket.emit('custom:setAvatar', { id: next });
      };
      grid.append(button);
    }
    grid.dataset.sig = sig;
  }

  for (const button of grid.children) {
    const choiceId = button.dataset?.avatarChoiceId;
    if (choiceId === undefined) continue;
    button.setAttribute('aria-pressed', String(choiceId ? choiceId === selected : !selected));
  }

  if (document.getElementById('tableMenu')?.open) {
    loadAvatarGalleryThumbnails();
  }
}

/* ---------- Backgrounds ---------- */
function clearBackgrounds() {
  for (const el of [document.body, document.querySelector?.('.felt')]) {
    if (!el) continue;
    el.style.backgroundImage = '';
    el.style.backgroundSize = '';
    el.style.backgroundPosition = '';
    if (el === document.body) el.style.backgroundAttachment = '';
  }
}

function applyTheme(id) {
  if (!activeConfig) return clearBackgrounds();
  const theme = customItem('backgrounds', id);
  const gen = customGeneration;
  const targets = [
    [document.body, theme?.pageId],
    [document.querySelector?.('.felt'), theme?.feltId],
  ];
  for (const [el, mediaId] of targets) {
    if (!el) continue;
    if (!mediaId) {
      el.style.backgroundImage = '';
      el.style.backgroundSize = '';
      el.style.backgroundPosition = '';
      if (el === document.body) el.style.backgroundAttachment = '';
      continue;
    }
    const paintBg = (src) => {
      if (!src || gen !== customGeneration || !activeConfig) return;
      if (customState.theme !== id) return;
      el.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      if (el === document.body) el.style.backgroundAttachment = 'fixed';
    };
    const cached = mediaUrls.get(mediaId);
    if (cached) paintBg(cached);
    else fetchMediaUrl(mediaId).then(paintBg);
  }
}

function renderThemePicker(s) {
  const section = document.getElementById('themeSection');
  const select = document.getElementById('themeSelect');
  if (!section || !select) return;
  const backgrounds = customConfig().backgrounds || [];
  const show = Boolean(activeConfig && s && s.isHost && !s.ended && backgrounds.length >= 2);
  section.hidden = !show;
  if (!show) {
    if (!activeConfig) {
      select.replaceChildren();
      delete select.dataset.sig;
      select.value = '';
      select.onchange = null;
    }
    return;
  }
  const sig = backgrounds.map(b => b.id + ':' + (b.label || b.id)).join('|');
  if (select.dataset.sig !== sig) {
    select.replaceChildren();
    for (const theme of backgrounds) {
      const option = document.createElement('option');
      option.value = theme.id;
      option.textContent = theme.label || theme.id;
      select.append(option);
    }
    select.dataset.sig = sig;
    select.onchange = () => {
      if (customSocket?.connected && activeConfig) {
        customSocket.emit('admin:theme', { id: select.value });
      }
    };
  }
  if (document.activeElement !== select) {
    select.value = customItem('backgrounds', customState.theme) ? customState.theme : backgrounds[0].id;
  }
}

/* ---------- Floating Taunts / Reactions ---------- */
function positionTauntPanel() {
  const panel = document.getElementById('tauntPanel');
  const toggle = document.getElementById('tauntToggle');
  if (!panel || panel.hidden || !toggle?.getBoundingClientRect) return;
  const rect = toggle.getBoundingClientRect();
  const bottom = Math.max(12, Math.round((window.innerHeight || 0) - rect.top + 8));
  panel.style.bottom = bottom + 'px';
}

function showTauntPanel(open) {
  const panel = document.getElementById('tauntPanel');
  const toggle = document.getElementById('tauntToggle');
  if (!panel || !toggle) return;
  panel.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  if (open) positionTauntPanel();
  else panel.style.bottom = '';
}

function removeBubble(playerId) {
  const bubble = bubbles.get(playerId);
  if (!bubble) return;
  clearTimeout(bubble.timer);
  bubble.el.remove();
  bubbles.delete(playerId);
}

function clearAllBubbles() {
  for (const playerId of [...bubbles.keys()]) removeBubble(playerId);
}

function placeBubble(playerId) {
  const entry = bubbles.get(playerId);
  if (!entry) return;
  const { el } = entry;
  const tableEl = document.getElementById('table');
  const seat = tableEl && [...tableEl.children].find(s => s.dataset.player === playerId);
  if (!seat) return removeBubble(playerId);
  const board = el.parentNode;
  const half = el.offsetWidth / 2;
  const isMine = seat.classList?.contains?.('mine');
  const upper = seat.offsetTop < board.clientHeight / 2;
  el.style.left = Math.min(Math.max(seat.offsetLeft, half), board.clientWidth - half) + 'px';
  const offset = isMine ? 18 : upper ? -25 : 25;
  el.style.top = (isMine ? board.clientHeight - offset : seat.offsetTop + offset) + 'px';
  el.style.transform = 'translate(-50%,' + (upper && !isMine ? '0' : '-100%') + ')';
}

function placeBubbles() {
  for (const playerId of [...bubbles.keys()]) placeBubble(playerId);
}

function showTaunt(playerId, taunt) {
  if (tauntBubblesHidden || !activeConfig) return;
  removeBubble(playerId);
  const board = document.querySelector?.('.board');
  if (!board) return;
  const el = document.createElement('div');
  el.className = 'taunt-bubble';
  el.setAttribute('role', 'status');
  const gen = customGeneration;
  if (taunt.imageId) {
    const mountImg = (src) => {
      if (!src || gen !== customGeneration || !activeConfig || bubbles.get(playerId)?.el !== el) return;
      const img = document.createElement('img');
      img.alt = '';
      img.onload = () => bubbles.get(playerId)?.el === el && placeBubble(playerId);
      img.onerror = () => img.remove();
      img.src = src;
      el.prepend(img);
      placeBubble(playerId);
    };
    const cached = mediaUrls.get(taunt.imageId);
    if (cached) mountImg(cached);
    else fetchMediaUrl(taunt.imageId).then(mountImg);
  }
  const text = document.createElement('span');
  text.textContent = taunt.text || (taunt.imageId ? '' : taunt.label || taunt.id);
  el.append(text);
  board.append(el);
  bubbles.set(playerId, { el, timer: setTimeout(() => removeBubble(playerId), TAUNT_MS) });
  placeBubble(playerId);
}

async function playTauntSound(soundId) {
  if (!soundId || tauntMuted || !activeConfig || !soundEnabled || audioContext?.state !== 'running') return;
  const gen = customGeneration;
  try {
    const raw = await fetchAudioBuffer(soundId);
    if (!raw || gen !== customGeneration || !activeConfig || tauntMuted || !soundEnabled || audioContext?.state !== 'running') return;
    const buffer = await audioContext.decodeAudioData(raw.slice(0));
    // Re-check after async decode so revocation or mute cancels delayed playback.
    if (gen !== customGeneration || !activeConfig || tauntMuted || !soundEnabled || audioContext?.state !== 'running') return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    activeAudioSources.add(source);
    source.onended = () => {
      activeAudioSources.delete(source);
      try { source.disconnect(); } catch {}
    };
    source.connect(audioContext.destination);
    source.start();
  } catch {
    // Missing or unreadable sound leaves the reaction silent.
  }
}

function updateTauntPrefs() {
  const muteBtn = document.getElementById('tauntMuteBtn');
  if (muteBtn) {
    const stockMute = cacheStock('txt:tauntMuteBtn', 'Mute reaction sounds');
    muteBtn.setAttribute('aria-pressed', String(tauntMuted));
    muteBtn.textContent = tauntMuted
      ? customLabel('unmuteReactions', 'Unmute sounds')
      : customLabel('muteReactions', stockMute);
  }
  const hideBtn = document.getElementById('tauntHideBubblesBtn');
  if (hideBtn) {
    const stockHide = cacheStock('txt:tauntHideBubblesBtn', 'Hide reaction bubbles');
    hideBtn.setAttribute('aria-pressed', String(tauntBubblesHidden));
    hideBtn.textContent = tauntBubblesHidden
      ? customLabel('showBubbles', 'Show bubbles')
      : customLabel('hideBubbles', stockHide);
  }
}

function rebuildTauntButtons() {
  const list = document.getElementById('tauntButtons');
  const prefs = document.getElementById('tauntPrefs');
  if (!list) return;
  list.replaceChildren();
  const taunts = customConfig().taunts || [];
  if (!activeConfig || !taunts.length) {
    if (prefs) prefs.hidden = true;
    showTauntPanel(false);
    return;
  }
  if (prefs) prefs.hidden = false;
  updateTauntPrefs();
  for (const taunt of taunts) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn tiny';
    button.textContent = taunt.label || taunt.text || taunt.id;
    button.onclick = () => {
      if (!customSocket?.connected || !activeConfig) return;
      customSocket.emit('table:taunt', { id: taunt.id });
      showTauntPanel(false);
    };
    list.append(button);
  }
}

/* ---------- Dynamic chrome restore ---------- */
function syncDynamicChrome(s) {
  if (!s) return;
  const me = s.players?.find(p => p.id === s.youId);
  const pauseBtn = document.getElementById('pauseBtn');
  if (pauseBtn) {
    pauseBtn.disabled = Boolean(s.ended);
    pauseBtn.textContent = s.paused ? customLabel('resume', 'Resume') : customLabel('pause', 'Pause');
  }
  const adminToggle = document.getElementById('adminToggle');
  if (adminToggle) {
    const showAdmin = !document.getElementById('adminView')?.classList?.contains?.('hidden');
    adminToggle.textContent = showAdmin ? customLabel('game', 'Game') : customLabel('admin', 'Admin');
  }
  const soundBtn = document.getElementById('soundBtn');
  if (soundBtn && typeof soundEnabled === 'boolean') {
    soundBtn.setAttribute?.('aria-pressed', String(soundEnabled));
    soundBtn.textContent = soundEnabled
      ? customLabel('soundOn', 'Sound on')
      : customLabel('soundOff', 'Sound off');
  }
  const sitBtn = document.getElementById('sitoutBtn');
  if (sitBtn && me) {
    sitBtn.disabled = Boolean(s.paused || s.ended);
    sitBtn.textContent = me.sittingOut ? customLabel('sitBack', 'Return') : customLabel('sitOut', 'Sit Out');
  }
  const pmRows = document.querySelectorAll?.('#playerMgmt .pm-row button[data-sit-out]');
  if (pmRows) {
    for (const btn of pmRows) {
      btn.textContent = btn.dataset.sitOut === 'true'
        ? customLabel('bringIn', 'Bring In')
        : customLabel('sitOut', 'Sit Out');
    }
  }
  if (s.isHost && typeof updateHostControls === 'function') {
    updateHostControls(s);
  }
}

/* ---------- Activation, State Updates & Revocation ---------- */
function clearCustom(options = {}) {
  customGeneration++;
  configRequestSeq++;
  if (!options.keepFetched) configAttempted = false;
  activeConfig = null;
  customState = { theme: 'classic', avatars: {} };
  tauntMuted = false;
  tauntBubblesHidden = false;
  revokeAllMedia();
  clearAllBubbles();
  clearBackgrounds();
  clearCustomDialogs();
  document.body.classList?.remove?.('custom-enabled');
  applyLabels();
  rebuildTauntButtons();
  const toggle = document.getElementById('tauntToggle');
  if (toggle) {
    toggle.hidden = true;
    toggle.setAttribute?.('aria-expanded', 'false');
  }
  const section = document.getElementById('themeSection');
  if (section) section.hidden = true;
  const select = document.getElementById('themeSelect');
  if (select) {
    select.replaceChildren();
    delete select.dataset.sig;
    select.value = '';
    select.onchange = null;
  }
  const picker = document.getElementById('avatarPickerInTable');
  if (picker) picker.hidden = true;
  const choices = document.getElementById('avatarChoices');
  if (choices) {
    choices.replaceChildren();
    delete choices.dataset.sig;
  }
  const myAvatar = document.getElementById('myAvatar');
  if (myAvatar) {
    myAvatar.classList.remove('has-image');
    myAvatar.replaceChildren?.();
    myAvatar.textContent = '';
    myAvatar.hidden = true;
  }
  customChatHook?.setQuickChat?.([], '');
  if (!options.skipRender && typeof state !== 'undefined' && state) {
    if (typeof renderGameArea === 'function') {
      const me = renderGameArea(state);
      if (typeof wireActionControls === 'function') wireActionControls(state, me);
    }
    syncDynamicChrome(state);
  }
}

function applyAuthorizedBundle(config, nextState) {
  customGeneration++;
  revokeAllMedia();
  activeConfig = config || {};
  customState = nextState || { theme: 'classic', avatars: {} };
  document.body.classList?.add?.('custom-enabled');
  applyLabels();
  rebuildTauntButtons();
  customChatHook?.setQuickChat?.(customConfig().quickChat || [], customLabel('quickChat', 'Quick chat'));
  if (typeof state !== 'undefined' && state) {
    if (state.roomCode) activeTableKey = state.roomCode;
    configAttempted = true;
    if (typeof renderGameArea === 'function') {
      const me = renderGameArea(state);
      if (typeof wireActionControls === 'function') wireActionControls(state, me);
    }
    updateCustom(state);
    syncDynamicChrome(state);
  }
}

function requestCustomConfig(force = false) {
  if (!customSocket?.connected) return;
  if (!force && configAttempted) return;
  configAttempted = true;
  const reqId = ++configRequestSeq;
  const gen = customGeneration;
  customSocket.emit('custom:config', {}, (res) => {
    if (reqId !== configRequestSeq || gen !== customGeneration) return;
    if (!res?.ok || !res.enabled) {
      if (activeConfig) clearCustom({ keepFetched: true });
      return;
    }
    applyAuthorizedBundle(res.config, res.state);
  });
}

function bindTaunts(socket, chatHook) {
  customSocket = socket;
  customChatHook = chatHook || null;
  const toggle = document.getElementById('tauntToggle');
  const panel = document.getElementById('tauntPanel');
  const close = document.getElementById('tauntClose');
  const muteBtn = document.getElementById('tauntMuteBtn');
  const hideBtn = document.getElementById('tauntHideBubblesBtn');

  if (close) close.onclick = () => showTauntPanel(false);
  if (toggle && panel) {
    toggle.onclick = () => showTauntPanel(panel.hidden);
    document.addEventListener?.('click', (event) => {
      if (panel.hidden) return;
      if (panel.contains?.(event.target) || toggle.contains?.(event.target)) return;
      showTauntPanel(false);
    });
    document.addEventListener?.('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) showTauntPanel(false);
    });
  }
  if (muteBtn) {
    muteBtn.onclick = () => {
      tauntMuted = !tauntMuted;
      if (tauntMuted) stopAllAudio();
      updateTauntPrefs();
    };
  }
  if (hideBtn) {
    hideBtn.onclick = () => {
      tauntBubblesHidden = !tauntBubblesHidden;
      if (tauntBubblesHidden) clearAllBubbles();
      updateTauntPrefs();
    };
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', () => {
      positionTauntPanel();
      placeBubbles();
    });
  }

  socket.on('custom:ready', () => requestCustomConfig(true));
  socket.on('custom:revoked', () => clearCustom({ keepFetched: true }));
  socket.on('custom:state', (nextState) => {
    if (!activeConfig || !nextState?.enabled) return;
    customState = { theme: nextState.theme || 'classic', avatars: nextState.avatars || {} };
    if (typeof state !== 'undefined' && state) {
      updateCustom(state);
      if (typeof renderSeats === 'function') {
        const winSet = new Set(
          state.stage === 'showdown' && state.showdownResult?.winners
            ? state.showdownResult.winners.flatMap(w => w.winningCards || [])
            : []
        );
        renderSeats(state, winSet);
      }
      const me = state.players?.find(p => p.id === state.youId);
      renderMyAvatar(me);
    }
  });
  socket.on('disconnect', () => clearCustom({ keepFetched: false }));
  socket.on('table:taunt', ({ playerId, id }) => {
    if (!activeConfig) return;
    const taunt = customItem('taunts', id);
    if (!taunt) return;
    showTaunt(playerId, taunt);
    playTauntSound(taunt.soundId);
  });
}

// Called right before onState(s) so table replacement or end never paints one frame of stale custom UI.
function prepareCustomForState(s) {
  if (!s || s.ended || s.players?.find(p => p.id === s.youId)?.leaving) {
    activeTableKey = null;
    if (activeConfig) clearCustom({ keepFetched: true, skipRender: true });
    else configAttempted = false;
    return;
  }
  if (activeTableKey !== null && activeTableKey !== s.roomCode) {
    clearCustom({ keepFetched: false, skipRender: true });
  }
}

// Called after each table render.
function updateCustom(s) {
  if (!s || s.ended || s.players?.find(p => p.id === s.youId)?.leaving) {
    activeTableKey = null;
    const section = document.getElementById('themeSection');
    if (section) section.hidden = true;
    const picker = document.getElementById('avatarPickerInTable');
    if (picker) picker.hidden = true;
    const toggle = document.getElementById('tauntToggle');
    if (toggle) toggle.hidden = true;
    return;
  }
  if (activeTableKey !== s.roomCode) {
    activeTableKey = s.roomCode;
    requestCustomConfig(true);
    return;
  }
  if (!activeConfig) {
    if (!configAttempted) requestCustomConfig(false);
    return;
  }
  applyTheme(customState.theme);
  renderThemePicker(s);
  renderInTableAvatarPicker(s);
  const toggle = document.getElementById('tauntToggle');
  if (toggle) {
    toggle.hidden = !(customConfig().taunts?.length);
    if (toggle.hidden) showTauntPanel(false);
  }
  placeBubbles();
}
