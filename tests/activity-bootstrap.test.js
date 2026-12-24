'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuthorizer } = require('../netlify/functions/_shared/auth');
const { createActivityService } = require('../netlify/functions/_shared/activity');
const { updateRawDelivery } = require('../netlify/functions/_shared/raw-delivery');
const { issueRawRecordToken, verifyRawRecordToken } = require('../netlify/functions/_shared/raw-record-token');
const { provisionFirstSuperAdmin } = require('../scripts/provision-super-admin');

const clerkUser = { id: 'user_abcdefgh1234', emailAddresses: [{ id: 'email_1', emailAddress: 'owner@example.test' }], primaryEmailAddressId: 'email_1', firstName: 'Owner', lastName: 'Test' };
const profile = { id: 8, clerk_user_id: clerkUser.id, role: 'admin', is_active: true };
process.env.CLERK_SECRET_KEY = 'mock-only-clerk-secret';
function operatorAccess() { return { identity: { userId: clerkUser.id }, user: { id: 1, clerk_user_id: clerkUser.id, role: 'operator', is_active: true } }; }
function tokenFor(access, rowNumber = 2, doNumber = 'DO-1') { return issueRawRecordToken(access, rowNumber, doNumber); }
function fakeTransaction({ superadmins = [], existingProfile = [] } = {}) {
  const state = { superadmins: [...superadmins], existingProfile: [...existingProfile], inserts: 0 };
  return { state, withTransaction: async (fn) => fn({ query: async (query, params = []) => {
    if (query.includes('pg_advisory_xact_lock')) return { rows: [] };
    if (query.includes("WHERE role = 'super_admin'")) return { rows: state.superadmins };
    if (query.includes('WHERE clerk_user_id = $1')) return { rows: state.existingProfile };
    if (query.includes('INSERT INTO users')) { state.inserts += 1; state.superadmins.push({ clerk_user_id: params[0], is_active: true }); return { rows: [] }; }
    throw new Error('Unexpected query');
  } }) };
}

test('first bootstrap creates one verified active Super Admin', async () => {
  const tx = fakeTransaction();
  const result = await provisionFirstSuperAdmin({ clerkUserId: clerkUser.id, confirmation: clerkUser.id, getClerkUser: async () => clerkUser, withTransaction: tx.withTransaction });
  assert.equal(result.status, 'provisioned');
  assert.equal(tx.state.inserts, 1);
});

test('repeat bootstrap for same active Super Admin is idempotent', async () => {
  const tx = fakeTransaction({ superadmins: [{ clerk_user_id: clerkUser.id, is_active: true }] });
  const result = await provisionFirstSuperAdmin({ clerkUserId: clerkUser.id, confirmation: clerkUser.id, getClerkUser: async () => clerkUser, withTransaction: tx.withTransaction });
  assert.equal(result.status, 'already_provisioned');
  assert.equal(tx.state.inserts, 0);
});

test('unconfirmed user cannot bootstrap a Super Admin', async () => {
  const tx = fakeTransaction();
  await assert.rejects(provisionFirstSuperAdmin({ clerkUserId: clerkUser.id, confirmation: 'user_other12345', getClerkUser: async () => clerkUser, withTransaction: tx.withTransaction }));
  assert.equal(tx.state.inserts, 0);
});

test('bootstrap refuses to elevate an existing regular profile', async () => {
  const tx = fakeTransaction({ existingProfile: [{ id: 8, role: 'viewer' }] });
  await assert.rejects(provisionFirstSuperAdmin({ clerkUserId: clerkUser.id, confirmation: clerkUser.id, getClerkUser: async () => clerkUser, withTransaction: tx.withTransaction }));
  assert.equal(tx.state.inserts, 0);
});

test('bootstrap refuses to create another Super Admin after first provisioning', async () => {
  const tx = fakeTransaction({ superadmins: [{ clerk_user_id: 'user_existing1234', is_active: true }] });
  await assert.rejects(provisionFirstSuperAdmin({ clerkUserId: clerkUser.id, confirmation: clerkUser.id, getClerkUser: async () => clerkUser, withTransaction: tx.withTransaction }));
  assert.equal(tx.state.inserts, 0);
});

