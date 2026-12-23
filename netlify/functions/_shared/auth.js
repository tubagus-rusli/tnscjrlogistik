const ROLE_VALUES = new Set(['super_admin', 'admin', 'operator', 'viewer']);

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

function unauthorized(message = 'Sesi tidak valid atau sudah berakhir.') {
  return { ok: false, response: json(401, { status: 'error', code: 'UNAUTHORIZED', message }) };
}

function forbidden(message = 'Anda tidak memiliki izin untuk mengakses fitur ini.') {
  return { ok: false, response: json(403, { status: 'error', code: 'FORBIDDEN', message }) };
}

function getBearerToken(event) {
  const headers = event.headers || {};
  const authorization = headers.authorization || headers.Authorization || '';
  const match = String(authorization).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function requireAuth(event, options = {}) {
  const token = getBearerToken(event);
  if (!token) return unauthorized('Token akses tidak ditemukan.');

  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Supabase authentication environment is incomplete.');
    return {
      ok: false,
      response: json(500, {
        status: 'error',
        code: 'AUTH_CONFIGURATION_ERROR',
        message: 'Konfigurasi autentikasi server belum lengkap.',
      }),
    };
  }

  const baseUrl = SUPABASE_URL.replace(/\/+$/, '');

  try {
    // Ask Supabase Auth to validate the access token; do not trust decoded JWT claims.
    const userResponse = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!userResponse.ok) return unauthorized();
    const user = await userResponse.json();
    if (!user?.id) return unauthorized();

    // Read the authoritative role and account status from the server-only profile table.
    const profileUrl = new URL(`${baseUrl}/rest/v1/profiles`);
    profileUrl.searchParams.set('select', 'id,email,full_name,role,is_active,must_change_password');
    profileUrl.searchParams.set('id', `eq.${user.id}`);

    const profileResponse = await fetch(profileUrl, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });

    if (!profileResponse.ok) {
      console.error('Supabase profile lookup failed:', profileResponse.status);
      return {
        ok: false,
        response: json(503, {
          status: 'error',
          code: 'PROFILE_LOOKUP_FAILED',
          message: 'Profil akun gagal diverifikasi. Silakan coba kembali.',
        }),
      };
    }

    const profiles = await profileResponse.json();
    const profile = Array.isArray(profiles) ? profiles[0] : null;
    if (!profile || !ROLE_VALUES.has(profile.role)) {
      return forbidden('Profil atau role akun belum terdaftar dengan benar.');
    }
    if (profile.is_active !== true) {
      return forbidden('Akun ini tidak aktif. Hubungi Super Admin.');
    }
    if (profile.must_change_password === true && options.allowPasswordChange !== true) {
      return forbidden('Anda harus mengganti password sementara sebelum menggunakan portal.');
    }

    const allowedRoles = options.allowedRoles;
    if (Array.isArray(allowedRoles) && !allowedRoles.includes(profile.role)) {
      return forbidden();
    }

    return { ok: true, user, profile };
  } catch (error) {
    console.error('Supabase authentication request failed:', error?.message || 'Unknown error');
    return {
      ok: false,
      response: json(503, {
        status: 'error',
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Layanan autentikasi sedang tidak tersedia. Silakan coba kembali.',
      }),
    };
  }
}

module.exports = { requireAuth, json };
