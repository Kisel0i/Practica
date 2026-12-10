import { createCallSession } from './call-session.js';
import {
  saveToken,
  loadToken,
  clearToken,
  parseUserFromToken,
  validateCredentials,
  submitAuth
} from './auth.js';
import { createUI } from './ui.js';

const API_BASE = document.body.dataset.apiBase || 'http://localhost:5000';

const els = {
  authScreen: document.getElementById('authScreen'),
  lobbyScreen: document.getElementById('lobbyScreen'),
  callScreen: document.getElementById('callScreen'),
  authForm: document.getElementById('authForm'),
  authUsername: document.getElementById('authUsername'),
  authPassword: document.getElementById('authPassword'),
  authSubmitBtn: document.getElementById('authSubmitBtn'),
  authFeedback: document.getElementById('authFeedback'),
  tabButtons: document.querySelectorAll('.tab-btn'),
  currentUserName: document.getElementById('currentUserName'),
  socketBadge: document.getElementById('socketBadge'),
  logoutBtn: document.getElementById('logoutBtn'),
  refreshUsersBtn: document.getElementById('refreshUsersBtn'),
  usersList: document.getElementById('usersList'),
  selectedPeerLabel: document.getElementById('selectedPeerLabel'),
  pairStatusBox: document.getElementById('pairStatusBox'),
  pairStatusText: document.getElementById('pairStatusText'),
  readyToggleBtn: document.getElementById('readyToggleBtn'),
  callPeerName: document.getElementById('callPeerName'),
  callConnectionState: document.getElementById('callConnectionState'),
  localVideo: document.getElementById('localVideo'),
  remoteVideo: document.getElementById('remoteVideo'),
  muteBtn: document.getElementById('muteBtn'),
  cameraBtn: document.getElementById('cameraBtn'),
  hangupBtn: document.getElementById('hangupBtn'),
  errorModal: document.getElementById('errorModal'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  modalTitle: document.getElementById('modalTitle'),
  modalMessage: document.getElementById('modalMessage'),
  modalCloseBtn: document.getElementById('modalCloseBtn')
};

const ui = createUI(els);

let authMode = 'login';
let currentUser = null;
let session = null;
let usersMap = new Map();
let selectedPeerId = null;
let isReady = false;

function refreshUsersView() {
  ui.renderUsersList({
    users: [...usersMap.values()],
    currentUserId: currentUser ? currentUser.id : null,
    selectedPeerId,
    onSelect(user) {
      if (selectedPeerId === user.id) return;
      if (isReady && selectedPeerId && session) {
        session.cancelReady(selectedPeerId);
        isReady = false;
      }
      selectedPeerId = user.id;
      els.selectedPeerLabel.textContent = `Выбран собеседник: ${user.username}`;
      ui.setPairStatus('idle', 'Нажмите «Готов к звонку»');
      ui.updateReadyButton({ enabled: true, ready: false });
      refreshUsersView();
    }
  });
}

async function fetchAndRenderUsers() {
  if (!session) return;
  try {
    const list = await session.fetchUsers();
    list.forEach((u) => {
      const prev = usersMap.get(u.id);
      usersMap.set(u.id, {
        id: u.id,
        username: u.username,
        status: u.status || (prev ? prev.status : 'offline')
      });
    });
    refreshUsersView();
  } catch (err) {
    ui.showModal('Ошибка загрузки списка', err.message);
  }
}

function startUserSession(token, userInfo) {
  currentUser = userInfo;
  usersMap.clear();
  selectedPeerId = null;
  isReady = false;

  els.currentUserName.textContent = userInfo.username;
  els.selectedPeerLabel.textContent = 'Выберите пользователя в списке слева.';
  ui.setPairStatus('idle', 'Ожидание выбора собеседника');
  ui.updateReadyButton({ enabled: false, ready: false });
  ui.showScreen('lobby');

  session = createCallSession({
    apiBase: API_BASE,
    token,
    handlers: {
      onState(st) {
        ui.setSocketConnected(st.connected);
        if (st.inCall) {
          const peer = usersMap.get(st.activePeerId);
          els.callPeerName.textContent = peer ? peer.username : `ID ${st.activePeerId}`;
          ui.setPairStatus('in_call', 'В звонке');
          ui.showScreen('call');
        } else {
          ui.showScreen('lobby');
        }
        els.muteBtn.textContent = st.muted ? 'Включить микрофон' : 'Выключить микрофон';
        els.cameraBtn.textContent = st.cameraOff ? 'Включить камеру' : 'Выключить камеру';
      },
      onLocalStream(stream) {
        els.localVideo.srcObject = stream;
        els.cameraBtn.disabled = !stream || !session.hasVideo();
      },
      onRemoteStream(stream) {
        els.remoteVideo.srcObject = stream;
      },
      onPairStatus(data) {
        if (data.state === 'both_ready' || data.readyCount >= 2) {
          ui.setPairStatus('both_ready', 'Оба готовы');
        } else if (data.readyCount === 1) {
          ui.setPairStatus('waiting', 'Ожидание ответа');
        } else {
          ui.setPairStatus('idle', 'Готовность не отмечена');
        }
      },
      onUserStatus({ userId, status }) {
        const id = Number(userId);
        const existing = usersMap.get(id);
        usersMap.set(id, {
          id,
          username: existing ? existing.username : `Пользователь #${id}`,
          status
        });
        refreshUsersView();
      },
      onMuteChange(enabled) {
        els.muteBtn.textContent = enabled ? 'Выключить микрофон' : 'Включить микрофон';
      },
      onCameraChange(enabled) {
        els.cameraBtn.textContent = enabled ? 'Выключить камеру' : 'Включить камеру';
      },
      onConnected() {
        els.callConnectionState.textContent = 'Соединение установлено';
        fetchAndRenderUsers();
      },
      onCallEnded(reason) {
        isReady = false;
        ui.updateReadyButton({ enabled: !!selectedPeerId, ready: false });
        ui.setPairStatus('idle', 'Звонок завершён');
        ui.showScreen('lobby');

        if (reason === 'peer') {
          ui.showModal('Звонок завершён', 'Собеседник завершил звонок.');
        } else if (reason === 'disconnect') {
          ui.showModal('Обрыв связи', 'Соединение оборвалось, звонок завершён.');
        }
      },
      onError({ code, message }) {
        if (code === 'NotConnected' || code === 'SocketError') {
          clearToken();
        }
        ui.showModal(`Ошибка (${code})`, message);
      }
    }
  });

  session.connect();
  fetchAndRenderUsers();
}

els.tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    authMode = btn.dataset.tab;
    ui.setAuthMode(authMode);
  });
});

