import { startLocalStream, stopLocalStream } from './media.js';
import { createCallSession } from './call-session.js';
import {
  saveToken,
  loadToken,
  clearToken,
  parseUserFromToken,
  validateCredentials,
  submitAuth,
} from './auth.js';
import { byId as $, showScreen, openDialog, showError, renderUsers, applyAvatarElement } from './ui.js';
import {
  unlockSound,
  setWaitingSound,
  playIncomingSound,
  playConnectSound,
  playCallStartSound,
  playHangupSound,
  playMessageSound,
  startMicMeter,
  stopMicMeter,
} from './sound.js';

// ?api / window.API_BASE нужны для HTTPS-демо, где /api проксируется с того же адреса.
const apiBase = (
  new URLSearchParams(location.search).get('api') ||
  window.API_BASE ||
  document.querySelector('meta[name=api-base]').content ||
  location.protocol + '//' + location.hostname + ':5000'
).replace(/\/$/, '');
let user = null;
let session = null;
let connected = false;
let contacts = new Map();
let selectedId = null;
let readyId = null;
let inCall = false;
let pairState = 'idle';
let incoming = new Set();
let fetchVersion = 0;
let loading = false;
let profile = {},
  draft = {};
let mediaStream = null;
let demo = null;
document.addEventListener('click', unlockSound, { capture: true, once: true });
document.addEventListener('keydown', unlockSound, { capture: true, once: true });
let authMode = 'login';
let authVersion = 0;
let photoVersion = 0;

function showAuth(mode) {
  setMode(mode);
  openDialog('authDialog');
  $('authUsername').focus();
}
function setMode(mode) {
  authVersion++;
  authMode = mode;
  const register = mode === 'register';
  $('authTitle').textContent = register ? 'Создать аккаунт' : 'Вход в кабинет';
  $('authSubtitle').textContent = register
    ? 'Придумайте логин и пароль для звонков.'
    : 'Введите свой логин и пароль.';
  $('loginHint').textContent = register ? 'От 3 до 30 символов' : '';
  $('authPassword').autocomplete = register ? 'new-password' : 'current-password';
  $('authPassword').type = 'password';
  $('authPassword').value = $('authPasswordConfirm').value = '';
  $('authPassword').placeholder = register ? 'От 4 символов' : '';
  $('togglePasswordBtn').setAttribute('aria-pressed', 'false');
  $('togglePasswordBtn').setAttribute('aria-label', 'Показать пароль');
  $('confirmField').hidden = !register;
  $('authFeedback').textContent = '';
  $('authFeedback').classList.remove('success');
  $('authSubmitBtn').disabled = false;
  $('authSubmitBtn').querySelector('span').textContent = register ? 'Создать аккаунт' : 'Войти';
  document
    .querySelectorAll('[data-tab]')
    .forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.tab === mode)));
}
document.querySelectorAll('[data-auth]').forEach((btn) => (btn.onclick = () => showAuth(btn.dataset.auth)));
document.querySelectorAll('[data-tab]').forEach((btn) => (btn.onclick = () => setMode(btn.dataset.tab)));
document
  .querySelectorAll('[data-close]')
  .forEach((btn) => (btn.onclick = () => btn.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((dialog) =>
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  }),
);
$('authDialog').addEventListener('close', () => {
  authVersion++;
  $('authPassword').value = $('authPasswordConfirm').value = '';
});
$('togglePasswordBtn').onclick = () => {
  const show = $('authPassword').type === 'password';
  $('authPassword').type = show ? 'text' : 'password';
  $('togglePasswordBtn').setAttribute('aria-pressed', String(show));
  $('togglePasswordBtn').setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
};
$('authForm').onsubmit = async (event) => {
  event.preventDefault();
  if ($('authSubmitBtn').disabled) return;
  const login = $('authUsername').value.trim(),
    password = $('authPassword').value;
  const error = validateCredentials(login, password, authMode, $('authPasswordConfirm').value);
  if (error) {
    $('authFeedback').textContent = error[1];
    $(error[0]).focus();
    return;
  }
  const version = authVersion;
  $('authSubmitBtn').disabled = true;
  $('authFeedback').textContent = 'Отправляем…';
  try {
    const data = await submitAuth(apiBase, authMode, login, password);
    if (version !== authVersion) return;
    if (authMode === 'register') {
      setMode('login');
      $('authFeedback').textContent = 'Аккаунт создан. Введите пароль для входа.';
      $('authFeedback').classList.add('success');
      $('authPassword').focus();
    } else {
      saveToken(data.token);
      $('authDialog').close();
      startSession(data.user, data.token);
    }
  } catch (err) {
    if (version === authVersion) $('authFeedback').textContent = err.message;
  } finally {
    if (version === authVersion) $('authSubmitBtn').disabled = false;
  }
};
function menu(open) {
  $('mobileLinks').hidden = !open;
  $('menuButton').setAttribute('aria-expanded', String(open));
}
$('menuButton').onclick = () => menu($('mobileLinks').hidden);
$('mobileLinks').onclick = () => menu(false);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menu(false);
});

