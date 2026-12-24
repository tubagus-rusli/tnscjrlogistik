'use strict';

window.addEventListener('DOMContentLoaded', async () => {
  const status = document.getElementById('loginStatus');
  const mount = document.getElementById('clerkSignIn');
  try {
    const clerk = await window.PortalAuth.ready;
    if (new URLSearchParams(window.location.search).get('reason') === 'session') {
      status.textContent = 'Sesi Anda berakhir. Silakan masuk kembali.';
      status.hidden = false;
    }
    if (clerk.isSignedIn) {
      window.location.replace('/index.html');
      return;
    }
    clerk.mountSignIn(mount, {
      forceRedirectUrl: '/index.html',
      signUpUrl: '/403.html?reason=registration-disabled',
      appearance: { variables: { colorPrimary: '#1f2937', colorText: '#111827', colorBackground: '#ffffff', borderRadius: '0.65rem', fontFamily: 'Inter, system-ui, sans-serif' } },
    });
  } catch (error) {
    status.textContent = error.message || 'Login gagal dimuat. Coba muat ulang halaman.';
    status.classList.remove('alert-info');
    status.classList.add('alert-danger');
    status.hidden = false;
  }
});