els.authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = els.authUsername.value;
  const password = els.authPassword.value;

  const validationError = validateCredentials(username, password);
  if (validationError) {
    ui.setAuthFeedback(validationError);
    return;
  }

  els.authSubmitBtn.disabled = true;
  ui.setAuthFeedback('');

  try {
    const data = await submitAuth(API_BASE, authMode, username, password);
    if (authMode === 'register') {
      authMode = 'login';
      ui.setAuthMode('login');
      ui.setAuthFeedback('Регистрация успешна. Теперь войдите.', true);
      return;
    }

    saveToken(data.token);
    startUserSession(data.token, data.user);
  } catch (err) {
    ui.setAuthFeedback(err.message);
  } finally {
    els.authSubmitBtn.disabled = false;
  }
});

els.refreshUsersBtn.addEventListener('click', fetchAndRenderUsers);

els.readyToggleBtn.addEventListener('click', () => {
  if (!session || !selectedPeerId) return;

  if (!isReady) {
    if (session.setReady(selectedPeerId)) {
      isReady = true;
      ui.setPairStatus('waiting', 'Ожидание ответа');
    }
  } else {
    session.cancelReady(selectedPeerId);
    isReady = false;
    ui.setPairStatus('idle', 'Готовность отменена');
  }
  ui.updateReadyButton({ enabled: true, ready: isReady });
});

els.muteBtn.addEventListener('click', () => session && session.toggleMute());
els.cameraBtn.addEventListener('click', () => session && session.toggleCamera());
els.hangupBtn.addEventListener('click', () => session && session.hangup('me'));

els.logoutBtn.addEventListener('click', () => {
  if (session) {
    session.logout();
    session = null;
  }
  clearToken();
  currentUser = null;
  selectedPeerId = null;
  isReady = false;
  ui.showScreen('auth');
});

els.modalCloseBtn.addEventListener('click', ui.closeModal);
els.modalBackdrop.addEventListener('click', ui.closeModal);

window.addEventListener('beforeunload', () => {
  if (session) session.logout();
});

const savedToken = loadToken();
const restoredUser = parseUserFromToken(savedToken);
if (savedToken && restoredUser) {
  startUserSession(savedToken, restoredUser);
} else {
  clearToken();
  ui.showScreen('auth');
}