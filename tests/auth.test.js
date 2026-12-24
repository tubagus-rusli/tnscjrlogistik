'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuthorizer } = require('../netlify/functions/_shared/auth');
const dashboard = require('../netlify/functions/dashboard');

const users = {
  super_admin: { clerk_user_id: 'user_super', role: 'super_admin', is_active: true },
  admin: { clerk_user_id: 'user_admin', role: 'admin', is_active: true },
  operator: { clerk_user_id: 'user_operator', role: 'operator', is_active: true },
  viewer: { clerk_user_id: 'user_viewer', role: 'viewer', is_active: true },
  inactive: { clerk_user_id: 'user_inactive', role: 'admin', is_active: false },
};

function makeAuthorizer() {
  return createAuthorizer({
    verifySession: async (token) => {
      if (token === 'invalid') throw new Error('invalid token');
      return { userId: token };
    },
    loadUser: async (userId) => users[userId] || null,
  });
}

function event(token) {
  return { headers: token ? { authorization: `Bearer ${token}` } : {} };
}

test('request without a bearer token returns 401', async () => {
  const result = await makeAuthorizer()(event(), 'daily:read');
  assert.equal(result.statusCode, 401);
});

test('invalid Clerk session returns 401', async () => {
  const result = await makeAuthorizer()(event('invalid'), 'daily:read');
  assert.equal(result.statusCode, 401);
});

test('user absent from Neon returns 403', async () => {
  const result = await makeAuthorizer()(event('unknown'), 'daily:read');
  assert.equal(result.statusCode, 403);
});

test('inactive user returns 403', async () => {
  const result = await makeAuthorizer()(event('inactive'), 'daily:read');
  assert.equal(result.statusCode, 403);
});

test('Viewer cannot update Raw Data', async () => {
  const result = await makeAuthorizer()(event('viewer'), 'raw:update');
  assert.equal(result.statusCode, 403);
});

test('Operator can access Daily Delivery', async () => {
  const result = await makeAuthorizer()(event('operator'), 'daily:read');
  assert.equal(result.ok, true);
});

test('Super Admin, Admin, and Operator can update Raw Data while Viewer cannot', async () => {
  const authorize = makeAuthorizer();
  for (const role of ['super_admin', 'admin', 'operator']) assert.equal((await authorize(event(role), 'raw:update')).ok, true, role);
  assert.equal((await authorize(event('viewer'), 'raw:update')).statusCode, 403);
});

test('Operator cannot manage users', async () => {
  const result = await makeAuthorizer()(event('operator'), 'users:manage');
  assert.equal(result.statusCode, 403);
});

test('Admin can access Activity Log', async () => {
  const result = await makeAuthorizer()(event('admin'), 'activity:read');
  assert.equal(result.ok, true);
});

test('Viewer cannot access Activity Log', async () => {
  const result = await makeAuthorizer()(event('viewer'), 'activity:read');
  assert.equal(result.statusCode, 403);
});

test('Super Admin can access all defined permissions', async () => {
  const authorize = makeAuthorizer();
  for (const permission of ['daily:read', 'raw:update', 'activity:read', 'users:manage']) {
    assert.equal((await authorize(event('super_admin'), permission)).ok, true, permission);
  }
});

test('dashboard endpoint rejects requests before reading Google Sheets', async () => {
  const result = await dashboard.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {} });
  assert.equal(result.statusCode, 401);
  assert.equal(JSON.parse(result.body).status, 'error');
});
