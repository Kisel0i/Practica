// Адаптер сигнализации dev-2 под сервер dev-3.
// Контракт событий взят из README dev-3 и backend/server.js, здесь он не меняется.

export function createSignaling({ url, token, handlers = {} }) {
  const socket = io(url, {
    auth: { token },
    transports: ['websocket', 'polling']
  });

  // Служебное: соединение с сервером.
  socket.on('connect', () => handlers.onConnect && handlers.onConnect());
  socket.on('connect_error', (err) => handlers.onError && handlers.onError(err.message || 'Ошибка подключения'));

  // Список пользователей и статусы делает dev-1, здесь только проброс.
  socket.on('user_status', (data) => handlers.onUserStatus && handlers.onUserStatus(data));

  // Состояние готовности пары: ожидание или оба готовы.
  socket.on('pair_status', (data) => handlers.onPairStatus && handlers.onPairStatus(data));

  // Сервер разрешил звонок: isCaller говорит, кто создаёт offer.
  socket.on('call_start', (data) => handlers.onCallStart && handlers.onCallStart(data));

  // SDP и ICE от собеседника.
  socket.on('signal', (data) => handlers.onSignal && handlers.onSignal(data));

  socket.on('call_error', (message) => handlers.onCallError && handlers.onCallError(message));
  socket.on('call_ended', () => handlers.onCallEnded && handlers.onCallEnded());

  socket.on('disconnect', (reason) => handlers.onDisconnect && handlers.onDisconnect(reason));

  return {
    socket,

    // Отметить готовность к звонку с конкретным пользователем.
    setReady(targetId, ready) {
      socket.emit('toggle_ready', { targetId: Number(targetId), ready: !!ready });
    },

    // Отправить offer, answer или ICE-кандидат.
    sendSignal(targetId, data) {
      socket.emit('signal', { targetId: Number(targetId), data });
    },

    // Завершить звонок и снять занятость на сервере.
    hangup() {
      socket.emit('hangup');
    },

    disconnect() {
      socket.disconnect();
    }
  };
}