function renderProfile() {
  $('currentUserName').textContent = profile.displayName || user.username;
  $('currentUserLogin').textContent = '@' + user.username;
  applyAvatarElement($('currentUserAvatar'), $('currentUserName').textContent, profile);
}
function profilePreview() {
  const name = $('profileName').value.trim() || user.username;
  $('profilePreviewName').textContent = name;
  $('profilePreviewLogin').textContent = '@' + user.username;
  applyAvatarElement($('profileAvatarPreview'), name, draft);
}
$('openProfileBtn').onclick = () => {
  draft = { ...profile };
  $('profileName').value = draft.displayName || user.username;
  $('profileColor').value = draft.color || '#48664c';
  $('profilePhoto').value = $('profileFeedback').textContent = '';
  $('saveProfileBtn').disabled = false;
  profilePreview();
  openDialog('profileDialog');
};
$('profileName').oninput = profilePreview;
$('profileColor').oninput = () => {
  draft.color = $('profileColor').value;
  profilePreview();
};
$('profileDialog').addEventListener('close', () => photoVersion++);
$('profilePhoto').onchange = () => {
  const version = ++photoVersion;
  const file = $('profilePhoto').files[0];
  $('saveProfileBtn').disabled = false;
  if (!file) return;
  if (!['image/jpeg', 'image/webp', 'image/png'].includes(file.type) || file.size > 1024 * 1024) {
    $('profileFeedback').textContent = 'Выберите PNG, JPEG или WebP размером до 1 МБ.';
    return;
  }
  const reader = new FileReader();
  $('saveProfileBtn').disabled = true;
  reader.onload = () => {
    if (version !== photoVersion) return;
    $('saveProfileBtn').disabled = false;
    draft.image = reader.result;
    $('profileFeedback').textContent = '';
    profilePreview();
  };
  reader.onerror = () => {
    if (version !== photoVersion) return;
    $('saveProfileBtn').disabled = false;
    $('profileFeedback').textContent = 'Не удалось прочитать фотографию. Выберите файл ещё раз.';
  };
  reader.readAsDataURL(file);
};
$('clearPhoto').onclick = () => {
  photoVersion++;
  draft.image = $('profilePhoto').value = $('profileFeedback').textContent = '';
  $('saveProfileBtn').disabled = false;
  profilePreview();
};
$('profileForm').onsubmit = (e) => {
  e.preventDefault();
  if ($('saveProfileBtn').disabled) return;
  draft.displayName = $('profileName').value.trim() || user.username;
  try {
    localStorage.setItem('p2p_profile_' + user.username, JSON.stringify(draft));
    profile = { ...draft };
    renderProfile();
    $('profileDialog').close();
  } catch {
    $('profileFeedback').textContent = 'Не хватает места для фотографии. Попробуйте изображение поменьше.';
  }
};

