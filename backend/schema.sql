-- ТАБЛИЦА 1: Пользователи (3НФ: нет дублирования, атомарные поля)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ТАБЛИЦА 2: История звонков (вынесена отдельно, чтобы не перегружать таблицу users)
CREATE TABLE call_logs (
    id SERIAL PRIMARY KEY,
    caller_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP,
    status VARCHAR(20) NOT NULL CHECK (status IN ('completed', 'failed', 'declined'))
);

-- Индексы для быстрого поиска по нику и участникам звонка
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_call_logs_participants ON call_logs(caller_id, receiver_id);