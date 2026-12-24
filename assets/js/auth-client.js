'use strict';

(function () {
  const loginUrl = '/login.html';
  let clerkInstance;
  let profilePromise;

  function showAuthError(message) {
    document.querySelectorAll('[data-auth-error]').forEach((element) => {
      element.textContent = message;
      element.hidden = false;
    });
  }

  function loadScript(src, publishableKey) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.crossOrigin = 'anonymous';
      if (publishableKey) script.dataset.clerkPublishableKey = publishableKey;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Komponen autentikasi gagal dimuat. Periksa koneksi lalu muat ulang halaman.'));
      document.head.appendChild(script);
    });
  }

  async function loadClerk() {
    const response = await fetch('/.netlify/functions/config', { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok || !result.clerkPublishableKey) throw new Error(result.message || 'Konfigurasi login belum tersedia.');

    const clerkDomain = atob(result.clerkPublishableKey.split('_')[2]).slice(0, -1);
    if (!clerkDomain) throw new Error('Publishable key Clerk tidak valid.');
    await loadScript(`https://${clerkDomain}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await loadScript(`https://${clerkDomain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, result.clerkPublishableKey);
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
    clerkInstance = window.Clerk;
    return clerkInstance;
  }

  async function getProfile() {
    if (!profilePromise) {
      profilePromise = (async () => {
        const clerk = await window.PortalAuth.ready;
        if (!clerk.isSignedIn) {
          window.location.replace(loginUrl);
          throw new Error('Sesi login diperlukan.');
        }
        const token = await clerk.session.getToken();
        const response = await fetch('/.netlify/functions/me', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
        const result = await response.json();
        if (response.status === 401) {
          window.location.replace(`${loginUrl}?reason=session`);
          throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
        }
        if (!response.ok || result.status !== 'success') throw new Error(result.message || 'Profil pengguna tidak dapat dimuat.');
        return result.user;
      })().catch((error) => {
        profilePromise = null;
        throw error;
      });
    }
    return profilePromise;
  }

  window.PortalAuth = {
    ready: loadClerk().catch((error) => {
      showAuthError(error.message || 'Autentikasi tidak dapat dimuat.');
      throw error;
    }),
    async getProfile() { return getProfile(); },
    async fetch(url, options = {}) {
      const clerk = await window.PortalAuth.ready;
      if (!clerk.isSignedIn) {
        window.location.replace(loginUrl);
        throw new Error('Sesi login diperlukan.');
      }
      const token = await clerk.session.getToken();
      const headers = new Headers(options.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      const response = await fetch(url, { ...options, headers });
      if (response.status === 401) {
        window.location.replace(`${loginUrl}?reason=session`);
      }
      return response;
    },
    async signOut() {
      const clerk = await window.PortalAuth.ready;
      await clerk.signOut();
      window.location.replace(loginUrl);
    },
  };
})();