function renderLobby() {
  setWaitingSound(connected && !inCall && readyId !== null && pairState !== 'both_ready');
  const selected = contacts.get(selectedId);
  const items = [...contacts.values()];
  const search = $('userSearch').value.trim().toLocaleLowerCase();
  const shown = items.filter(
    (u) =>
      u.username.toLocaleLowerCase().includes(search) &&
      (!$('onlineOnly').checked || (connected && u.status === 'online')),
  );
  shown.sort(
    (a, b) =>
      Number(b.status === 'online') - Number(a.status === 'online') ||
      a.username.localeCompare(b.username, 'ru'),
  );
  const emptyText =
    loading && !items.length
      ? 'Загружаем список…'
      : items.length
        ? 'По вашему запросу никого не нашли.'
        : 'Других пользователей пока нет. Список обновится, когда появится собеседник.';
  renderUsers(shown, {
    selectedId,
    readyId,
    incoming,
    connected,
    emptyText,
    select: selectPeer,
    toggle: toggleReady,
  });
  $('randomPeer').disabled = !connected || !items.some((u) => u.status === 'online');
  $('socketBadge').textContent = connected ? 'Онлайн' : 'Нет связи с сервером';
  $('socketBadge').className = 'pill' + (connected ? ' online' : '');
  $('selectedPeerLabel').textContent = selected?.username || 'Выберите собеседника';
  const mine = !!selected && selectedId === readyId;
  const state = mine || (selected && incoming.has(selectedId)) ? 'waiting' : 'idle';
  let text = 'Здесь появится статус готовности.';
  if (selected) {
    if (!connected) text = 'Ждём подключения к серверу.';
    else if (selected.status !== 'online') text = 'Собеседник сейчас офлайн.';
    else if (mine) text = 'Ожидание ответа';
    else if (incoming.has(selectedId)) text = 'Собеседник готов. Подтвердите, чтобы созвониться.';
    else text = 'Вы можете отметить готовность.';
  }
  $('pairStatus').dataset.state = inCall ? 'in_call' : pairState === 'both_ready' ? pairState : state;
  $('pairStatus').textContent = inCall ? 'В звонке' : pairState === 'both_ready' ? 'Оба готовы' : text;
  $('readyToggleBtn').disabled = !connected || inCall || selected?.status !== 'online';
  $('readyToggleBtn').setAttribute('aria-checked', String(mine));
  $('readyToggleBtn').textContent = mine ? 'Отменить готовность' : 'Готов к звонку';
}

function selectPeer(id) {
  // При смене собеседника отзываем прежнее согласие до новой отметки.
  if (readyId !== null && readyId !== id) {
    session.setReady(readyId, false);
    readyId = null;
  }
  selectedId = id;
  pairState = 'idle';
  renderLobby();
}
function toggleReady(id) {
  if (!connected || inCall || contacts.get(id)?.status !== 'online') return;
  selectPeer(id);
  const next = readyId !== id;
  if (session.setReady(id, next)) readyId = next ? id : null;
  renderLobby();
}
async function refreshUsers() {
  if (!session) return;
  const version = ++fetchVersion;
  const source = session;
  loading = true;
  renderLobby();
  try {
    const list = await source.fetchUsers();
    if (source !== session || version !== fetchVersion) return;
    contacts = new Map(list.filter((u) => u.id !== user.id).map((u) => [Number(u.id), u]));
    if (readyId && contacts.get(readyId)?.status !== 'online') readyId = null;
  } catch {
    if (source === session && version === fetchVersion)
      showError('Список недоступен', 'Проверьте соединение и нажмите «Обновить список».');
  } finally {
    if (source === session && version === fetchVersion) {
      loading = false;
      renderLobby();
    }
  }
}

$('readyToggleBtn').onclick = () => toggleReady(selectedId);
$('refreshUsersBtn').onclick = refreshUsers;
$('onlineOnly').onchange = $('userSearch').oninput = renderLobby;
$('randomPeer').onclick = () => {
  let pool = [...contacts.values()].filter((u) => u.status === 'online');
  if (pool.length > 1) pool = pool.filter((u) => u.id !== selectedId);
  if (pool.length) {
    $('userSearch').value = '';
    selectPeer(pool[Math.floor(Math.random() * pool.length)].id);
  }
};

