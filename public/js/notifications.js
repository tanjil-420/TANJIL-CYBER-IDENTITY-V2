'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const icons = { message: '✉', 'skill-review': '⚑', 'challenge-review': '🏆', system: '✦' };
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { location.replace('/'); throw new Error('Please sign in.'); }
    if (!response.ok) throw new Error(data.error || 'Unable to load notifications.');
    return data;
  }
  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  async function load() {
    try {
      const data = await api('/api/notifications');
      const rows = data.notifications || [];
      $('notificationCount').textContent = `${data.unreadCount || 0} UNREAD · ${rows.length} RECENT ACTIVITY ITEMS`;
      $('notificationList').innerHTML = rows.map(item => {
        const href = typeof item.href === 'string' && item.href.startsWith('/') && !item.href.startsWith('//') ? item.href : '#';
        return `<article class="notification-item ${item.is_read ? '' : 'unread'}" data-id="${esc(item.id)}"><div class="notification-icon">${icons[item.notification_type] || '✦'}</div><div><a href="${esc(href)}" data-open-notification><strong>${esc(item.title)}</strong><p>${esc(item.body)}</p></a><time datetime="${esc(item.created_at)}">${esc(new Date(item.created_at).toLocaleString())}</time></div>${item.is_read ? '<span aria-label="Read">✓</span>' : '<span class="notification-unread" aria-label="Unread"></span>'}</article>`;
      }).join('') || '<p class="notification-empty">You are all caught up. New messages and reviews will appear here.</p>';
    } catch (error) { $('notificationList').textContent = error.message; }
  }
  $('notificationList').addEventListener('click', async event => {
    const link = event.target.closest('[data-open-notification]'); if (!link) return;
    const card = link.closest('[data-id]');
    if (!card || !card.classList.contains('unread')) return;
    event.preventDefault();
    try { await api(`/api/notifications/${encodeURIComponent(card.dataset.id)}/read`, { method: 'PATCH', body: '{}' }); }
    catch { /* Navigation remains available even if marking as read fails. */ }
    location.href = link.getAttribute('href') || '/notifications.html';
  });
  $('markAllRead').addEventListener('click', async () => {
    const button = $('markAllRead'); button.disabled = true;
    try { await api('/api/notifications/read-all', { method: 'POST', body: '{}' }); await load(); }
    catch (error) { $('notificationCount').textContent = error.message; }
    finally { button.disabled = false; }
  });
  load();
})();
