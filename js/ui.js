function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function createUI(els) {
  function showScreen(name) {
    els.authScreen.classList.toggle('active', name === 'auth');
    els.lobbyScreen.classList.toggle('active', name === 'lobby');
    els.callScreen.classList.toggle('active', name === 'call');
  }

  function showModal(title, message) {
    els.modalTitle.textContent = title;
    els.modalMessage.textContent = message;
    els.errorModal.classList.add('open');
    els.errorModal.setAttribute('aria-hidden', 'false');
  }

  function closeModal() {
    els.errorModal.classList.remove('open');
    els.errorModal.setAttribute('aria-hidden', 'true');
  }

  function setAuthMode(mode) {
    els.tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === mode));
    els.authSubmitBtn.textContent = mode === 'login' ? 'Войти' : 'Зарегистрироваться';
    els.authFeedback.textContent = '';
    els.authFeedback.className = 'feedback';
  }

  function setAuthFeedback(text, isSuccess = false) {
    els.authFeedback.textContent = text;
    els.authFeedback.className = isSuccess ? 'feedback success' : 'feedback';
  }

  function setSocketConnected(connected) {
    els.socketBadge.textContent = connected ? 'Онлайн' : 'Отключено';
    els.socketBadge.className = 'pill ' + (connected ? 'online' : 'offline');
  }

  function setPairStatus(mode, text) {
    els.pairStatusBox.className = 'status-banner ' + mode;
    els.pairStatusText.textContent = text;
  }

  function updateReadyButton({ enabled, ready }) {
    els.readyToggleBtn.disabled = !enabled;
    els.readyToggleBtn.classList.toggle('active-ready', !!ready);
    els.readyToggleBtn.textContent = ready ? 'Отменить готовность' : 'Готов к звонку';
  }

  function renderUsersList({ users, currentUserId, selectedPeerId, onSelect }) {
    els.usersList.innerHTML = '';
    const items = users.filter((u) => u.id !== currentUserId);

    if (!items.length) {
      els.usersList.innerHTML = '<li class="muted">Других пользователей пока нет.</li>';
      return;
    }

    items.forEach((user) => {
      const li = document.createElement('li');
      li.className = 'user-item' + (user.id === selectedPeerId ? ' selected' : '');
      const isOnline = user.status === 'online';

      li.innerHTML = `
        <span>${escapeHtml(user.username)}</span>
        <span class="pill ${isOnline ? 'online' : 'offline'}">${isOnline ? 'Онлайн' : 'Офлайн'}</span>
      `;
      li.addEventListener('click', () => onSelect(user));
      els.usersList.appendChild(li);
    });
  }

  return {
    showScreen,
    showModal,
    closeModal,
    setAuthMode,
    setAuthFeedback,
    setSocketConnected,
    setPairStatus,
    updateReadyButton,
    renderUsersList
  };
}