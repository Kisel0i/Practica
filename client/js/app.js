// Тестовая обвязка dev-2: использует модуль call-session.js.
// Настоящий интерфейс делает dev-1, здесь только стенд для проверки.

import { createCallSession } from './call-session.js';

const defaultApi =
  new URLSearchParams(location.search).get('api') ||
  window.API_BASE ||
  'http://localhost:5000';

const el = (id) => document.getElementById(id);
const statusEl = el('status');
const logEl = el('log');
const localVideo = el('localVideo');
const remoteVideo = el('remoteVideo');

let session = null;
let apiBase = defaultApi;
let token = null;
let readyState = false;
let readyTargetId = null;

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
  el('muteBtn').disabled = !session || !document.getElementById('localVideo').srcObject;
  el('cameraBtn').disabled = !session || !session.hasVideo();
  el('hangupBtn').disabled = !session || !inCall;
  el('logoutBtn').disabled = !session;

  el('muteBtn').textContent = st && st.muted ? 'Вкл. микрофон' : 'Мут';
  el('cameraBtn').textContent = st && st.cameraOff ? 'Вкл. видео' : 'Выкл. видео';
}

function describeState(data) {
  if (data.detail === 'logged-out') return 'Вы вышли из системы.';
  if (data.connected && data.inCall) return 'Звонок идёт.';
  if (data.connected && data.detail === 'socket-connected') return 'Подключено к серверу сигнализации.';
  if (data.connected) return 'Готов к работе.';
  return 'Нет соединения с сервером.';
}

function createSession() {
  session = createCallSession({
    apiBase,
    token,
    handlers: {
      onState(data) {
        if (data.inCall) {
          readyState = false;
          readyTargetId = null;
          el('readyBtn').textContent = 'Готов к звонку';
          el('readyBtn').dataset.ready = '0';
        }
        setStatus(describeState(data));
        updateButtons();
      },
      onLocalStream(stream) {
        localVideo.srcObject = stream;
        updateButtons();
      },
      onRemoteStream(stream) {
        remoteVideo.srcObject = stream;
        if (stream) log('Получен удалённый поток.');
      },
      onPairStatus(data) {
        if (data.readyCount) {
          log('Готовность пары ' + data.pairKey + ': ' + data.readyCount + '/2');
        }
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
        setStatus('Соединение установлено. Звонок идёт.');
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
          reason === 'me' ? 'Звонок завершён вами.' :
          reason === 'logout' ? 'Вы вышли, звонок завершён.' :
          reason === 'disconnect' ? 'Связь потеряна, звонок завершён.' :
          reason === 'no-media' ? 'Нет доступа к камере или микрофону.' :
          reason === 'error' ? 'Звонок завершён из-за ошибки.' :
          'Звонок завершён.';
        setStatus(text);
        log(text);
        readyState = false;
        readyTargetId = null;
        el('readyBtn').dataset.ready = '0';
        el('readyBtn').textContent = 'Готов к звонку';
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
    setStatus('Вход выполнен: ' + data.user.username + ' (ID ' + data.user.id + ').');
    log('Токен получен: ' + data.user.username + ', ID ' + data.user.id);
    if (session) session.logout();
    createSession();
  } catch (err) {
    setStatus('Ошибка входа: ' + err.message);
    log('Ошибка входа: ' + err.message);
  } finally {
    el('loginBtn').disabled = false;
  }
};

el('readyBtn').onclick = () => {
  const targetId = Number(el('targetId').value.trim());
  if (!targetId) {
    setStatus('Укажите ID пользователя, с которым хотите звонок.');
    return;
  }
  if (!session) return;

  if (readyState && readyTargetId) {
    session.cancelReady(readyTargetId);
  }
  if (!readyState || readyTargetId !== targetId) {
    session.setReady(targetId);
  }

  readyState = !readyState || readyTargetId !== targetId;
  readyTargetId = readyState ? targetId : null;
  el('readyBtn').dataset.ready = readyState ? '1' : '0';
  el('readyBtn').textContent = readyState ? 'Отменить готовность' : 'Готов к звонку';
  log((readyState ? 'Отмечена' : 'Снята') + ' готовность с пользователем ' + targetId);
};

el('muteBtn').onclick = () => {
  if (session) session.toggleMute();
};

el('cameraBtn').onclick = () => {
  if (session) session.toggleCamera();
};

el('hangupBtn').onclick = () => {
  if (session) session.hangup();
};

el('logoutBtn').onclick = () => {
  if (!session) return;
  session.logout();
  session = null;
  token = null;
  readyState = false;
  setStatus('Вы вышли из системы.');
  updateButtons();
};

el('targetId').oninput = updateButtons;

window.addEventListener('beforeunload', () => {
  if (session) session.logout();
});

setStatus('Ожидание входа.');
updateButtons();
