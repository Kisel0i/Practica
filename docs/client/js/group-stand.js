// Стенд группового звонка dev-2.
// Использует модуль group-session.js. Интерфейс продукта делает dev-1.

import { createGroupSession, MAX_GROUP_MEMBERS } from './group-session.js';

const defaultApi =
  new URLSearchParams(location.search).get('api') ||
  window.API_BASE ||
  'http://localhost:5000';

const el = (id) => document.getElementById(id);
const statusEl = el('status');
const logEl = el('log');
const grid = el('videoGrid');
const localVideo = el('localVideo');

let session = null;
let apiBase = defaultApi;
let token = null;
let selfId = null;
const peerNames = new Map();

function log(text) {
  const line = document.createElement('div');
  line.textContent = new Date().toLocaleTimeString() + ' — ' + text;
  logEl.prepend(line);
  console.log(text);
}

function setStatus(text) {
  statusEl.textContent = 'Статус: ' + text;
}

function updateButtons() {
  const st = session ? session.getState() : null;
  const inCall = !!(st && st.inCall);

  el('readyBtn').disabled = !session || inCall;
  el('muteBtn').disabled = !session || !localVideo.srcObject;
  el('cameraBtn').disabled = !session || !session.hasVideo();
  el('leaveBtn').disabled = !session || !inCall;
  el('logoutBtn').disabled = !session;

  el('readyBtn').textContent = st && st.ready ? 'Отменить готовность' : 'Готов к звонку';
  el('muteBtn').textContent = st && st.muted ? 'Вкл. микрофон' : 'Мут';
  el('cameraBtn').textContent = st && st.cameraOff ? 'Вкл. видео' : 'Выкл. видео';

  if (st && inCall) {
    el('roomInfo').textContent = st.members.length + 1 + ' / ' + MAX_GROUP_MEMBERS + ' в звонке';
  }
}

function ensureTile(peerId) {
  const id = String(peerId);
  let tile = grid.querySelector('[data-peer="' + id + '"]');
  if (tile) return tile;

  tile = document.createElement('div');
  tile.className = 'tile';
  tile.dataset.peer = id;

  const name = document.createElement('p');
  name.className = 'tile-name';
  name.textContent = peerNames.get(Number(peerId)) || 'Участник ' + peerId;

  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;

  tile.append(name, video);
  grid.append(tile);
  return tile;
}

function removeTile(peerId) {
  const tile = grid.querySelector('[data-peer="' + String(peerId) + '"]');
  if (tile) tile.remove();
}

function clearRemotes() {
  grid.querySelectorAll('.tile[data-peer]:not([data-peer="local"])').forEach((tile) => tile.remove());
}

function describeState(data) {
  if (data.detail === 'logged-out') return 'Вы вышли из системы.';
  if (!data.connected) return 'Нет соединения с сервером.';
  if (data.inCall) return 'Звонок идёт.';
  if (data.detail === 'socket-connected') return 'Подключено. Нажмите «Готов к звонку».';
  return 'Готов к работе.';
}