test('Activity Log actor comes from verified Neon profile, not request supplied identity', async () => {
  let inserted;
  const activity = createActivityService({ insertPending: async (values) => { inserted = values; return { id: 3, action: values.action, module: values.module, record_identifier: values.recordIdentifier, metadata: values.metadata, status: 'pending' }; }, findByKey: async () => null, finish: async () => true, list: async () => [] });
  const authorize = createAuthorizer({ verifySession: async () => ({ userId: clerkUser.id }), loadUser: async () => profile });
  const access = await authorize({ headers: { authorization: 'Bearer verified', actor: 'attacker' } }, 'raw:update');
  await activity.begin(access, { action: 'raw_data.updated', module: 'daily_delivery', recordIdentifier: 'DO-1', metadata: {} }, 'key-1');
  assert.equal(inserted.actorClerkUserId, clerkUser.id);
  assert.equal(inserted.actorRole, 'admin');
});

test('Activity Log rejects a Neon profile that does not match verified session identity', async () => {
  const activity = createActivityService({ insertPending: async () => { throw new Error('should not write'); }, findByKey: async () => null, finish: async () => true, list: async () => [] });
  await assert.rejects(activity.begin({ identity: { userId: 'user_verified' }, user: profile }, { action: 'test', module: 'test' }, 'key'));
});

