<?php
$pageTitle = "P2P Видеозвонки — Dev-1";
$apiBase = "http://localhost:5000";
?>
<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title><?= htmlspecialchars($pageTitle) ?></title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body data-api-base="<?= htmlspecialchars($apiBase) ?>">
  <!-- 1. Авторизация и регистрация -->
  <section id="authScreen" class="screen active">
    <div class="card auth-card">
      <span class="badge">P2P · WebRTC</span>
      <h1>Видеозвонки с взаимным согласием</h1>
      <p class="subtitle">Войдите или зарегистрируйтесь, чтобы выбрать собеседника и отметить готовность.</p>

      <div class="tabs">
        <button type="button" class="tab-btn active" data-tab="login">Вход</button>
        <button type="button" class="tab-btn" data-tab="register">Регистрация</button>
      </div>

      <form id="authForm" novalidate>
        <div class="field">
          <label for="authUsername">Логин</label>
          <input id="authUsername" name="username" type="text" placeholder="Введите логин" autocomplete="username">
        </div>
        <div class="field">
          <label for="authPassword">Пароль</label>
          <input id="authPassword" name="password" type="password" placeholder="Минимум 4 символа" autocomplete="current-password">
        </div>
        <p id="authFeedback" class="feedback" role="alert"></p>
        <button id="authSubmitBtn" type="submit" class="btn primary full">Войти</button>
      </form>
    </div>
  </section>

  <!-- 2. Личный кабинет, список контактов и плашка готовности -->
  <section id="lobbyScreen" class="screen">
    <header class="topbar">
      <div class="user-line">
        <strong id="currentUserName">Пользователь</strong>
        <span id="socketBadge" class="pill offline">Отключено</span>
      </div>
      <button id="logoutBtn" type="button" class="btn ghost">Выйти</button>
    </header>

    <div class="lobby-grid">
      <div class="card">
        <div class="card-head">
          <h2>Пользователи</h2>
          <button id="refreshUsersBtn" type="button" class="btn small">Обновить</button>
        </div>
        <ul id="usersList" class="users-list"></ul>
      </div>

      <div class="card">
        <h2>Состояние пары</h2>
        <p id="selectedPeerLabel" class="muted">Выберите пользователя в списке слева.</p>

        <div id="pairStatusBox" class="status-banner idle" data-state="idle">
          <span class="status-dot"></span>
          <span id="pairStatusText">Ожидание выбора собеседника</span>
        </div>

        <button id="readyToggleBtn" type="button" class="btn primary full" disabled>
          Готов к звонку
        </button>
      </div>
    </div>
  </section>

  <!-- 3. Экран звонка -->
  <section id="callScreen" class="screen">
    <div class="card">
      <div class="call-header">
        <h2>В звонке с <span id="callPeerName">собеседником</span></h2>
        <p id="callConnectionState" class="muted">Установка соединения...</p>
      </div>

      <div class="videos-grid">
        <div class="video-box">
          <video id="remoteVideo" autoplay playsinline></video>
          <span class="video-label">Собеседник</span>
        </div>
        <div class="video-box">
          <video id="localVideo" autoplay muted playsinline></video>
          <span class="video-label">Вы</span>
        </div>
      </div>

      <div class="call-controls">
        <button id="muteBtn" type="button" class="btn">Выключить микрофон</button>
        <button id="cameraBtn" type="button" class="btn">Выключить камеру</button>
        <button id="hangupBtn" type="button" class="btn danger">Завершить звонок</button>
      </div>
    </div>
  </section>

  <!-- 4. Модальное окно ошибок -->
  <div id="errorModal" class="modal" aria-hidden="true">
    <div class="modal-backdrop" id="modalBackdrop"></div>
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <h3 id="modalTitle">Ошибка</h3>
      <p id="modalMessage">Произошла ошибка.</p>
      <button id="modalCloseBtn" type="button" class="btn primary">Закрыть</button>
    </div>
  </div>

  <script src="vendor/socket.io.min.js"></script>
  <script type="module" src="js/app.js"></script>
</body>
</html>