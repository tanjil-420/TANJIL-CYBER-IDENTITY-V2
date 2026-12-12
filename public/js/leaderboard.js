'use strict';
(() => {
  const root = document.getElementById('leaderboardRows');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function load() {
    try {
      const response = await fetch('/api/leaderboard', { credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Leaderboard unavailable.');
      root.innerHTML = (data.leaderboard || []).map(row => {
        const avatar = typeof row.avatar_url === 'string' && (row.avatar_url.startsWith('/') || row.avatar_url.startsWith('https://') || row.avatar_url.startsWith('data:image/')) ? row.avatar_url : '';
        const image = avatar ? `<img class="leader-avatar" src="${esc(avatar)}" alt="">` : `<span class="leader-avatar leader-avatar-fallback">${esc((row.display_name || row.username || '?').charAt(0).toUpperCase())}</span>`;
        return `<article class="leader-row"><span class="leader-position">${Number(row.position)}</span>${image}<div class="leader-name"><strong>${esc(row.display_name || row.username)}</strong><small>@${esc(row.username)} · ${esc(row.rank_title || 'BEGINNER')}</small></div><div class="leader-metric"><strong>${Number(row.approved_challenges || 0)}</strong><small>PROJECTS</small></div><div class="leader-metric"><strong>${Number(row.achievement_count || 0)}</strong><small>BADGES</small></div></article>`;
      }).join('') || '<p class="leaderboard-empty">No public member rankings yet. Complete a challenge to appear here.</p>';
    } catch (error) { root.textContent = error.message; }
  }
  load();
})();
