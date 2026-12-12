const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json({ limit: '10kb' }));

const PORT = process.env.PORT || 5000;
// Без настройки окружения ключ действует до перезапуска учебного сервера.
const JWT_SECRET = process.env.JWT_SECRET || require('crypto').randomBytes(48).toString('hex');

// база данных
const dbPath = path.resolve(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbPath);


const schema = fs.readFileSync(path.resolve(__dirname, 'schema.sql'), 'utf8');


// конфиг stun для фронта
app.get('/api/rtc-config', (req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ];

  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_PASSWORD || ''
    });
  }

  res.json({ iceServers });
});

// проверка токена
function checkAuth(req, res, next) {
  const header = req.headers['authorization'];
  const token = header && header.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Нет токена' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Невалидный токен' });
    req.user = user;
    next();
  });
}

// регистрация
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};

  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ message: 'Заполните все поля' });
  }
  if (username.trim().length < 3 || username.trim().length > 30) {
    return res.status(400).json({ message: 'Логин от 3 до 30 символов' });
  }
  if (password.length < 4) {
    return res.status(400).json({ message: 'Пароль от 4 символов' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    db.run(
      'INSERT INTO users (username, password_hash) VALUES (?, ?)',
      [username.trim(), hash],
      function (err) {
        if (err) {
          if (err.message.includes('UNIQUE')) {
            return res.status(400).json({ message: 'Логин уже занят' });
          }
          return res.status(500).json({ message: 'Ошибка бд' });
        }
        io.emit('user_status', { userId: this.lastID, status: 'offline' });
        res.status(201).json({ message: 'Ок' });
      }
    );
  } catch {
    res.status(500).json({ message: 'Ошибка сервера' });
  }
});

// логин
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ message: 'Заполните все поля' });
  }

  db.get('SELECT * FROM users WHERE username = ?', [username.trim()], async (err, user) => {
    if (err) return res.status(500).json({ message: 'Ошибка бд' });
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(400).json({ message: 'Неверные данные' });
    }

    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '12h' });
    res.json({ token, user: { id: user.id, username: user.username } });
  });
});

// список пользователей кроме себя
app.get('/api/users', checkAuth, (req, res) => {
  db.all('SELECT id, username FROM users WHERE id != ?', [req.user.id], (err, rows) => {
    if (err) return res.status(500).json({ message: 'Ошибка бд' });

    const result = rows.map(u => ({
      id: u.id,
      username: u.username,
      status: onlineUsers.has(u.id) ? 'online' : 'offline'
    }));
    res.json(result);
  });
});

// сокеты и звонки
const onlineUsers = new Map();
const readiness = new Map();
const activeCalls = new Map();

const makeKey = (a, b) => [a, b].sort((x, y) => x - y).join(':');

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Нет токена'));

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) return next(new Error('Невалидный токен'));
    socket.user = decoded;
    next();
  });
});

// Удаляем согласие всей пары, если участник вышел или уже начал другой звонок.
function clearPairs(userId) {
  for (const [key] of readiness) {
    const ids = key.split(':').map(Number);
    if (!ids.includes(userId)) continue;
    readiness.delete(key);
    for (const id of ids) {
      const sessionId = onlineUsers.get(id);
      if (sessionId) io.to(sessionId).emit('pair_status', { pairKey: key, readyCount: 0, readyIds: [], state: 'idle' });
    }
  }
}

