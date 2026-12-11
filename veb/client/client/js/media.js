// Медиа-слой dev-2: доступ к устройствам, треки, mute, очистка.
// Здесь нет сигнализации: кто и когда звонит, решает сервер dev-3.

const FALLBACK_RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

let localStream = null;
let pc = null;

// Забираем STUN у сервера, чтобы конфиг был один на команду.
// Если сервер недоступен, остаётся запасной вариант.
export async function loadRtcConfig(apiBase) {
  try {
    const res = await fetch(apiBase + '/api/rtc-config');
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.iceServers) && data.iceServers.length) {
        return data;
      }
    }
  } catch (err) {
    console.warn('Не удалось получить rtc-config:', err);
  }
  return FALLBACK_RTC_CONFIG;
}

function mediaErrorText(err) {
  switch (err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Доступ к камере и микрофону запрещён. Разрешите его в настройках сайта.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Микрофон не найден. Подключите устройство и повторите.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Камера или микрофон заняты другим приложением.';
    case 'SecurityError':
      return 'Доступ заблокирован. Откройте страницу через localhost или HTTPS.';
    default:
      return 'Ошибка доступа к медиа: ' + err.message;
  }
}

// Сначала просим камеру и микрофон. Если камеры нет, работаем только со звуком.
export async function startLocalStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error('Браузер не поддерживает доступ к камере и микрофону.');
    err.name = 'UnsupportedError';
    throw err;
  }

  stopLocalStream();

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  } catch (err) {
    const noCamera =
      err.name === 'NotFoundError' ||
      err.name === 'DevicesNotFoundError' ||
      err.name === 'OverconstrainedError';

    if (!noCamera) throw err;

    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (audioErr) {
      audioErr.message = mediaErrorText(audioErr);
      throw audioErr;
    }
  }

  return localStream;
}

export function getLocalStream() {
  return localStream;
}

export function hasLocalVideo() {
  return !!localStream && localStream.getVideoTracks().length > 0;
}

export function mediaErrorMessage(err) {
  return mediaErrorText(err);
}

export function createPeerConnection(rtcConfig) {
  closePeerConnection();
  pc = new RTCPeerConnection(rtcConfig);
  return pc;
}

export function getPeerConnection() {
  return pc;
}

// Подключаем локальные треки к соединению. Повторный вызов безопасен.
export function attachLocalTracks(connection, stream) {
  const senders = connection.getSenders();
  stream.getTracks().forEach((track) => {
    if (senders.some((sender) => sender.track === track)) return;
    connection.addTrack(track, stream);
  });
}

// Mute и Camera Off не останавливают треки, иначе их не включить обратно.
export function setAudioEnabled(enabled) {
  if (!localStream) return false;
  localStream.getAudioTracks().forEach((track) => {
    track.enabled = enabled;
  });
  return true;
}

export function setVideoEnabled(enabled) {
  if (!hasLocalVideo()) return false;
  localStream.getVideoTracks().forEach((track) => {
    track.enabled = enabled;
  });
  return true;
}

export function isAudioEnabled() {
  if (!localStream) return false;
  const tracks = localStream.getAudioTracks();
  return tracks.length > 0 && tracks.every((track) => track.enabled);
}

export function isVideoEnabled() {
  if (!hasLocalVideo()) return false;
  return localStream.getVideoTracks().every((track) => track.enabled);
}

export function stopLocalStream() {
  if (!localStream) return;
  localStream.getTracks().forEach((track) => track.stop());
  localStream = null;
}

export function closePeerConnection() {
  if (!pc) return;
  pc.close();
  pc = null;
}

// Полное освобождение ресурсов: треки, соединение, плееры.
// Возвращает false, если чистить уже нечего.
export function cleanupMedia(players = {}) {
  const hadSomething = !!localStream || !!pc;

  stopLocalStream();
  closePeerConnection();

  Object.values(players).forEach((player) => {
    if (player) player.srcObject = null;
  });

  return hadSomething;
}
