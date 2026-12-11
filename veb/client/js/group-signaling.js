// Адаптер сигнализации для группового звонка (mesh).
// Контракт событий группового звонка согласуется с dev-3:
// group_ready, group_status, group_call_start, group_signal,
// group_member_left, group_call_ended, group_error.

export function createGroupSignaling({ url, token, handlers = {} }) {
  const call = (name, ...args) => {
    const fn = handlers[name];
    if (typeof fn !== 'function') return;
    try {
      fn(...args);
    } catch (err) {
      console.error('Ошибка обработчика ' + name + ':', err);
    }
  };

  const socket = io(url, {
    auth: { token },
    transports: ['websocket', 'polling']
  });

  socket.on('connect', () => call('onConnect'));
  socket.on('connect_error', (err) => call('onError', err.message || 'Ошибка подключения'));

  socket.on('user_status', (data) => call('onUserStatus', data));
  socket.on('group_status', (data) => call('onGroupStatus', data));

  // Сервер собрал комнату: список участников и идентификатор звонка.
  socket.on('group_call_start', (data) => call('onCallStart', data));

  // SDP и ICE от конкретного участника.
  socket.on('group_signal', (data) => call('onSignal', data));

  socket.on('group_member_left', (data) => call('onMemberLeft', data));
  socket.on('group_call_ended', (data) => call('onCallEnded', data));
  socket.on('group_error', (message) => call('onError', message));

  socket.on('disconnect', (reason) => call('onDisconnect', reason));

  return {
    socket,

    // Войти в общую комнату готовности или выйти из неё.
    setReady(ready) {
      socket.emit('group_ready', { ready: !!ready });
    },

    // Отправить offer, answer или ICE-кандидат конкретному участнику.
    sendSignal(targetId, data) {
      socket.emit('group_signal', { targetId: Number(targetId), data });
    },

    // Покинуть групповой звонок (освободить место в комнате).
    leave() {
      socket.emit('group_leave');
    },

    disconnect() {
      socket.disconnect();
    }
  };
}
