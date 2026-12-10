# Practica — P2P видеозвонки с взаимным согласием

Учебный командный проект: видеозвонки между авторизованными пользователями.
Парный звонок начинается после взаимной готовности, дополнительно есть
групповой звонок на 3–4 человека (mesh). Видео и звук идут напрямую,
сервер только знакомит участников.

## Автор

- Конаков Кирилл, ИСП-30
- Ветка: `dev-2`

## Персональное ТЗ dev-2

Моя часть — клиентская сторона звонка: два пользователя соединяются
напрямую через WebRTC, видят и слышат друг друга, могут выключить
микрофон или камеру и корректно завершить звонок.

1. Запрашиваю камеру и микрофон, обрабатываю отказ и отсутствие устройств;
   без камеры работаю в режиме «только звук».
2. Устанавливаю P2P-соединение: offer/answer и ICE через сервер dev-3,
   STUN беру из `/api/rtc-config`.
3. Показываю локальный и удалённый потоки.
4. Делаю Mute и Camera Off через `track.enabled`, не останавливая треки.
5. Завершаю звонок: `track.stop()`, `pc.close()`, очистка `srcObject`,
   снятие занятости; при обрыве — 3 секунды на восстановление, потом конец.
6. Снимаю готовность при выходе и не допускаю второй звонок.
7. Отдаю dev-1 модуль с API и колбэками, без привязки к DOM.

Не моё: регистрация/JWT, список пользователей, взаимная готовность, БД,
мерж — зоны dev-1 и dev-3.

Критерий готовности: два браузера в состоянии `connected`, потоки видны,
Mute/Camera Off работают, после завершения треки `ended`, `srcObject` пуст.

## Роли

- **dev-1 («Веб»)** — вход и регистрация, список пользователей со статусами,
  плашка пары, кнопки звонка.
- **dev-2 («Звонок», эта ветка)** — камера/микрофон, WebRTC, Mute/Camera Off,
  освобождение ресурсов.
- **dev-3 («STUN и защита»)** — БД 3НФ, JWT, STUN, сервер сигнализации,
  атомарная готовность, лимит одного звонка.

## Структура

```text
client/
├── index.html, css/, js/app.js        # стенд парного звонка
├── group.html, js/group-*.js          # стенд группового звонка
├── js/call-session.js                 # API для dev-1
├── js/media.js                        # камера, треки, mute, очистка
├── js/signaling.js                    # Socket.IO, парный контракт
└── vendor/socket.io.min.js
```

Код dev-2 — в `client/`. Демо без сервера лежит отдельно
(`Practica-demo-offline`) и в репозиторий не входит.

## API для dev-1

`client/js/call-session.js` не трогает DOM:

```js
const call = createCallSession({ apiBase, token, handlers: {
  onState, onLocalStream, onRemoteStream, onPairStatus, onUserStatus,
  onMuteChange, onCameraChange, onConnected, onCallEnded, onNotice, onError
}});
```

Методы: `connect()`, `setReady(id)`, `cancelReady(id)`, `cancelAllReady()`,
`hangup()`, `logout()`, `toggleMute()`, `toggleCamera()`, `getState()`,
`fetchUsers()`, `hasVideo()`.

Для группы — `createGroupSession({ apiBase, token, selfId, handlers })`
с теми же действиями плюс `onRemoteStream(peerId, stream)`.

## Контракт с dev-3

Сокет с JWT: `io(url, { auth: { token } })`.

| Событие | Направление | Данные |
|---|---|---|
| `toggle_ready` | клиент → сервер | `{ targetId, ready }` |
| `pair_status` | сервер → клиент | `{ pairKey, readyCount }` |
| `call_start` | сервер → клиент | `{ peerId, isCaller }` |
| `signal` | клиент ↔ сервер | `{ targetId, data }` / `{ senderId, data }` |
| `hangup` / `call_ended` | клиент → сервер / сервер → клиент | — |
| `call_error`, `user_status` | сервер → клиент | текст / `{ userId, status }` |

Внутри `signal`: `{ type: 'offer'|'answer', sdp }` и `{ type: 'ice', candidate }`.

Групповые события (нужны от dev-3): `group_ready`, `group_status`,
`group_call_start`, `group_signal`, `group_member_left`, `group_call_ended`,
`group_error`. Максимум 4 человека, общая комната.

STUN: `GET /api/rtc-config → { iceServers: [...] }`.

## Запуск

1. Сервер dev-3: `cd backend && npm install && npm start` → `localhost:5000`.
2. Статика: `python -m http.server 8001 --directory client`.
3. Открыть `http://localhost:8001/` в двух вкладках, войти под разными
   логинами, указать ID собеседника и нажать «Готов к звонку».
4. Группа: `http://localhost:8001/group.html` в 3–4 вкладках, без ID.

## Ограничения

- Интерфейс продукта делает dev-1; в этой ветке только стенд.
- Сервер dev-3 хранит пользователей в памяти, `schema.sql` не подключён.
- Только STUN, без TURN — за строгим NAT может не соединиться.
- Камера и микрофон доступны только на `localhost` или HTTPS.
- Группа — mesh: для 3–4 человек подходит, для больших нужен SFU.
