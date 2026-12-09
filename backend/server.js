const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(cors());
app.use(express.json());

const PORT = 5000;
const JWT_SECRET = 'secret_key_123';

// Конфиг STUN для напарника по WebRTC
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

app.get('/api/rtc-config', (req, res) => {
  res.json(rtcConfig);
});

// Хранилище юзеров (пока в памяти)
const users = [];

// Регистрация
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ message: 'Заполните все поля' });
  }

  const exists = users.find(u => u.username === username);
  if (exists) {
    return res.status(400).json({ message: 'Такой пользователь уже есть' });
  }

  const hash = await bcrypt.hash(password, 10);
  const newUser = { id: users.length + 1, username, password: hash };
  users.push(newUser);

  res.status(201).json({ message: 'Успешно' });
});

// Логин
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const user = users.find(u => u.username === username);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(400).json({ message: 'Неверный логин или пароль' });
  }

  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user: { id: user.id, username: user.username } });
});

// Список пользователей для фронта
app.get('/api/users', (req, res) => {
  const list = users.map(u => ({ id: u.id, username: u.username }));
  res.json(list);
});

// СИГНАЛИНГ И ЗВОНКИ 

const onlineUsers = new Map(); // userId -> socketId
const readiness = new Map();   // "1:2" -> Set(id1, id2)
const activeCalls = new Map(); // userId -> peerId

// Собираем ключ пары (чтобы 1:2 и 2:1 был один и тот же ключ)
const makePairKey = (a, b) => [a, b].sort((x, y) => x - y).join(':');

// Проверяем токен при подключении сокета
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Нет токена'));

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) return next(new Error('Токен не подошел'));
    socket.user = decoded;
    next();
  });
});

io.on('connection', (socket) => {
  const myId = socket.user.id;
  onlineUsers.set(myId, socket.id);

  // Говорим всем, кто онлайн
  io.emit('user_status', { userId: myId, status: 'online' });

  // Клик по кнопке "Готов к звонку"
  socket.on('toggle_ready', ({ targetId, ready }) => {
    targetId = Number(targetId);

    if (myId === targetId) return;

    // Проверка, что никто из них не разговаривает прямо сейчас
    if (activeCalls.has(myId)) {
      return socket.emit('call_error', 'Вы уже в звонке');
    }
    if (activeCalls.has(targetId)) {
      return socket.emit('call_error', 'Собеседник сейчас занят');
    }

    const key = makePairKey(myId, targetId);
    if (!readiness.has(key)) {
      readiness.set(key, new Set());
    }

    const pair = readiness.get(key);
    if (ready) {
      pair.add(myId);
    } else {
      pair.delete(myId);
    }

    // Шлем обоим статус пары
    const targetSocket = onlineUsers.get(targetId);
    const state = { pairKey: key, readyCount: pair.size };
    socket.emit('pair_status', state);
    if (targetSocket) io.to(targetSocket).emit('pair_status', state);

    // Если оба нажали "готов" — стартуем звонок
    if (pair.size === 2) {
      activeCalls.set(myId, targetId);
      activeCalls.set(targetId, myId);
      readiness.delete(key);

      socket.emit('call_start', { peerId: targetId, isCaller: true });
      if (targetSocket) {
        io.to(targetSocket).emit('call_start', { peerId: myId, isCaller: false });
      }
    }
  });

  // Проброс WebRTC сигналов (SDP и ICE)
  socket.on('signal', ({ targetId, data }) => {
    const targetSocket = onlineUsers.get(Number(targetId));
    if (targetSocket) {
      io.to(targetSocket).emit('signal', { senderId: myId, data });
    }
  });

  // Сброс звонка
  const dropCall = () => {
    if (!activeCalls.has(myId)) return;

    const peerId = activeCalls.get(myId);
    activeCalls.delete(myId);
    activeCalls.delete(peerId);

    const peerSocket = onlineUsers.get(peerId);
    if (peerSocket) io.to(peerSocket).emit('call_ended');
    socket.emit('call_ended');
  };

  socket.on('hangup', dropCall);

  // Отключение (закрыл вкладку, пропал интернет)
  socket.on('disconnect', () => {
    dropCall();

    // Чистим готовность
    for (const [key, set] of readiness.entries()) {
      if (key.includes(String(myId))) {
        set.delete(myId);
        if (set.size === 0) readiness.delete(key);
      }
    }

    onlineUsers.delete(myId);
    io.emit('user_status', { userId: myId, status: 'offline' });
  });
});

server.listen(PORT, () => {
  console.log(`Сервер запущен на http://localhost:${PORT}`);
});