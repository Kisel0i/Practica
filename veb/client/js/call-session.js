// Модуль сессии звонка для dev-1.
// Сам не трогает DOM: отдаёт состояние и потоки через колбэки.
// Внутри использует медиа-слой (media.js) и адаптер сигнализации (signaling.js).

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

const ICE_RESTART_DELAY = 3000;

export function createCallSession({ apiBase, token, handlers = {} }) {
  const call = (name, ...args) => {
    const fn = handlers[name];
    if (typeof fn === 'function') {
      try {
        fn(...args);
      } catch (err) {
        console.error('Ошибка обработчика ' + name + ':', err);
      }
    }
  };

  const state = {
    connected: false,
    inCall: false,
    activePeerId: null,
    readyTargets: new Set(),
    muted: false,
    cameraOff: false,
    isCaller: false
  };

  let signaling = null;
  let remoteStream = null;
  let iceQueue = [];
  let cleaningUp = false;
  let loggedOut = false;
  let iceRestartTimer = null;
  let trackUnsubscribers = [];
  let remoteUnsubscribers = [];
  let endedLocally = false;

  function emitState(detail = '') {
    call('onState', {
      connected: state.connected,
      inCall: state.inCall,
      activePeerId: state.activePeerId,
      muted: state.muted,
      cameraOff: state.cameraOff,
      detail
    });
  }

  function notice(message) {
    call('onNotice', message);
  }

  function error(code, message) {
    call('onError', { code, message });
  }

  // Звонок мог закончиться, пока мы ждали getUserMedia или конфиг STUN.
  function callAlive(peerId, pc) {
    return state.inCall &&
      state.activePeerId === peerId &&
      !!getLocalStream() &&
      (!pc || getPeerConnection() === pc);
  }

  // Убираем то, что успели создать уже после завершения звонка.
  function abortStart(peerId) {
    if (state.inCall && state.activePeerId !== peerId) return;
    const wasInCall = state.inCall;
    clearMedia();
    if (wasInCall) emitState('idle');
  }

  // Следим за локальными треками: выдернули камеру или микрофон.
  function watchLocalTracks(stream) {
    trackUnsubscribers.forEach((off) => off());
    trackUnsubscribers = [];

    stream.getTracks().forEach((track) => {
      const onEnded = () => {
        if (cleaningUp) return;

        if (track.kind === 'video') {
          state.cameraOff = true;
          call('onCameraChange', false);
          notice('Камера отключена. Звонок продолжается без видео.');
          emitState('video-ended');
        } else {
          notice('Микрофон отключён. Звонок завершён.');
          hangup('Микрофон отключён.');
        }
      };

      track.addEventListener('ended', onEnded);
      trackUnsubscribers.push(() => track.removeEventListener('ended', onEnded));
    });
  }

  function watchRemoteTracks(stream) {
    remoteUnsubscribers.forEach((off) => off());
    remoteUnsubscribers = [];

    stream.getTracks().forEach((track) => {
      const onEnded = () => {
        if (cleaningUp) return;
        if (stream.getTracks().every((t) => t.readyState === 'ended')) {
          notice('Собеседник отключил камеру и микрофон.');
        }
      };
      track.addEventListener('ended', onEnded);
      remoteUnsubscribers.push(() => track.removeEventListener('ended', onEnded));
    });
  }

  async function ensureMedia() {
    if (getLocalStream()) return true;

    try {
      const stream = await startLocalStream();
      state.cameraOff = !hasLocalVideo();
      watchLocalTracks(stream);
      call('onLocalStream', stream);
      call('onCameraChange', !state.cameraOff);
      call('onMuteChange', true);
      return true;
    } catch (err) {
      const message = mediaErrorMessage(err);
      error(err.name || 'MediaError', message);
      return false;
    }
  }

  async function ensurePeer() {
    if (getPeerConnection()) return getPeerConnection();

    const rtcConfig = await loadRtcConfig(apiBase);
    const pc = createPeerConnection(rtcConfig);

    pc.ontrack = (event) => {
      remoteStream = event.streams[0];
      watchRemoteTracks(remoteStream);
      call('onRemoteStream', remoteStream);
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate || !state.activePeerId || !signaling) return;
      signaling.sendSignal(state.activePeerId, {
        type: 'ice',
        candidate: event.candidate.toJSON()
      });
    };

    pc.onconnectionstatechange = () => {
      const status = pc.connectionState;
      console.log('Состояние соединения:', status);

      if (status === 'connected') {
        clearTimeout(iceRestartTimer);
        call('onConnected');
        emitState('connected');
      } else if (status === 'disconnected') {
        notice('Соединение прервано, пробуем восстановить...');
        clearTimeout(iceRestartTimer);
        iceRestartTimer = setTimeout(() => {
          if (pc.connectionState !== 'connected' && !cleaningUp) {
            hangup('Соединение не восстановилось.');
          }
        }, ICE_RESTART_DELAY);
      } else if (status === 'failed') {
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
    if (!callAlive(peerId, pc)) return;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    signaling.sendSignal(peerId, {
      type: 'offer',
      sdp: pc.localDescription.toJSON()
    });
  }

  async function handleOffer(senderId, sdp) {
    if (state.activePeerId && state.activePeerId !== senderId) {
      notice('Уже идёт звонок. Входящий вызов отклонён.');
      signaling.hangup();
      return;
    }

    const pc = await ensurePeer();
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushIceQueue();

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    signaling.sendSignal(senderId, {
      type: 'answer',
      sdp: pc.localDescription.toJSON()
    });
  }

  async function handleAnswer(sdp) {
    const pc = getPeerConnection();
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushIceQueue();
  }

  function clearMedia() {
    if (cleaningUp) return;
    cleaningUp = true;

    clearTimeout(iceRestartTimer);
    trackUnsubscribers.forEach((off) => off());
    remoteUnsubscribers.forEach((off) => off());
    trackUnsubscribers = [];
    remoteUnsubscribers = [];

    cleanupMedia({});
    remoteStream = null;
    iceQueue = [];
    state.inCall = false;
    state.activePeerId = null;
    state.isCaller = false;
    state.muted = false;
    state.cameraOff = false;

    call('onRemoteStream', null);
    call('onLocalStream', null);
    cleaningUp = false;
  }

  async function finishCall(reason) {
    clearMedia();
    emitState('ended');
    call('onCallEnded', reason || 'ended');
    call('onPairStatus', { pairKey: null, readyCount: 0, state: 'idle' });
  }

  function hangup(reason = 'me') {
    const wasActive = state.inCall || getPeerConnection();
    if (wasActive) endedLocally = true;
    if (signaling) signaling.hangup();
    if (wasActive) {
      finishCall(reason);
    } else {
      clearMedia();
      emitState('idle');
    }
  }

  function cancelAllReady() {
    if (!signaling) return;
    state.readyTargets.forEach((targetId) => {
      signaling.setReady(targetId, false);
    });
    state.readyTargets.clear();
    call('onPairStatus', { pairKey: null, readyCount: 0, state: 'idle' });
  }

  function connect() {
    if (signaling) return;

    loggedOut = false;
    signaling = createSignaling({
      url: apiBase,
      token,
      handlers: {
        onConnect() {
          state.connected = true;
          call('onConnected');
          emitState('socket-connected');
        },
        onError(message) {
          error('SocketError', message);
        },
        onUserStatus(data) {
          call('onUserStatus', data);
        },
        onPairStatus(data) {
          const pairState = data.readyCount >= 2 ? 'both_ready' : 'waiting';
          call('onPairStatus', {
            pairKey: data.pairKey,
            readyCount: data.readyCount,
            state: pairState
          });
        },
        async onCallStart(data) {
          endedLocally = false;

          if (state.inCall) {
            notice('Уже идёт звонок. Новый вызов отклонён.');
            signaling.hangup();
            return;
          }

          state.inCall = true;
          state.activePeerId = data.peerId;
          state.isCaller = !!data.isCaller;
          emitState('call-start');

          const ok = await ensureMedia();
          if (!ok) {
            hangup('no-media');
            return;
          }

          if (!callAlive(data.peerId)) {
            abortStart(data.peerId);
            return;
          }

          const pc = await ensurePeer();
          if (!callAlive(data.peerId, pc)) {
            abortStart(data.peerId);
            return;
          }
          attachLocalTracks(pc, getLocalStream());

          if (state.isCaller) {
            try {
              await makeOffer(data.peerId);
            } catch (err) {
              if (!callAlive(data.peerId)) return;
              error('OfferError', 'Не удалось начать звонок: ' + err.message);
              hangup('error');
            }
          }
        },
        async onSignal({ senderId, data }) {
          if (!data || !data.type) return;

          try {
            if (data.type === 'offer') {
              const ok = await ensureMedia();
              if (!ok) {
                hangup('no-media');
                return;
              }

              state.inCall = true;
              state.activePeerId = senderId;
              const pc = await ensurePeer();
              if (!callAlive(senderId, pc)) {
                abortStart(senderId);
                return;
              }
              attachLocalTracks(pc, getLocalStream());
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
            if (!state.inCall) return;
            error('SignalError', 'Ошибка соединения: ' + err.message);
            hangup('error');
          }
        },
        onCallError(message) {
          error('CallError', message);
        },
        onCallEnded() {
          if (endedLocally) {
            endedLocally = false;
            return;
          }
          finishCall('peer');
        },
        onDisconnect(reason) {
          state.connected = false;

          if (state.inCall) {
            finishCall('disconnect');
          } else {
            clearMedia();
            emitState('socket-disconnected');
          }

          if (!loggedOut) {
            notice('Соединение с сервером потеряно: ' + reason);
          }
        }
      }
    });

    emitState('created');
  }

  function setReady(targetId) {
    if (!signaling) {
      error('NotConnected', 'Нет соединения с сервером.');
      return false;
    }
    if (state.inCall) {
      error('Busy', 'Нельзя отметить готовность во время звонка.');
      return false;
    }

    const id = Number(targetId);
    if (!id) {
      error('BadTarget', 'Не указан собеседник.');
      return false;
    }

    signaling.setReady(id, true);
    state.readyTargets.add(id);
    return true;
  }

  function cancelReady(targetId) {
    if (!signaling) return false;
    const id = Number(targetId);
    signaling.setReady(id, false);
    state.readyTargets.delete(id);
    return true;
  }

  function toggleMute() {
    if (!getLocalStream()) return false;
    const next = !isAudioEnabled();
    setAudioEnabled(next);
    state.muted = !next;
    call('onMuteChange', next);
    return next;
  }

  function toggleCamera() {
    if (!hasLocalVideo()) return false;
    const next = !isVideoEnabled();
    setVideoEnabled(next);
    state.cameraOff = !next;
    call('onCameraChange', next);
    return next;
  }

  function logout() {
    loggedOut = true;
    cancelAllReady();
    if (state.inCall) hangup('logout');
    clearMedia();
    if (signaling) {
      signaling.disconnect();
      signaling = null;
    }
    state.connected = false;
    emitState('logged-out');
  }

  async function fetchUsers() {
    const res = await fetch(apiBase + '/api/users', {
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!res.ok) throw new Error('Не удалось загрузить список пользователей');
    return res.json();
  }

  return {
    connect,
    setReady,
    cancelReady,
    cancelAllReady,
    hangup,
    logout,
    toggleMute,
    toggleCamera,
    fetchUsers,
    getState() {
      return {
        connected: state.connected,
        inCall: state.inCall,
        activePeerId: state.activePeerId,
        muted: state.muted,
        cameraOff: state.cameraOff,
        readyTargets: [...state.readyTargets]
      };
    },
    hasVideo: hasLocalVideo
  };
}
