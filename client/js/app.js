// Тестовая обвязка dev-2: соединяет медиа-слой и адаптер сигнализации.
// Это не интерфейс продукта, а стенд для проверки. UI делает dev-1.

import {
  loadRtcConfig,
  startLocalStream,
  getLocalStream,
  hasLocalVideo,
  mediaErrorMessage,
  createPeerConnection,
  getPeerConnection,
  attachLocalTracks,
  setAudioEnabled,
  setVideoEnabled,
  isAudioEnabled,
  isVideoEnabled,
  cleanupMedia
} from './media.js';

import { createSignaling } from './signaling.js';

const API_BASE = 'http://localhost:5000';

const el = (id) => document.getElementById(id);
const statusEl = el('status');
const logEl = el('log');
const localVideo = el('localVideo');
const remoteVideo = el('remoteVideo');

let signaling = null;
let token = null;
let activePeerId = null;
let iceQueue = [];
let cleaningUp = false;
let endedByMe = false;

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
  const inCall = !!getPeerConnection();
  el('readyBtn').disabled = !signaling;
  el('muteBtn').disabled = !getLocalStream();
  el('cameraBtn').disabled = !hasLocalVideo();
  el('hangupBtn').disabled = !inCall && !getLocalStream();
  el('muteBtn').textContent = isAudioEnabled() ? 'Мут' : 'Вкл. микрофон';
  el('cameraBtn').textContent = isVideoEnabled() ? 'Выкл. видео' : 'Вкл. видео';
}

async function ensureMedia() {
  if (getLocalStream()) return true;

  setStatus('Запрос доступа к камере и микрофону...');
  try {
    await startLocalStream();
    localVideo.srcObject = getLocalStream();
    setStatus(hasLocalVideo()
      ? 'Доступ получен: камера и микрофон.'
      : 'Камера не найдена: звонок только со звуком.');
    log(statusEl.textContent);
    updateButtons();
    return true;
  } catch (err) {
    const text = mediaErrorMessage(err);
    setStatus(text);
    log(text);
    updateButtons();
    return false;
  }
}

async function ensurePeer() {
  const existing = getPeerConnection();
  if (existing) return existing;

  const config = await loadRtcConfig(API_BASE);
  const pc = createPeerConnection(config);

  pc.ontrack = (event) => {
    log('Получен удалённый поток.');
    remoteVideo.srcObject = event.streams[0];
  };

  pc.onicecandidate = (event) => {
    if (!event.candidate || !activePeerId) return;
    signaling.sendSignal(activePeerId, {
      type: 'ice',
      candidate: event.candidate.toJSON()
    });
  };

  // Обрыв сети: освобождаем ресурсы и снимаем занятость на сервере.
  pc.onconnectionstatechange = () => {
    log('Состояние соединения: ' + pc.connectionState);
    if (pc.connectionState === 'connected') {
      setStatus('Соединение установлено. Звонок идёт.');
    } else if (pc.connectionState === 'failed') {
      hangup('Соединение потеряно.');
    }
  };

  return pc;
}

async function flushIceQueue() {
  const pc = getPeerConnection();
  if (!pc || !pc.remoteDescription) return;
  while (iceQueue.length) {
    const candidate = iceQueue.shift();
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('ICE candidate error:', err);
    }
  }
}

async function makeOffer(peerId) {
  const pc = await ensurePeer();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  signaling.sendSignal(peerId, { type: 'offer', sdp: pc.localDescription.toJSON() });
  log('Offer отправлен пользователю ' + peerId);
}

async function handleOffer(senderId, sdp) {
  const pc = await ensurePeer();
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  await flushIceQueue();

  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  signaling.sendSignal(senderId, { type: 'answer', sdp: pc.localDescription.toJSON() });
  log('Answer отправлен пользователю ' + senderId);
}

async function handleAnswer(sdp) {
  const pc = getPeerConnection();
  if (!pc) return;
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  await flushIceQueue();
  log('Answer получен, соединение устанавливается.');
}

async function resetCall() {
  if (cleaningUp) return;
  cleaningUp = true;

  cleanupMedia({ localVideo, remoteVideo });
  activePeerId = null;
  iceQueue = [];

  el('readyBtn').textContent = 'Готов к звонку';
  updateButtons();
  setStatus('Ресурсы освобождены.');
  log('Очистка: треки остановлены, соединение закрыто.');

  cleaningUp = false;
}