function setLocalStream(stream) {
  mediaStream = stream;
  $('localVideo').srcObject = stream;
  stopMicMeter();
  $('micLevelBar').style.width = '0%';
  $('micLevelText').textContent = '0%';
  if (stream) {
    startMicMeter(stream, (percent) => {
      $('micLevelBar').style.width = percent + '%';
      $('micLevelText').textContent = percent + '%';
    });
  }
  for (const kind of ['audio', 'video']) {
    const track = stream?.getTracks().find((item) => item.kind === kind && item.readyState === 'live');
    renderDeviceControl(kind, track?.enabled);
  }
}

function renderDeviceControl(kind, enabled) {
  const audio = kind === 'audio';
  const label = audio ? 'Микрофон' : 'Камера';
  const button = $(audio ? 'muteBtn' : 'cameraBtn');
  const status = enabled === undefined
    ? label + (audio ? ' недоступен' : ' недоступна')
    : label + ' ' + (enabled ? 'включ' : 'выключ') + (audio ? 'ён' : 'ена');
  button.disabled = enabled === undefined;
  button.dataset.deviceState = enabled ? 'on' : 'off';
  button.setAttribute('aria-pressed', String(enabled === false));
  button.querySelector('span').textContent = status;
  if (audio) $('micMeterLabel').textContent = status;
}

function toggleTrack(kind) {
  if (demo) {
    demo[kind] = !demo[kind];
    updateDemoControls();
    return;
  }
  const track = mediaStream?.getTracks().find((t) => t.kind === kind && t.readyState === 'live');
  if (!track) return;
  if (kind === 'audio') session.setAudioEnabled(!track.enabled);
  else session.setVideoEnabled(!track.enabled);
  setLocalStream(mediaStream);
}
function addMessage(data, mine) {
  $('chatMessages').querySelector('.empty')?.remove();
  const row = document.createElement('div'),
    meta = document.createElement('small');
  row.className = 'chat-msg' + (mine ? ' mine' : '');
  meta.textContent = (mine ? 'Вы' : data.senderName || $('callPeerName').textContent) + ' · ' + data.time;
  row.append(meta, document.createTextNode(data.text));
  $('chatMessages').append(row);
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}
function openCallScreen(peerName, status) {
  $('callPeerName').textContent = peerName;
  $('callConnectionState').textContent = status;
  $('callConnectionState').className = 'pill';
  $('chatMessages').innerHTML = '<p class="empty">Здесь можно написать собеседнику.</p>';
  $('chatInput').value = '';
  $('unmuteAudioBtn').hidden = true;
  setLocalStream(null);
  showScreen('call');
}

function chatTime() {
  return new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
}

function updateDemoControls() {
  for (const kind of ['audio', 'video']) {
    const enabled = demo[kind];
    const track = mediaStream?.getTracks().find((item) => item.kind === kind);
    if (track) track.enabled = enabled;
    renderDeviceControl(kind, enabled);
  }
}

async function startDemo() {
  const withDevices = $('demoDevices').checked;
  const current = { audio: true, video: true };
  demo = current;
  $('demoDialog').close();
  $('remoteVideo').hidden = true;
  $('demoPeer').hidden = false;
  openCallScreen('Тестовый собеседник', 'Демонстрация · соединяем…');
  playCallStartSound();
  current.connectTimer = setTimeout(() => {
    current.connected = true;
    updateDemoStatus();
    playConnectSound();
  }, 750);
  updateDemoControls();
  addMessage({ text: 'Привет! Отправьте сообщение, чтобы проверить чат.', time: chatTime() }, false);
  if (!withDevices) return;

  try {
    const stream = await startLocalStream();
    if (demo !== current) return;
    setLocalStream(stream);
    updateDemoControls();
    current.devices = stream.getVideoTracks().length ? 'камера и микрофон' : 'только микрофон';
    updateDemoStatus();
  } catch {
    if (demo === current) {
      current.devices = 'устройства недоступны';
      updateDemoStatus();
    }
  }
}

