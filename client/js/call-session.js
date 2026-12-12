// Контракт Socket.IO согласован с dev-3. Устройства и треки обслуживает модуль dev-2.
import { createSignaling } from './signaling.js';
import {
  loadRtcConfig,
  startLocalStream,
  createPeerConnection,
  attachLocalTracks,
  setAudioEnabled,
  setVideoEnabled,
  mediaErrorMessage,
  cleanupMedia,
} from './media.js';

export function createCallSession({ apiBase, token, handlers }) {
  let link;
  let active;
  let connected = false;
  let closed = false;

  function finish(reason, notifyServer = false) {
    if (!active) return;
    const call = active;
    active = null;
    clearTimeout(call.recoveryTimer);
    clearTimeout(call.setupTimer);
    if (notifyServer && connected) link.hangup();
    cleanupMedia();
    handlers.onLocalStream(null);
    handlers.onRemoteStream(null);
    handlers.onCallEnded(reason);
  }

  function fail(call, message) {
    if (active !== call) return;
    finish('error', true);
    handlers.onError('Звонок прерван', message);
  }

  async function prepare(call, caller) {
    let stream;
    try {
      stream = await startLocalStream();
    } catch (err) {
      fail(call, mediaErrorMessage(err));
      return;
    }
    if (active !== call) return;
    handlers.onLocalStream(stream);
    stream
      .getAudioTracks()[0]
      ?.addEventListener('ended', () =>
        fail(call, 'Микрофон отключён. Подключите устройство и повторите звонок.'),
      );
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (active === call) handlers.onLocalStream(stream);
    });
    const config = await loadRtcConfig(apiBase);
    if (active !== call) return;
    const pc = createPeerConnection(config);
    call.pc = pc;
    attachLocalTracks(pc, stream);
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && active === call) link.sendSignal(call.peerId, { type: 'ice', candidate });
    };
    pc.ontrack = ({ streams }) => {
      if (active === call && streams[0]) handlers.onRemoteStream(streams[0]);
    };
    pc.onconnectionstatechange = () => {
      if (active !== call) return;
      clearTimeout(call.recoveryTimer);
      if (pc.connectionState === 'connected') {
        clearTimeout(call.setupTimer);
        handlers.onConnected();
      }
      if (pc.connectionState === 'failed') fail(call, 'Связь потеряна. Попробуйте созвониться ещё раз.');
      if (pc.connectionState === 'disconnected') {
        call.recoveryTimer = setTimeout(() => fail(call, 'Связь с собеседником оборвалась.'), 3000);
      }
    };
    if (caller) {
      const offer = await pc.createOffer();
      if (active !== call) return;
      await pc.setLocalDescription(offer);
      if (active === call) link.sendSignal(call.peerId, { type: 'offer', sdp: pc.localDescription });
    }
  }

  // SDP ждёт завершения запроса камеры. Ранний ICE ждёт удалённого SDP.
  async function handleSignal(call, data) {
    if (active !== call || !call.pc) return;
    const pc = call.pc;
    if (data.type === 'ice') {
      if (!pc.remoteDescription) call.ice.push(data.candidate);
      else await pc.addIceCandidate(data.candidate);
      return;
    }
    if (!['offer', 'answer'].includes(data.type)) return;
    await pc.setRemoteDescription(data.sdp);
    for (const candidate of call.ice.splice(0)) {
      if (active !== call) return;
      await pc.addIceCandidate(candidate);
    }
    if (data.type === 'offer' && active === call) {
      const answer = await pc.createAnswer();
      if (active !== call) return;
      await pc.setLocalDescription(answer);
      if (active === call) link.sendSignal(call.peerId, { type: 'answer', sdp: pc.localDescription });
    }
  }

  function connect() {
    link = createSignaling({
      url: apiBase,
      token,
      handlers: {
        onConnect() {
          connected = true;
          handlers.onOnline(true);
        },
        onDisconnect(reason) {
          connected = false;
          if (closed) return;
          finish('disconnect');
          handlers.onOnline(false);
          if (reason === 'io server disconnect')
            handlers.onAuthLost('Для этого аккаунта открыто другое подключение.');
        },
        onError(message) {
          if (closed) return;
          if (/токен/i.test(message)) handlers.onAuthLost('Сессия истекла. Войдите ещё раз.');
          else handlers.onOnline(false);
        },
        onUserStatus: handlers.onUserStatus,
        onPairStatus: handlers.onPairStatus,
        onCallError: handlers.onCallError,
        onCallEnded(reason) {
          finish(reason === 'disconnect' ? 'disconnect' : 'peer');
        },
        onCallStart({ peerId, isCaller }) {
          if (active || closed) return;
          const call = { peerId: Number(peerId), pc: null, ice: [] };
          active = call;
          handlers.onCallStart(call.peerId);
          call.setupTimer = setTimeout(
            () => fail(call, 'Соединение не установлено. Проверьте разрешения устройств и сеть.'),
            60000,
          );
          call.queue = prepare(call, isCaller).catch(() =>
            fail(call, 'Не удалось настроить видеосоединение.'),
          );
        },
        onSignal({ senderId, data }) {
          const call = active;
          if (!call || call.peerId !== Number(senderId) || !data) return;
          if (data.type === 'chat') {
            if (typeof data.text === 'string') handlers.onChatMessage(data);
          } else {
            call.queue = call.queue
              .then(() => handleSignal(call, data))
              .catch(() => fail(call, 'Не удалось согласовать параметры видеозвонка.'));
          }
        },
      },
    });
  }
  async function fetchUsers() {
    const res = await fetch(apiBase + '/api/users', { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 401 || res.status === 403) {
      if (!closed) handlers.onAuthLost('Сессия истекла. Войдите ещё раз.');
      return [];
    }
    if (!res.ok) throw new Error('Не удалось получить список собеседников.');
    return res.json();
  }
  return {
    connect,
    fetchUsers,
    setReady(peerId, ready) {
      if (!connected || active) return false;
      link.setReady(peerId, ready);
      return true;
    },
    setAudioEnabled,
    setVideoEnabled,
    sendChatMessage(data) {
      if (!active || !connected) return false;
      link.sendSignal(active.peerId, { ...data, type: 'chat' });
      return true;
    },
    hangup() {
      finish('me', true);
    },
    logout() {
      closed = true;
      finish('logout', true);
      link?.disconnect();
      connected = false;
    },
  };
}
