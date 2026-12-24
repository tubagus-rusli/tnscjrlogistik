'use strict';

const ROLE_PERMISSIONS = Object.freeze({
  super_admin: new Set(['daily:read', 'raw:update', 'activity:read', 'users:manage']),
  admin: new Set(['daily:read', 'raw:update', 'activity:read']),
  operator: new Set(['daily:read', 'raw:update']),
  viewer: new Set(['daily:read']),
});

function getBearerToken(headers = {}) {
  const authorization = Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
  const match = String(authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function createAuthorizer({ verifySession, loadUser }) {
  return async (event, permission) => {
    const token = getBearerToken(event.headers);
    if (!token) return { ok: false, statusCode: 401, message: 'Sesi login diperlukan.' };

    let identity;
    try {
      identity = await verifySession(token, event);
    } catch (error) {
      if (['AUTH_CONFIG_MISSING', 'AUTH_VERIFY_UNAVAILABLE'].includes(error?.code)) {
        return { ok: false, statusCode: 503, message: 'Layanan autentikasi tidak tersedia saat ini.' };
      }
      return { ok: false, statusCode: 401, message: 'Sesi login tidak valid atau telah berakhir.' };
    }
    if (!identity?.userId) return { ok: false, statusCode: 401, message: 'Sesi login tidak valid atau telah berakhir.' };

    let user;
    try {
      user = await loadUser(identity.userId);
    } catch (error) {
      console.error('Authentication profile lookup failed:', error?.code || 'database_error');
      return { ok: false, statusCode: 503, message: 'Profil pengguna tidak dapat diverifikasi saat ini.' };
    }
    if (!user) return { ok: false, statusCode: 403, message: 'Akun belum terdaftar untuk portal ini.' };
    if (user.is_active !== true) return { ok: false, statusCode: 403, message: 'Akun pengguna tidak aktif.' };

    const permissions = ROLE_PERMISSIONS[user.role];
    if (!permissions || !permissions.has(permission)) {
      return { ok: false, statusCode: 403, message: 'Anda tidak memiliki izin untuk tindakan ini.' };
    }
    return { ok: true, user, identity };
  };
}

function requestUrl(event) {
  if (event.rawUrl) return event.rawUrl;
  const headers = event.headers || {};
  const getHeader = (name) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  const host = getHeader('host');
  if (!host) throw new Error('Request host unavailable');
  const protocol = getHeader('x-forwarded-proto') || 'https';
  const query = event.rawQuery ? `?${event.rawQuery}` : '';
  return `${protocol}://${host}${event.path || '/'}${query}`;
}

async function verifyClerkSession(token, event) {
  const { CLERK_SECRET_KEY, CLERK_PUBLISHABLE_KEY, CLERK_AUTHORIZED_PARTY } = process.env;
  if (!CLERK_SECRET_KEY || !CLERK_PUBLISHABLE_KEY || !CLERK_AUTHORIZED_PARTY) {
    const error = new Error('Authentication configuration unavailable');
    error.code = 'AUTH_CONFIG_MISSING';
    throw error;
  }
  const authorizedParties = CLERK_AUTHORIZED_PARTY.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!authorizedParties.length) throw new Error('Authentication origin configuration unavailable');

  const { createClerkClient } = require('@clerk/backend');
  const clerk = createClerkClient({ secretKey: CLERK_SECRET_KEY, publishableKey: CLERK_PUBLISHABLE_KEY });
  const request = new Request(requestUrl(event), {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  let state;
  try {
    state = await clerk.authenticateRequest(request, { authorizedParties });
  } catch (error) {
    if (error?.status >= 500 || error?.code === 'network_error') {
      const unavailable = new Error('Clerk verification service unavailable');
      unavailable.code = 'AUTH_VERIFY_UNAVAILABLE';
      throw unavailable;
    }
    throw error;
  }
  if (!state.isAuthenticated) return null;
  const auth = state.toAuth();
  return auth?.userId ? { userId: auth.userId, sessionId: auth.sessionId || null } : null;
}

async function loadNeonUser(clerkUserId) {
  if (!process.env.DATABASE_URL) {
    const error = new Error('Database configuration unavailable');
    error.code = 'DATABASE_CONFIG_MISSING';
    throw error;
  }
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(process.env.DATABASE_URL);
  const rows = await sql`
    SELECT id, clerk_user_id, email, full_name, role, is_active
    FROM users
    WHERE clerk_user_id = ${clerkUserId}
    LIMIT 1
  `;
  return rows[0] || null;
}

const authorize = createAuthorizer({ verifySession: verifyClerkSession, loadUser: loadNeonUser });

module.exports = { ROLE_PERMISSIONS, authorize, createAuthorizer, getBearerToken };
