'use strict';

(function () {
  const modules = [
    { id: 'dashboard', label: 'Dashboard', href: '/index.html', group: 'Daily Delivery' },
    { id: 'raw-data', label: 'Raw Data', href: '/raw-data.html', group: 'Daily Delivery' },
    { id: 'deposits', label: 'Setoran', href: '/setoran.html', group: 'Daily Delivery' },
    { id: 'archive-do', label: 'Archive Status DO', href: '/archive-status-do.html', group: 'Daily Delivery' },
    { id: 'archive-deposits', label: 'Archive Setoran', href: '/archive-setoran.html', group: 'Daily Delivery' },
    { id: 'expense-forms', label: 'Form Biaya', href: '/form-biaya.html', group: 'Daily Delivery' },
    { id: 'user-management', label: 'User Management', href: '/user-management.html', group: 'Administrasi', roles: ['super_admin'] },
    { id: 'activity-log', label: 'Activity Log', href: '/activity-log.html', group: 'Administrasi', roles: ['super_admin', 'admin'] },
  ];

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  function linkMarkup(module, current, role) {
    if (module.roles && !module.roles.includes(role)) return '';
    const active = module.id === current ? ' active' : '';
    return `<li class="nav-item${active}"><a class="nav-link" href="${module.href}"><span class="sidebar-icon"><span class="portal-nav-dot" aria-hidden="true"></span></span><span class="sidebar-text">${module.label}</span></a></li>`;
  }

  function renderSidebar(current, role) {
    const daily = modules.filter((module) => module.group === 'Daily Delivery').map((module) => linkMarkup(module, current, role)).join('');
    const admin = modules.filter((module) => module.group === 'Administrasi').map((module) => linkMarkup(module, current, role)).join('');
    return `<div class="sidebar-inner px-4 pt-3"><div class="d-flex align-items-center justify-content-between pb-4"><a class="navbar-brand m-0" href="/index.html"><img class="brand-logo" src="/assets/images/TNS.png" alt="TNS Logistics"></a><button class="btn btn-sm btn-gray-600 d-lg-none" type="button" data-bs-toggle="collapse" data-bs-target="#sidebarMenu" aria-label="Tutup navigasi">×</button></div><div class="nav-section-title">Daily Delivery</div><ul class="nav flex-column">${daily}</ul>${admin ? `<div class="nav-section-title mt-4">Administrasi</div><ul class="nav flex-column">${admin}</ul>` : ''}</div>`;
  }

  function renderNavbar(user) {
    const name = escapeHTML(user.fullName || user.email || 'Pengguna');
    const email = escapeHTML(user.email || '');
    const roleNames = { super_admin: 'Super Admin', admin: 'Admin', operator: 'Operator', viewer: 'Viewer' };
    return `<nav class="navbar navbar-top navbar-expand navbar-dashboard navbar-dark ps-0 pe-2 pb-0"><div class="container-fluid px-0"><button class="btn btn-gray-800 d-lg-none me-3" type="button" data-bs-toggle="collapse" data-bs-target="#sidebarMenu" aria-label="Buka navigasi"><span class="navbar-toggler-icon"></span></button><div class="d-flex align-items-center ms-auto"><div class="dropdown"><button class="btn btn-gray-800 dropdown-toggle d-flex align-items-center" data-bs-toggle="dropdown" aria-expanded="false"><span class="d-none d-md-inline me-2">${name}</span><span class="badge bg-secondary">${roleNames[user.role] || 'Pengguna'}</span></button><ul class="dropdown-menu dropdown-menu-end"><li><span class="dropdown-item-text small">${email}</span></li><li><hr class="dropdown-divider"></li><li><button class="dropdown-item text-danger" type="button" data-sign-out>Keluar</button></li></ul></div></div></div></nav>`;
  }

  async function start() {
    const current = document.body.dataset.portalPage || 'dashboard';
    const errorPanel = document.querySelector('[data-shell-error]');
    try {
      const user = await window.PortalAuth.getProfile();
      window.portalUser = user;
      const active = modules.find((module) => module.id === current);
      if (active?.roles && !active.roles.includes(user.role)) {
        window.location.replace('/403.html');
        return;
      }
      document.querySelector('[data-shell-sidebar]').innerHTML = renderSidebar(current, user.role);
      document.querySelector('[data-shell-navbar]').innerHTML = renderNavbar(user);
      document.querySelectorAll('[data-sign-out]').forEach((button) => button.addEventListener('click', () => window.PortalAuth.signOut()));
      document.body.classList.add('portal-ready');
      document.querySelectorAll('[data-shell-loading]').forEach((panel) => { panel.hidden = true; });
    } catch (error) {
      if (errorPanel) {
        errorPanel.textContent = error.message || 'Portal tidak dapat dimuat.';
        errorPanel.hidden = false;
      }
    }
  }

  window.addEventListener('DOMContentLoaded', start);
})();
