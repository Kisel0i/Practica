const TOKEN_KEY = 'p2p_jwt_token';

export function saveToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function loadToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export function parseUserFromToken(token) {
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    if (!payload || !payload.id) return null;
    return {
      id: Number(payload.id),
      username: payload.username || `Пользователь #${payload.id}`
    };
  } catch {
    return null;
  }
}

export function validateCredentials(username, password) {
  if (!username.trim()) {
    return 'Введите логин.';
  }
  if (password.length < 4) {
    return 'Пароль должен быть не короче 4 символов.';
  }
  return null;
}

export async function submitAuth(apiBase, mode, username, password) {
  const endpoint = mode === 'login' ? '/api/login' : '/api/register';
  const res = await fetch(`${apiBase}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: username.trim(),
      password
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Ошибка при обращении к серверу');
  }
  return data;
}