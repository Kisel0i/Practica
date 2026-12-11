const TOKEN_KEY = 'p2p_jwt_token';

// Импортируем сохранённую сессию старого интерфейса один раз.
// Дальше каждая вкладка может работать со своим аккаунтом.
export function loadToken() {
  try {
    const stored = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
    if (stored) saveToken(stored);
    return stored;
  } catch {
    return null;
  }
}
export function saveToken(token) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* При запрете хранилища текущая сессия действует до закрытия страницы. */
  }
}
export function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* Хранилище отключено браузером. */
  }
}
export function parseUserFromToken(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(part), (char) => char.charCodeAt(0));
    const { id, username, exp } = JSON.parse(new TextDecoder().decode(bytes));
    return Number(id) && typeof username === 'string' && exp * 1000 > Date.now() ? { id, username } : null;
  } catch {
    return null;
  }
}
export function validateCredentials(username, password, mode, confirmation) {
  if (!username.trim()) return ['authUsername', 'Введите логин.'];
  if (mode === 'register' && (username.trim().length < 3 || username.trim().length > 30)) {
    return ['authUsername', 'Логин должен содержать от 3 до 30 символов.'];
  }
  if (!password || (mode === 'register' && password.length < 4))
    return ['authPassword', 'Введите пароль длиной от 4 символов.'];
  if (mode === 'register' && confirmation !== password)
    return ['authPasswordConfirm', 'Пароли не совпадают. Повторите пароль.'];
  return null;
}
export async function submitAuth(base, mode, username, password) {
  let res;
  try {
    res = await fetch(base + '/api/' + mode, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username.trim(), password }),
    });
  } catch {
    throw new Error('Нет связи с сервером. Проверьте подключение и повторите попытку.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Сервер не смог обработать запрос.');
  if (mode === 'login' && (!data.token || !data.user)) throw new Error('Сервер не подтвердил вход.');
  return data;
}