test('Raw Data update writes an audit event with trusted actor', async () => {
  const writes = [];
  const activity = { begin: async (actor, entry) => { writes.push({ actor, entry }); return { id: 12, duplicate: false }; }, finish: async (id, status) => writes.push({ id, status }) };
  const row = { rowNumber: 2, 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', save: async () => { row.saved = true; } };
  const access = operatorAccess();
  const outcome = await updateRawDelivery({ access, payload: { action: 'updateRawDelivery', rowNumber: 2, doNumber: 'DO-1', recordToken: tokenFor(access), driverName: 'Budi', deliveryDate: '2026-12-21', deliveryStatus: 'Batal Sebagian' }, idempotencyKey: 'raw-1', rows: [row], activity });
  assert.equal(outcome.statusCode, 200);
  assert.equal(writes[0].actor.user.clerk_user_id, clerkUser.id);
  assert.equal(writes[0].entry.action, 'raw_data.updated');
  assert.deepEqual(writes[1], { id: 12, status: 'succeeded' });
});

test('Raw Data record token is bound to user, row, DO, and expiry', () => {
  const access = operatorAccess();
  const token = issueRawRecordToken(access, 2, 'DO-1', 1000);
  assert.equal(verifyRawRecordToken(access, token, 2, 'DO-1', 1001), true);
  assert.equal(verifyRawRecordToken(access, token, 3, 'DO-1', 1001), false);
  assert.equal(verifyRawRecordToken(access, token, 2, 'DO-2', 1001), false);
  assert.equal(verifyRawRecordToken({ ...access, identity: { userId: 'user_other' } }, token, 2, 'DO-1', 1001), false);
  assert.equal(verifyRawRecordToken(access, token, 2, 'DO-1', 31 * 60 * 1000), false);
});

test('Raw Data permits edits to each of the three approved fields', async () => {
  const access = operatorAccess();
  const driverRow = { rowNumber: 2, 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', save: async () => {} };
  const driverRosterRow = { rowNumber: 3, 'Nomor DO': 'DO-2', 'Nama Driver': 'Sari', save: async () => {} };
  const cases = [
    { field: 'Nama Driver', value: 'Sari', payload: { driverName: 'Sari', deliveryDate: '2026-12-20', deliveryStatus: 'Terkirim' } },
    { field: 'Tanggal Kiriman', value: '2026-12-21', payload: { driverName: 'Budi', deliveryDate: '2026-12-21', deliveryStatus: 'Terkirim' } },
    { field: 'Status Aktual DO', value: 'Batal Total', payload: { driverName: 'Budi', deliveryDate: '2026-12-20', deliveryStatus: 'Batal Total' } },
  ];
  for (const item of cases) {
    driverRow['Nama Driver'] = 'Budi'; driverRow['Tanggal Kiriman'] = '2026-12-20'; driverRow['Status Aktual DO'] = 'Terkirim';
    const result = await updateRawDelivery({ access, payload: { action: 'updateRawDelivery', rowNumber: 2, doNumber: 'DO-1', recordToken: tokenFor(access), ...item.payload }, idempotencyKey: `key-${item.field}`, rows: [driverRow, driverRosterRow], activity: { begin: async () => ({ id: 1 }), finish: async () => true } });
    assert.equal(result.statusCode, 200, item.field);
    assert.equal(driverRow[item.field], item.value, item.field);
  }
});

test('Raw Data update rejects altered record targets, invalid status, and extra fields', async () => {
  let saved = false;
  const row = { rowNumber: 2, 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', save: async () => { saved = true; } };
  const access = operatorAccess();
  const base = { action: 'updateRawDelivery', rowNumber: 2, doNumber: 'DO-1', recordToken: tokenFor(access), driverName: 'Budi', deliveryDate: '2026-12-21', deliveryStatus: 'Terkirim' };
  const activity = { begin: async () => ({ id: 1 }), finish: async () => true };
  const moved = await updateRawDelivery({ access, payload: { ...base, rowNumber: 3 }, rows: [row], activity });
  const extra = await updateRawDelivery({ access, payload: { ...base, 'Status DO': 'Terkirim' }, rows: [row], activity });
  const invalidStatus = await updateRawDelivery({ access, payload: { ...base, deliveryStatus: 'Unknown' }, rows: [row], activity });
  const invalidDriver = await updateRawDelivery({ access, payload: { ...base, driverName: 'Unknown Driver' }, rows: [row], activity });
  const invalidDate = await updateRawDelivery({ access, payload: { ...base, deliveryDate: '2026-02-30' }, rows: [row], activity });
  assert.equal(moved.statusCode, 409);
  assert.equal(extra.statusCode, 400);
  assert.equal(invalidStatus.statusCode, 400);
  assert.equal(invalidDriver.statusCode, 400);
  assert.equal(invalidDate.statusCode, 400);
  assert.equal(saved, false);
});

test('Operator and Viewer cannot read Activity Log; Admin and Super Admin can', async () => {
  const users = ['operator', 'viewer', 'admin', 'super_admin'].map((role) => ({ id: role, clerk_user_id: role, role, is_active: true }));
  const authorize = createAuthorizer({ verifySession: async (token) => ({ userId: token }), loadUser: async (id) => users.find((user) => user.clerk_user_id === id) });
  for (const role of ['operator', 'viewer']) assert.equal((await authorize({ headers: { authorization: `Bearer ${role}` } }, 'activity:read')).statusCode, 403);
  for (const role of ['admin', 'super_admin']) assert.equal((await authorize({ headers: { authorization: `Bearer ${role}` } }, 'activity:read')).ok, true);
});

test('audit insert failure prevents Raw Data save', async () => {
  const row = { rowNumber: 2, 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', save: async () => { throw new Error('must not be called'); } };
  const access = operatorAccess();
  const outcome = await updateRawDelivery({ access, payload: { action: 'updateRawDelivery', rowNumber: 2, doNumber: 'DO-1', recordToken: tokenFor(access), driverName: 'Budi', deliveryDate: '2026-12-21', deliveryStatus: 'Terkirim' }, idempotencyKey: 'key', rows: [row], activity: { begin: async () => { throw new Error('db unavailable'); }, finish: async () => true } });
  assert.equal(outcome.statusCode, 503);
  assert.equal(row['Tanggal Kiriman'], '2026-12-20');
});

test('audit finalization failure does not report operational success', async () => {
  const row = { rowNumber: 2, 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', save: async () => {} };
  const access = operatorAccess();
  const outcome = await updateRawDelivery({ access, payload: { action: 'updateRawDelivery', rowNumber: 2, doNumber: 'DO-1', recordToken: tokenFor(access), driverName: 'Budi', deliveryDate: '2026-12-21', deliveryStatus: 'Terkirim' }, idempotencyKey: 'key', rows: [row], activity: { begin: async () => ({ id: 2 }), finish: async () => false } });
  assert.equal(outcome.statusCode, 503);
});
