// Групповая сессия звонка (mesh, до 4 человек).
// Каждый участник держит отдельное RTCPeerConnection с каждым другим.
// Модуль не трогает DOM: состояние и потоки отдаются через колбэки.

import {
  loadRtcConfig,
  startLocalStream,
  getLocalStream,
  hasLocalVideo,
  mediaErrorMessage,
  attachLocalTracks,
  setAudioEnabled,
  setVideoEnabled,
  isAudioEnabled,
  isVideoEnabled,
  stopLocalStream
} from './media.js';

import { createGroupSignaling } from './group-signaling.js';

const RECONNECT_DELAY = 3000;
const MAX_MEMBERS = 4;

export function createGroupSession({ apiBase, token, selfId, handlers = {} }) {
  const MY_ID = Number(selfId);

  const call = (name, ...args) => {
    const fn = handlers[name];
    if (typeof fn !== 'function') return;
    try {
      fn(...args);
    } catch (err) {
      console.error('Ошибка обработчика ' + name + ':', err);
    }
  };

  const state = {
    connected: false,
    inCall: false,
    ready: false,
    callId: null,
    muted: false,
    cameraOff: false,
    members: new Map() // peerId -> { id, username, connection }
  };

  let signaling = null;
  let rtcConfig = null;
  const peers = new Map(); // peerId -> RTCPeerConnection
  const iceQueues = new Map(); // peerId -> RTCIceCandidateInit[]
  const disconnectTimers = new Map(); // peerId -> timeout
  let trackUnsubscribers = [];
  let cleaningUp = false;
  let loggedOut = false;

  function emitState(detail = '') {
    call('onState', {
      connected: state.connected,
      inCall: state.inCall,
      ready: state.ready,
      callId: state.callId,
      muted: state.muted,
      cameraOff: state.cameraOff,
      members: [...state.members.values()].map((m) => ({ ...m })),
      detail
    });
  }

  function notice(message) {
    call('onNotice', message);
  }

  function error(code, message) {
    call('onError', { code, message });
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
          leave('no-audio');
        }
      };

      track.addEventListener('ended', onEnded);
      trackUnsubscribers.push(() => track.removeEventListener('ended', onEnded));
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
      error(err.name || 'MediaError', mediaErrorMessage(err));
      return false;
    }
  }

  // Одно соединение с одним участником. Повторный вызов возвращает готовое.
  async function ensurePeer(peerId) {
    if (peers.has(peerId)) return peers.get(peerId);

    if (!rtcConfig) rtcConfig = await loadRtcConfig(apiBase);
    const pc = new RTCPeerConnection(rtcConfig);
    peers.set(peerId, pc);
    iceQueues.set(peerId, []);

    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (stream) call('onRemoteStream', peerId, stream);
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate || !state.inCall || !signaling) return;
      signaling.sendSignal(peerId, {
        type: 'ice',
        candidate: event.candidate.toJSON()
      });
    };

    pc.onconnectionstatechange = () => {
      const status = pc.connectionState;
      const member = state.members.get(peerId);
      if (member) member.connection = status;
      call('onPeerState', peerId, status);
      emitState('peer-' + status);

      if (status === 'connected') {
        clearTimeout(disconnectTimers.get(peerId));
        disconnectTimers.delete(peerId);
        call('onPeerConnected', peerId);
      } else if (status === 'disconnected') {
        clearTimeout(disconnectTimers.get(peerId));
        const timer = setTimeout(() => {
          if (!cleaningUp && pc.connectionState !== 'connected') {
            closePeer(peerId, 'Соединение с участником потеряно.');
          }
        }, RECONNECT_DELAY);
        disconnectTimers.set(peerId, timer);
      } else if (status === 'failed') {
        closePeer(peerId, 'Не удалось соединиться с участником.');
      }
    };

    if (getLocalStream()) attachLocalTracks(pc, getLocalStream());
    return pc;
  }

  function closePeer(peerId, reason) {
    const pc = peers.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch (err) {
        console.warn('Ошибка закрытия соединения:', err);
      }
      peers.delete(peerId);
    }

    iceQueues.delete(peerId);
    const timer = disconnectTimers.get(peerId);
    if (timer) {
      clearTimeout(timer);
      disconnectTimers.delete(peerId);
    }

    if (state.members.delete(peerId)) {
      call('onRemoteStream', peerId, null);
      call('onPeerLeft', peerId, reason);
      emitState('peer-left');
    }
  }

  async function flushIceQueue(peerId) {
    const pc = peers.get(peerId);
    const queue = iceQueues.get(peerId);
    if (!pc || !pc.remoteDescription || !queue) return;

    while (queue.length) {
      const candidate = queue.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('ICE candidate error:', err);
      }
    }
  }

  async function createOfferFor(peerId) {
    const pc = await ensurePeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    signaling.sendSignal(peerId, {
      type: 'offer',
      sdp: pc.localDescription.toJSON()
    });
  }

  async function handleOffer(senderId, sdp) {
    const pc = await ensurePeer(senderId);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushIceQueue(senderId);

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    signaling.sendSignal(senderId, {
      type: 'answer',
      sdp: pc.localDescription.toJSON()
    });
  }

  async function handleAnswer(senderId, sdp) {
    const pc = peers.get(senderId);
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushIceQueue(senderId);
  }

  async function handleIce(senderId, candidate) {
    const pc = peers.get(senderId);
    if (!pc) return;

    if (pc.remoteDescription) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('ICE candidate error:', err);
      }
    } else {
      const queue = iceQueues.get(senderId);
      if (queue) queue.push(candidate);
    }
  }

  // Очистка общая для всех причин завершения.
  function cleanup() {
    if (cleaningUp) return;
    cleaningUp = true;

    try {
      for (const pc of peers.values()) {
        try {
          pc.close();
        } catch (err) {
          console.warn('Ошибка закрытия соединения:', err);
        }
      }
      peers.clear();
      iceQueues.clear();

      for (const timer of disconnectTimers.values()) clearTimeout(timer);
      disconnectTimers.clear();

      trackUnsubscribers.forEach((off) => off());
      trackUnsubscribers = [];

      for (const peerId of [...state.members.keys()]) {
        call('onRemoteStream', peerId, null);
      }

      stopLocalStream();
      call('onLocalStream', null);

      state.muted = false;
      state.cameraOff = false;
    } finally {
      cleaningUp = false;
    }
  }

  function finish(reason) {
    cleanup();
    state.inCall = false;
    state.callId = null;
    state.ready = false;
    state.members.clear();
    emitState('ended');
    call('onCallEnded', reason);
    call('onGroupStatus', { readyCount: 0, maxMembers: MAX_MEMBERS, state: 'idle' });
  }

  function leave(reason = 'me') {
    if (!state.inCall) {
      setReady(false);
      return;
    }
    if (signaling) signaling.leave();
    finish(reason);
  }

  // Сервер собрал комнату и разрешил звонок.
  async function joinGroup(data) {
    if (state.inCall) {
      if (signaling) signaling.leave();
      notice('Уже идёт звонок. Новый групповой вызов отклонён.');
      return;
    }

    const members = Array.isArray(data.members) ? data.members : [];
    state.inCall = true;
    state.callId = data.callId || null;
    state.ready = false;
    state.members.clear();

    members.forEach((member) => {
      const id = Number(member.id);
      if (!id || id === MY_ID) return;
      state.members.set(id, {
        id,
        username: member.username || 'Участник ' + id,
        connection: 'new'
      });
    });

    emitState('call-start');
    call('onCallStart', {
      callId: state.callId,
      members: [...state.members.values()].map((m) => ({ ...m }))
    });

    const ok = await ensureMedia();
    if (!ok) {
      leave('no-media');
      return;
    }

    // Чтобы не было встречных offer, offer создаёт участник с меньшим ID.
    for (const peerId of [...state.members.keys()]) {
      try {
        if (MY_ID < peerId) {
          await createOfferFor(peerId);
        } else {
          await ensurePeer(peerId);
        }
      } catch (err) {
        error('OfferError', 'Не удалось соединиться с участником ' + peerId + ': ' + err.message);
      }
    }
  }

  async function handleSignal({ senderId, data }) {
    const peerId = Number(senderId);
    if (!peerId || !data || !data.type) return;

    try {
      if (data.type === 'offer') {
        const ok = await ensureMedia();
        if (!ok) {
          leave('no-media');
          return;
        }
        if (!state.inCall || !signaling) return;

        if (!state.members.has(peerId)) {
          state.members.set(peerId, {
            id: peerId,
            username: 'Участник ' + peerId,
            connection: 'new'
          });
        }
        await handleOffer(peerId, data.sdp);
      } else if (data.type === 'answer') {
        await handleAnswer(peerId, data.sdp);
      } else if (data.type === 'ice') {
        await handleIce(peerId, data.candidate);
      }
    } catch (err) {
      error('SignalError', 'Ошибка соединения с участником ' + peerId + ': ' + err.message);
      closePeer(peerId, 'error');
    }
  }

  function connect() {
    if (signaling) return;

    loggedOut = false;
    signaling = createGroupSignaling({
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
        onGroupStatus(data) {
          call('onGroupStatus', {
            readyCount: Number(data.readyCount) || 0,
            maxMembers: Number(data.maxMembers) || MAX_MEMBERS,
            state: data.state || 'idle'
          });
        },
        onCallStart(data) {
          joinGroup(data).catch((err) => {
            error('CallError', err.message);
            finish('error');
          });
        },
        onSignal(data) {
          handleSignal(data);
        },
        onMemberLeft(data) {
          const peerId = Number(data.userId);
          const member = state.members.get(peerId);
          notice('Участник ' + (member ? member.username : peerId) + ' вышел из звонка.');
          closePeer(peerId, 'left');
        },
        onCallEnded(data) {
          if (!state.inCall) return;
          finish(data && data.reason ? data.reason : 'ended');
        },
        onDisconnect(reason) {
          state.connected = false;

          if (state.inCall) {
            finish('disconnect');
          } else {
            cleanup();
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

  function setReady(ready) {
    if (!signaling) {
      error('NotConnected', 'Нет соединения с сервером.');
      return false;
    }
    if (state.inCall) {
      error('Busy', 'Нельзя менять готовность во время звонка.');
      return false;
    }

    signaling.setReady(ready);
    state.ready = !!ready;
    emitState(ready ? 'ready' : 'not-ready');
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

    if (state.ready && signaling) signaling.setReady(false);
    state.ready = false;

    if (state.inCall) {
      leave('logout');
    } else {
      cleanup();
    }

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
    cancelReady() {
      return setReady(false);
    },
    leave,
    logout,
    toggleMute,
    toggleCamera,
    fetchUsers,
    getState() {
      return {
        connected: state.connected,
        inCall: state.inCall,
        ready: state.ready,
        callId: state.callId,
        muted: state.muted,
        cameraOff: state.cameraOff,
        members: [...state.members.values()].map((m) => ({ ...m }))
      };
    },
    hasVideo: hasLocalVideo
  };
}

export const MAX_GROUP_MEMBERS = MAX_MEMBERS;