io.on('connection', (socket) => {
  const myId = socket.user.id;
  // Один активный сокет на аккаунт: прежняя вкладка получит явное завершение.
  const previous = io.sockets.sockets.get(onlineUsers.get(myId));
  if (previous) previous.disconnect(true);
  onlineUsers.set(myId, socket.id);

  io.emit('user_status', { userId: myId, status: 'online' });

  // тогл готовности
  socket.on('toggle_ready', (payload) => {
    const targetId = Number(payload?.targetId);
    const ready = payload?.ready;
    if (!Number.isSafeInteger(targetId) || typeof ready !== 'boolean') return;

    if (myId === targetId) return;

    // проверка что юзер онлайн
    if (!onlineUsers.has(targetId)) {
      return socket.emit('call_error', 'Пользователь не в сети');
    }

    // проверка на занятость
    if (activeCalls.has(myId)) {
      return socket.emit('call_error', 'Вы уже находитесь в звонке');
    }
    if (activeCalls.has(targetId)) {
      return socket.emit('call_error', 'Собеседник сейчас занят');
    }

    const key = makeKey(myId, targetId);
    if (!readiness.has(key)) {
      readiness.set(key, new Set());
    }

    const pair = readiness.get(key);
    if (ready) {
      pair.add(myId);
    } else {
      pair.delete(myId);
    }

    const targetSocket = onlineUsers.get(targetId);
    let state = pair.size === 2 ? 'both_ready' : 'waiting';

    const pairUpdate = { pairKey: key, readyCount: pair.size, readyIds: [...pair], state };
    if (!pair.size) readiness.delete(key);
    socket.emit('pair_status', pairUpdate);
    if (targetSocket) io.to(targetSocket).emit('pair_status', pairUpdate);

    // если оба готовы
    if (pair.size === 2) {
      activeCalls.set(myId, targetId);
      activeCalls.set(targetId, myId);
      readiness.delete(key);

      clearPairs(myId);
      clearPairs(targetId);
      // Ссылка принадлежит этому звонку, даже если следующий начнётся до записи SQLite.
      const log = { id: null, ended: false };
      socket.callLog = log;
      const peer = io.sockets.sockets.get(targetSocket);
      if (peer) peer.callLog = log;
      db.run(
        'INSERT INTO call_logs (caller_id, receiver_id, status) VALUES (?, ?, ?)',
        [myId, targetId, 'completed'],
        function (err) {
          if (err) return console.error('Ошибка записи звонка:', err.message);
          log.id = this.lastID;
          if (log.ended) db.run('UPDATE call_logs SET ended_at = CURRENT_TIMESTAMP WHERE id = ?', [log.id]);
        }
      );

      socket.emit('call_start', { peerId: targetId, isCaller: true });
      if (targetSocket) {
        io.to(targetSocket).emit('call_start', { peerId: myId, isCaller: false });
      }

      const inCall = { pairKey: key, readyCount: 2, state: 'in_call' };
      socket.emit('pair_status', inCall);
      if (targetSocket) io.to(targetSocket).emit('pair_status', inCall);
    }
  });

  // webrtc сигналы
  socket.on('signal', (payload) => {
    const targetId = Number(payload?.targetId);
    const data = payload?.data;
    if (!Number.isSafeInteger(targetId) || !data) return;
    if (activeCalls.get(myId) !== targetId) return;

    const targetSocket = onlineUsers.get(targetId);
    if (targetSocket) {
      io.to(targetSocket).emit('signal', { senderId: myId, data });
    }
  });

  // завершение звонка
  const dropCall = (reason = 'Звонок завершен', kind = 'peer') => {
    if (!activeCalls.has(myId)) return;

    const peerId = activeCalls.get(myId);
    activeCalls.delete(myId);
    activeCalls.delete(peerId);

    const log = socket.callLog;
    socket.callLog = null;
    if (log) {
      log.ended = true;
      if (log.id) db.run('UPDATE call_logs SET ended_at = CURRENT_TIMESTAMP WHERE id = ?', [log.id]);
    }
    const peerSocket = onlineUsers.get(peerId);
    if (peerSocket) io.to(peerSocket).emit('call_ended', { reason, kind });
    socket.emit('call_ended', { reason });
  };

  socket.on('hangup', () => dropCall('Вы завершили звонок'));

  // отключение
  socket.on('disconnect', () => {
    if (onlineUsers.get(myId) !== socket.id) return;
    dropCall('Собеседник отключился', 'disconnect');
    clearPairs(myId);
    onlineUsers.delete(myId);
    io.emit('user_status', { userId: myId, status: 'offline' });
  });
});

db.exec('PRAGMA foreign_keys = ON;\n' + schema, (err) => {
  if (err) throw err;
  server.listen(PORT, () => console.log(`Сервер слушает порт ${PORT}`));
});
