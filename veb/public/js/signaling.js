// Адаптер сигнализации под сервер (localhost:5000) и WebRTC/чат.
export function createSignaling({ url, token, handlers = {} }) {
  const socket = typeof io === 'function'
    ? io(url, {
        auth: { token },
        transports: ['websocket', 'polling']
      })
    : null;

  if (socket) {
    socket.on('connect', () => {
      if (handlers.onConnect) handlers.onConnect();
    });

    socket.on('connect_error', (err) => {
      if (handlers.onError) {
        handlers.onError((err && err.message) || 'Ошибка подключения');
      }
    });

    socket.on('user_status', (data) => {
      if (handlers.onUserStatus) handlers.onUserStatus(data);
    });

    socket.on('pair_status', (data) => {
      if (handlers.onPairStatus) handlers.onPairStatus(data);
    });

    socket.on('call_start', (data) => {
      if (handlers.onCallStart) handlers.onCallStart(data);
    });

    socket.on('signal', (data) => {
      if (handlers.onSignal) handlers.onSignal(data);
    });

    socket.on('call_error', (message) => {
      if (handlers.onCallError) handlers.onCallError(message);
    });

    socket.on('call_ended', (payload) => {
      if (handlers.onCallEnded) handlers.onCallEnded(payload?.kind);
    });

    socket.on('disconnect', (reason) => {
      if (handlers.onDisconnect) handlers.onDisconnect(reason);
    });
  }

  return {
    socket,

    setReady(targetId, ready) {
      if (socket) {
        socket.emit('toggle_ready', { targetId: Number(targetId), ready: !!ready });
      }
    },

    sendSignal(targetId, data) {
      if (socket) {
        socket.emit('signal', { targetId: Number(targetId), data });
      }
    },

    hangup() {
      if (socket) {
        socket.emit('hangup');
      }
    },

    disconnect() {
      if (socket) {
        socket.disconnect();
      }
    }
  };
}