function createSession() {
  session = createGroupSession({
    apiBase,
    token,
    selfId,
    handlers: {
      onState(data) {
        setStatus(describeState(data));
        updateButtons();
      },
      onLocalStream(stream) {
        localVideo.srcObject = stream;
        updateButtons();
      },
      onRemoteStream(peerId, stream) {
        if (!stream) {
          removeTile(peerId);
          return;
        }
        const tile = ensureTile(peerId);
        const name = tile.querySelector('.tile-name');
        if (name) name.textContent = peerNames.get(Number(peerId)) || 'Участник ' + peerId;
        const video = tile.querySelector('video');
        if (video) video.srcObject = stream;
      },
      onPeerState(peerId, status) {
        log('Участник ' + peerId + ': ' + status);
      },
      onPeerConnected(peerId) {
        log('Соединение с участником ' + peerId + ' установлено.');
      },
      onPeerLeft(peerId, reason) {
        log('Участник ' + peerId + ' отключился: ' + reason);
        removeTile(peerId);
      },
      onCallStart({ members }) {
        peerNames.clear();
        members.forEach((member) => peerNames.set(Number(member.id), member.username));
        log('Звонок начался. Участников: ' + (members.length + 1) + '.');
      },
      onGroupStatus({ readyCount, maxMembers }) {
        if (!session || !session.getState().inCall) {
          el('roomInfo').textContent = readyCount + ' / ' + maxMembers + ' готовы';
        }
        updateButtons();
      },
      onUserStatus(data) {
        log('Пользователь ' + data.userId + ': ' + data.status);
      },
      onMuteChange(enabled) {
        log(enabled ? 'Микрофон включён.' : 'Микрофон выключен.');
        updateButtons();
      },
      onCameraChange(enabled) {
        log(enabled ? 'Камера включена.' : 'Камера выключена.');
        updateButtons();
      },
      onConnected() {
        setStatus('Подключено к серверу. Нажмите «Готов к звонку».');
        updateButtons();
      },
      onNotice(message) {
        log(message);
      },
      onError({ code, message }) {
        log('Ошибка ' + code + ': ' + message);
        setStatus(message);
        updateButtons();
      },
      onCallEnded(reason) {
        const text =
          reason === 'peer' ? 'Собеседник завершил звонок.' :
          reason === 'me' ? 'Вы покинули звонок.' :
          reason === 'logout' ? 'Вы вышли, звонок завершён.' :
          reason === 'disconnect' ? 'Связь потеряна, звонок завершён.' :
          reason === 'no-media' ? 'Нет доступа к камере или микрофону.' :
          reason === 'no-audio' ? 'Микрофон отключён, звонок завершён.' :
          reason === 'not_enough' ? 'В звонке осталось меньше двух участников.' :
          'Звонок завершён.';
        clearRemotes();
        setStatus(text);
        log(text);
        updateButtons();
      }
    }
  });

  session.connect();
  updateButtons();
}

// Авторизация только для стенда. В продукте токен даёт dev-1.
el('loginBtn').onclick = async () => {
  const username = el('username').value.trim();
  const password = el('password').value;
  if (!username || !password) {
    setStatus('Введите логин и пароль.');
    return;
  }

  el('loginBtn').disabled = true;
  try {
    let res = await fetch(apiBase + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    if (!res.ok) {
      const reg = await fetch(apiBase + '/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!reg.ok) {
        const data = await reg.json().catch(() => ({}));
        throw new Error(data.message || 'Не удалось зарегистрироваться');
      }
      res = await fetch(apiBase + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || 'Не удалось войти');
    }

    const data = await res.json();
    token = data.token;
    selfId = data.user.id;
    setStatus('Вход выполнен: ' + data.user.username + ' (ID ' + data.user.id + ').');
    log('Токен получен: ' + data.user.username + ', ID ' + data.user.id);

    if (session) session.logout();
    clearRemotes();
    peerNames.clear();
    createSession();
  } catch (err) {
    setStatus('Ошибка входа: ' + err.message);
    log('Ошибка входа: ' + err.message);
  } finally {
    el('loginBtn').disabled = false;
  }
};

el('readyBtn').onclick = () => {
  if (!session) return;
  const st = session.getState();
  if (session.setReady(!st.ready)) {
    log(st.ready ? 'Готовность снята.' : 'Готовность отмечена, ждём остальных.');
  }
  updateButtons();
};

el('muteBtn').onclick = () => {
  if (session) session.toggleMute();
};

el('cameraBtn').onclick = () => {
  if (session) session.toggleCamera();
};

el('leaveBtn').onclick = () => {
  if (!session) return;
  session.leave();
  updateButtons();
};

el('logoutBtn').onclick = () => {
  if (!session) return;
  session.logout();
  session = null;
  token = null;
  selfId = null;
  peerNames.clear();
  clearRemotes();
  localVideo.srcObject = null;
  setStatus('Вы вышли из системы.');
  updateButtons();
};

window.addEventListener('beforeunload', () => {
  if (session) session.logout();
});

setStatus('Ожидание входа.');
updateButtons();