async function hangup(reason) {
  endedByMe = true;
  if (activePeerId && signaling) {
    signaling.hangup();
  }
  await resetCall();
  if (reason) log(reason);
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
    // Пробуем войти, при отказе регистрируемся.
    let res = await fetch(API_BASE + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    if (!res.ok) {
      const reg = await fetch(API_BASE + '/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!reg.ok) {
        const data = await reg.json().catch(() => ({}));
        throw new Error(data.message || 'Не удалось зарегистрироваться');
      }
      res = await fetch(API_BASE + '/api/login', {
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
    setStatus('Вход выполнен: ' + data.user.username + ' (ID ' + data.user.id + '). Подключение к сокету...');
    log('Токен получен: ' + data.user.username + ', ID ' + data.user.id);
    connectSocket();
  } catch (err) {
    setStatus('Ошибка входа: ' + err.message);
    log('Ошибка входа: ' + err.message);
  } finally {
    el('loginBtn').disabled = false;
  }
};

function connectSocket() {
  if (signaling) signaling.disconnect();

  signaling = createSignaling({
    url: API_BASE,
    token,
    handlers: {
      onConnect() {
        setStatus('Подключено к серверу сигнализации.');
        log('Socket.IO подключён.');
        updateButtons();
      },
      onError(message) {
        setStatus('Сервер сигнализации: ' + message);
        log('Ошибка сокета: ' + message);
      },
      onPairStatus(data) {
        log('Готовность пары ' + data.pairKey + ': ' + data.readyCount + '/2');
      },
      async onCallStart(data) {
        activePeerId = data.peerId;
        log('Звонок с пользователем ' + data.peerId + (data.isCaller ? ' (я звоню)' : ' (мне звонят)'));

        const ok = await ensureMedia();
        if (!ok) {
          signaling.hangup();
          await resetCall();
          return;
        }

        await ensurePeer();
        attachLocalTracks(getPeerConnection(), getLocalStream());
        updateButtons();

        if (data.isCaller) {
          try {
            await makeOffer(data.peerId);
          } catch (err) {
            log('Ошибка создания offer: ' + err.message);
            hangup('Не удалось начать звонок.');
          }
        } else {
          setStatus('Ожидание offer от собеседника...');
        }
      },
      async onSignal({ senderId, data }) {
        try {
          if (!data || !data.type) return;

          if (data.type === 'offer') {
            const ok = await ensureMedia();
            if (!ok) {
              signaling.hangup();
              await resetCall();
              return;
            }
            activePeerId = senderId;
            await ensurePeer();
            attachLocalTracks(getPeerConnection(), getLocalStream());
            await handleOffer(senderId, data.sdp);
          } else if (data.type === 'answer') {
            await handleAnswer(data.sdp);
          } else if (data.type === 'ice') {
            const pc = getPeerConnection();
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
            } else {
              iceQueue.push(data.candidate);
            }
          }
        } catch (err) {
          log('Ошибка сигнала ' + data.type + ': ' + err.message);
          hangup('Ошибка соединения.');
        }
      },
      onCallError(message) {
        log('Сервер: ' + message);
        setStatus(message);
      },
      async onCallEnded() {
        const mine = endedByMe;
        endedByMe = false;
        await resetCall();
        setStatus(mine ? 'Звонок завершён.' : 'Собеседник завершил звонок.');
        log(mine ? 'Звонок завершён вами.' : 'Собеседник завершил звонок.');
      },
      async onDisconnect(reason) {
        await resetCall();
        setStatus('Соединение с сервером потеряно: ' + reason);
        log('Сокет отключён: ' + reason);
      }
    }
  });

  updateButtons();
}

// Кнопка готовности: отправляем на сервер, звонок начнёт он.
el('readyBtn').onclick = () => {
  const targetId = Number(el('targetId').value.trim());
  if (!targetId) {
    setStatus('Укажите ID пользователя, с которым хотите звонок.');
    return;
  }

  const isReady = el('readyBtn').dataset.ready === '1';
  signaling.setReady(targetId, !isReady);
  el('readyBtn').dataset.ready = isReady ? '0' : '1';
  el('readyBtn').textContent = isReady ? 'Готов к звонку' : 'Отменить готовность';
  log((isReady ? 'Снята' : 'Отмечена') + ' готовность с пользователем ' + targetId);
};

el('muteBtn').onclick = () => {
  setAudioEnabled(!isAudioEnabled());
  updateButtons();
};

el('cameraBtn').onclick = () => {
  setVideoEnabled(!isVideoEnabled());
  updateButtons();
};

el('hangupBtn').onclick = () => hangup('Звонок завершён пользователем.');

el('targetId').oninput = updateButtons;

window.addEventListener('beforeunload', () => {
  if (signaling) signaling.disconnect();
  cleanupMedia({ localVideo, remoteVideo });
});

updateButtons();
