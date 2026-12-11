export const byId = (id) => document.getElementById(id);
const colors = ['#48664c', '#97543f', '#696147', '#4b6873', '#66576c'];

export function applyAvatarElement(el, name, profile = {}) {
  const initials = [...(name.trim() || '?')][0].toUpperCase();
  el.textContent = profile.image ? '' : initials;
  el.style.backgroundColor = profile.color || colors[initials.codePointAt(0) % colors.length];
  el.style.backgroundImage = profile.image ? 'url("' + profile.image + '")' : '';
}

export function showScreen(name) {
  const target = byId(name + 'Screen');
  if (target.classList.contains('active')) return;
  document
    .querySelectorAll('.screen')
    .forEach((section) => section.classList.toggle('active', section === target));
  window.scrollTo({ top: 0, behavior: 'instant' });
  const title = target.querySelector('h1');
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

export function openDialog(id) {
  const dialog = byId(id);
  if (!dialog.open) dialog.showModal();
}
export function showError(title, message) {
  byId('errorTitle').textContent = title;
  byId('errorMessage').textContent = message;
  openDialog('errorDialog');
}

export function renderUsers(users, state) {
  const list = byId('usersList');
  const focusKey = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  list.replaceChildren();
  if (!users.length) {
    const row = document.createElement('li');
    row.className = 'empty';
    row.textContent = state.emptyText;
    list.append(row);
    return;
  }
  for (const user of users) {
    const online = user.status === 'online' && state.connected;
    const mine = state.readyId === user.id;
    const row = document.createElement('li');
    row.className = 'user-row' + (user.id === state.selectedId ? ' selected' : '');
    const choose = document.createElement('button');
    choose.type = 'button';
    choose.className = 'user-select';
    choose.dataset.key = 'select-' + user.id;
    choose.setAttribute('aria-pressed', String(user.id === state.selectedId));
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    applyAvatarElement(avatar, user.username);
    const label = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = user.username;
    const status = document.createElement('small');
    status.textContent = !state.connected ? 'Статус уточняется' : online ? 'Онлайн' : 'Офлайн';
    if (online && state.incoming.has(user.id)) status.textContent += ' · Готов к звонку с вами';
    label.append(name, status);
    choose.append(avatar, label);
    choose.onclick = () => state.select(user.id);
    row.append(choose);
    if (online) {
      const toggle = document.createElement('button');
      toggle.className = 'switch';
      toggle.dataset.key = 'ready-' + user.id;
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', String(mine));
      toggle.setAttribute('aria-label', 'Готов к звонку с ' + user.username);
      toggle.textContent = mine ? 'Готовность' : 'Готов к звонку';
      toggle.onclick = () => state.toggle(user.id);
      row.append(toggle);
    }
    list.append(row);
  }
  if (focusKey)
    list.querySelector('[data-key="' + CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
}