function updateDemoStatus() {
  if (!demo.connected) return;
  $('callConnectionState').textContent = 'Демо · соединено' + (demo.devices ? ' · ' + demo.devices : '');
  $('callConnectionState').className = 'pill online';
}

function endDemo() {
  clearTimeout(demo.connectTimer);
  demo = null;
  playHangupSound();
  stopLocalStream();
  setLocalStream(null);
  $('remoteVideo').hidden = false;
  $('demoPeer').hidden = true;
  $('chatMessages').replaceChildren();
  $('chatInput').value = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  showScreen('auth');
}

$('openDemoBtn').onclick = () => openDialog('demoDialog');
$('startDemoBtn').onclick = startDemo;

function startSession(account, token) {
  user = account;
  try {
    profile = JSON.parse(localStorage.getItem('p2p_profile_' + user.username)) || {};
  } catch {
    profile = {};
  }
  $('userSearch').value = '';
  $('onlineOnly').checked = false;
  renderProfile();
  showScreen('lobby');
  renderLobby();
  session = createCallSession({
    apiBase,
    token,
    handlers: {
      onOnline(value) {
        connected = value;
        if (value) refreshUsers();
        else {
          readyId = null;
          incoming.clear();
          pairState = 'idle';
          renderLobby();
        }
      },
      onUserStatus({ userId, status }) {
        if (status === 'offline') {
          incoming.delete(Number(userId));
          if (readyId === Number(userId)) readyId = null;
        }
        refreshUsers();
      },
      onAuthLost(message) {
        logout();
        showAuth('login');
        $('authFeedback').textContent = message;
      },
      onPairStatus({ pairKey, readyCount, readyIds, state }) {
        if (!user || !pairKey) return;
        const ids = pairKey.split(':').map(Number);
        if (!ids.includes(user.id)) return;
        const peer = ids.find((id) => id !== user.id);
        // Старый сервер отдаёт только количество. Новый также указывает участников.
        const otherReady = Array.isArray(readyIds)
          ? readyIds.includes(peer)
          : readyCount === 2 || (readyCount === 1 && readyId !== peer);
        if (otherReady && !incoming.has(peer) && !inCall && readyCount === 1) {
          playIncomingSound();
        }
        if (otherReady) incoming.add(peer);
        else incoming.delete(peer);
        if (Array.isArray(readyIds) && selectedId === peer) {
          readyId = readyIds.includes(user.id) ? peer : null;
        } else if (!readyCount && readyId === peer) readyId = null;
        if (selectedId === peer) pairState = state;
        renderLobby();
      },
      onCallError(message) {
        readyId = null;
        pairState = 'idle';
        renderLobby();
        showError('Пока не удалось созвониться', message);
      },
      onCallStart(peerId) {
        inCall = true;
        selectedId = peerId;
        readyId = null;
        incoming.clear();
        document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
        openCallScreen(contacts.get(peerId)?.username || 'Собеседник', 'Оба готовы · соединяем…');
        renderLobby();
        playCallStartSound();
      },
      onLocalStream: setLocalStream,
      onRemoteStream(stream) {
        const video = $('remoteVideo');
        video.srcObject = stream;
        if (stream)
          video.play().catch(() => {
            if (video.srcObject === stream) $('unmuteAudioBtn').hidden = false;
          });
      },
      onConnected() {
        $('callConnectionState').textContent = 'В звонке';
        $('callConnectionState').className = 'pill online';
        playConnectSound();
      },
      onChatMessage(data) {
        addMessage(data, false);
        playMessageSound();
      },
      onError: showError,
      onCallEnded(reason) {
        inCall = false;
        pairState = 'idle';
        readyId = null;
        incoming.clear();
        $('chatMessages').replaceChildren();
        $('chatInput').value = '';
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        if (reason === 'logout') return;
        showScreen('lobby');
        renderLobby();
        playHangupSound();
        if (reason === 'peer') showError('Звонок завершён', 'Собеседник завершил разговор.');
        if (reason === 'disconnect')
          showError(
            'Связь прервалась',
            'Соединение оборвалось. Когда оба вернутся онлайн, можно будет созвониться снова.',
          );
      },
    },
  });
  session.connect();
}

