// DOM Элементы
const callBtn = document.getElementById('callBtn');
const answerBtn = document.getElementById('answerBtn');
const muteBtn = document.getElementById('muteBtn');
const videoBtn = document.getElementById('videoBtn');
const hangupBtn = document.getElementById('hangupBtn');
const statusDiv = document.getElementById('status');
const localVideo = document.getElementById('localVideo');
const remoteVideo = document.getElementById('remoteVideo');

// Переменные состояния
const signaling = new BroadcastChannel('webrtc-media-demo');
let pc = null;
let localStream = null;
let incomingOffer = null;
let iceQueue = [];

let isMuted = false;
let isVideoOff = false;
let hasLocalVideo = false;

const rtcConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

function log(text) {
  statusDiv.textContent = 'Статус: ' + text;
  console.log(text);
}

// Запрос медиа и обработка отказа
// Сначала просим камеру и микрофон. Если камеры нет - работаем только со звуком.
async function requestMedia() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  } catch (err) {
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError' || err.name === 'OverconstrainedError') {
      log('Камера не найдена. Запрашиваю только микрофон...');
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

async function getMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    log('Ошибка: браузер не поддерживает доступ к камере и микрофону. Откройте страницу через localhost или HTTPS.');
    return false;
  }

  try {
    log('Запрос доступа к камере и микрофону...');
    localStream = await requestMedia();
    hasLocalVideo = localStream.getVideoTracks().length > 0;

    // Показываем локальное видео
    localVideo.srcObject = localStream;

    // Связываем медиапотоки с RTCPeerConnection
    pc = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });

    // Включаем кнопки управления
    muteBtn.disabled = false;
    videoBtn.disabled = !hasLocalVideo;
    hangupBtn.disabled = false;

    log(hasLocalVideo
      ? 'Доступ получен. Камера и микрофон включены.'
      : 'Камера не найдена. Звонок идёт только со звуком.');

    return true;
  } catch (err) {
    // Обработка отказа в правах и ошибок устройств
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      log('Доступ запрещён. Разрешите камеру и микрофон в настройках сайта.');
      alert('Для звонка необходимо разрешить доступ к камере и микрофону.');
    } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      log('Ошибка: микрофон не найден. Подключите микрофон и повторите.');
    } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      log('Ошибка: камера или микрофон заняты другим приложением.');
    } else if (err.name === 'SecurityError') {
      log('Ошибка: доступ заблокирован. Откройте страницу через localhost или HTTPS.');
    } else {
      log('Ошибка доступа к медиа: ' + err.message);
    }
    return false;
  }
}

// Настройка PeerConnection (обработчики)
function setupPeerConnection() {
  pc.ontrack = (event) => {
    log('Соединение установлено! Видеопоток получен.');
    remoteVideo.srcObject = event.streams[0];
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      signaling.postMessage({
        type: 'ice-candidate',
        candidate: event.candidate.toJSON()
      });
    }
  };

  // Обработка обрыва сети
  pc.onconnectionstatechange = () => {
    console.log('Состояние соединения:', pc.connectionState);
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      log('Соединение потеряно или прервано!');
      hangup();
    }
  };
}

async function flushIceQueue() {
  while (iceQueue.length > 0) {
    const candidate = iceQueue.shift();
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (e) {
      console.warn('ICE candidate error:', e);
    }
  }
}

// Кнопки управления (Мут и Видео)
muteBtn.onclick = () => {
  if (!localStream) return;
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach(track => track.enabled = !isMuted);
  muteBtn.textContent = isMuted ? 'Вкл. микрофон' : 'Мут';
  log(isMuted ? 'Микрофон выключен' : 'Микрофон включен');
};

videoBtn.onclick = () => {
  if (!localStream || !localStream.getVideoTracks().length) return;
  isVideoOff = !isVideoOff;
  localStream.getVideoTracks().forEach(track => track.enabled = !isVideoOff);
  videoBtn.textContent = isVideoOff ? 'Вкл. видео' : 'Выкл. видео';
  log(isVideoOff ? 'Камера выключена' : 'Камера включена');
};

// Завершение звонка и очистка ресурсов
async function hangup() {
  log('Завершение звонка и очистка ресурсов...');

  // Останавливаем треки
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  // Закрываем PeerConnection
  if (pc) {
    pc.close();
    pc = null;
  }

  // Очищаем плееры
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;

  // Сбрасываем интерфейс
  callBtn.disabled = false;
  answerBtn.disabled = true;
  muteBtn.disabled = true;
  videoBtn.disabled = true;
  hangupBtn.disabled = true;

  isMuted = false;
  isVideoOff = false;
  hasLocalVideo = false;
  muteBtn.textContent = 'Мут';
  videoBtn.textContent = 'Выкл. видео';

  log('Звонок завершен. Ресурсы освобождены.');
}

hangupBtn.onclick = hangup;

// Логика звонка
// Вкладка А: Нажали «Позвонить»
callBtn.onclick = async () => {
  callBtn.disabled = true;

  const hasMedia = await getMedia();
  if (!hasMedia) {
    callBtn.disabled = false;
    return;
  }

  setupPeerConnection();
  log('Создаем Offer...');

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    signaling.postMessage({
      type: 'offer',
      sdp: pc.localDescription.toJSON()
    });
    log('Offer отправлен. Нажмите «Принять» во второй вкладке.');
  } catch (err) {
    log('Ошибка при создании Offer: ' + err.message);
  }
};

// Вкладка Б: Нажали «Принять»
answerBtn.onclick = async () => {
  answerBtn.disabled = true;
  callBtn.disabled = true;

  const hasMedia = await getMedia();
  if (!hasMedia) {
    answerBtn.disabled = false;
    callBtn.disabled = false;
    return;
  }

  setupPeerConnection();
  log('Принимаем звонок и создаем Answer...');

  try {
    await pc.setRemoteDescription(new RTCSessionDescription(incomingOffer));
    await flushIceQueue();

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    signaling.postMessage({
      type: 'answer',
      sdp: pc.localDescription.toJSON()
    });
    log('Answer отправлен. Устанавливаем связь...');
  } catch (err) {
    log('Ошибка при принятии: ' + err.message);
  }
};

// Обработка входящих сообщений
signaling.onmessage = async (event) => {
  const data = event.data;

  if (data.type === 'offer') {
    incomingOffer = data.sdp;
    answerBtn.disabled = false;
    log('Входящий звонок! Нажмите кнопку «Принять».');
  } else if (data.type === 'answer') {
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      await flushIceQueue();
    }
  } else if (data.type === 'ice-candidate') {
    if (pc && pc.remoteDescription) {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } else {
      iceQueue.push(data.candidate);
    }
  }
};
