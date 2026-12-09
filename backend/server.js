const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = 5000;
const JWT_SECRET = 'super_secret_p2p_key_2026';

// Временное in-memory хранилище пользователей (для быстрого старта)
const users = new Map();

// 1. Проверка работы сервера
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'Сервер авторизации работает' });
});

// 2. Регистрация нового пользователя
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Логин и пароль обязательны' });
        }

        if (users.has(username)) {
            return res.status(400).json({ error: 'Пользователь уже существует' });
        }

        // Хешируем пароль перед сохранением (безопасность)
        const passwordHash = await bcrypt.hash(password, 10);
        const newUser = { id: users.size + 1, username, passwordHash };
        users.set(username, newUser);

        res.status(201).json({ message: 'Пользователь успешно зарегистрирован' });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка сервера при регистрации' });
    }
});

// 3. Вход в систему и выдача JWT-токена
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = users.get(username);

        // Проверяем существование пользователя и правильность пароля
        if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
            return res.status(401).json({ error: 'Неверный логин или пароль' });
        }

        // Создаем JWT-токен на 8 часов
        const token = jwt.sign(
            { id: user.id, username: user.username },
            JWT_SECRET,
            { expiresIn: '8h' }
        );

        res.json({
            token,
            user: { id: user.id, username: user.username }
        });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка сервера при входе' });
    }
});

// Запуск сервера
app.listen(PORT, () => {
    console.log(`[Сервер запущен] http://localhost:${PORT}`);
});