$('muteBtn').onclick = () => toggleTrack('audio');
$('cameraBtn').onclick = () => toggleTrack('video');
$('hangupBtn').onclick = () => demo ? endDemo() : session?.hangup();
$('unmuteAudioBtn').onclick = () =>
  $('remoteVideo')
    .play()
    .then(() => {
      $('unmuteAudioBtn').hidden = true;
    })
    .catch(() => showError('Нет звука', 'Проверьте разрешение на воспроизведение звука в браузере.'));
$('chatForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (!text) return;
  if (demo) {
    const time = chatTime();
    addMessage({ text, time }, true);
    addMessage({ text: 'Сообщение получено: ' + text, time }, false);
    playMessageSound();
    $('chatInput').value = '';
    return;
  }
  if (!session) return;
  const data = {
    text,
    senderName: profile.displayName || user.username,
    time: chatTime(),
  };
  if (session.sendChatMessage(data)) {
    addMessage(data, true);
    $('chatInput').value = '';
  }
};
$('emojiBar').onclick = (e) => {
  const emoji = e.target.closest('[data-emoji]')?.dataset.emoji;
  const field = $('chatInput');
  if (emoji && field.value.length + emoji.length <= field.maxLength) {
    field.setRangeText(emoji, field.selectionStart, field.selectionEnd, 'end');
    field.focus();
  }
};
async function fullscreen(el) {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen();
  } catch {
    showError('Полный экран недоступен', 'Браузер не разрешил переключить режим просмотра.');
  }
}
$('fullscreenCallBtn').onclick = () => fullscreen($('callScreen'));
$('fullscreenRemoteBtn').onclick = () => fullscreen($('remoteVideoBox'));
$('fullscreenLocalBtn').onclick = () => fullscreen($('localVideoBox'));
$('callSize').onchange = (e) => {
  $('callLayout').className = 'frame app-main size-' + e.target.value;
};
const callScale = $('callScaleRange');
function updateCallScale() {
  const scale = callScale.value + '%';
  $('callScaleValue').value = scale;
  $('callLayout').style.setProperty('--call-zoom', scale);
  callScale.setAttribute('aria-valuetext', scale);
  $('zoomInBtn').disabled = callScale.valueAsNumber >= Number(callScale.max);
  $('zoomOutBtn').disabled = callScale.valueAsNumber <= Number(callScale.min);
}
function changeCallScale(delta) {
  callScale.valueAsNumber = Math.min(Number(callScale.max), Math.max(Number(callScale.min), callScale.valueAsNumber + delta));
  updateCallScale();
}
callScale.oninput = updateCallScale;
$('zoomInBtn').onclick = () => changeCallScale(5);
$('zoomOutBtn').onclick = () => changeCallScale(-5);
function logout() {
  if (demo) {
    endDemo();
    return;
  }
  setWaitingSound(false);
  session?.logout();
  session = null;
  connected = inCall = loading = false;
  user = readyId = selectedId = null;
  pairState = 'idle';
  incoming.clear();
  contacts.clear();
  clearToken();
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  showScreen('auth');
}
document.querySelectorAll('[data-logout]').forEach((btn) => (btn.onclick = logout));
window.addEventListener('pagehide', () => {
  setWaitingSound(false);
  if (demo) {
    clearTimeout(demo.connectTimer);
    stopLocalStream();
  } else session?.logout();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
const token = loadToken();
const restored = parseUserFromToken(token);
if (restored) startSession(restored, token);
else clearToken();
