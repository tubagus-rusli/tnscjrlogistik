'use strict';

(() => {
  const loading = document.getElementById('activity-loading');
  const errorBox = document.getElementById('activity-error');
  const empty = document.getElementById('activity-empty');
  const tableWrap = document.getElementById('activity-table-wrap');
  const tbody = document.getElementById('activity-rows');
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

  async function load() {
    try {
      const response = await window.PortalAuth.fetch('/.netlify/functions/activity-log?limit=100');
      const result = await response.json();
      if (!response.ok || result.status !== 'success') throw new Error(result.message || 'Activity Log gagal dimuat.');
      const records = Array.isArray(result.data) ? result.data : [];
      loading.hidden = true;
      if (!records.length) { empty.hidden = false; return; }
      tbody.innerHTML = records.map((item) => `<tr><td>${escapeHtml(new Date(item.created_at).toLocaleString('id-ID'))}</td><td>${escapeHtml(item.actor_clerk_user_id)}</td><td>${escapeHtml(item.actor_role)}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.module)}</td><td>${escapeHtml(item.record_identifier || '—')}</td><td>${escapeHtml(item.status)}</td></tr>`).join('');
      tableWrap.hidden = false;
    } catch (error) {
      loading.hidden = true;
      errorBox.textContent = error.message || 'Activity Log gagal dimuat.';
      errorBox.hidden = false;
    }
  }
  document.addEventListener('DOMContentLoaded', () => load(), { once: true });
})();
