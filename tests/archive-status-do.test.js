'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../assets/js/archive-status-do-model');
const { createAuthorizer } = require('../netlify/functions/_shared/auth');

const rows = Array.from({ length: 57 }, (_, index) => ({
  'No DO': `DO-${String(index + 1).padStart(3, '0')}`,
  'Nomor SO': `SO-${index + 1}`,
  'Kode Toko': `S${index % 8}`,
  'Nama Toko': index % 2 ? 'Toko Timur' : 'Toko Barat',
  Alamat: `Jalan ${index + 1}`,
  Salesman: index % 2 ? 'Andi' : 'Rina',
  Value: index * 1000,
  'Tanggal DO': index % 2 ? '2026-12-22' : '2026-12-23',
  'Tanggal PGI': '23/12/2026',
  Pengirim: 'Driver A',
  'Status DO': index % 3 ? 'Terkirim' : 'Batal',
  'Status Aktual DO': 'Terkirim',
  'Tanggal Aktual Kirim': '2026-12-24',
  'Reason Kirim Ulang': '',
  'Reason Batal': index % 3 ? '' : 'Toko tutup',
}));

test('archive model uses the existing archive date columns and Indonesia date formats', () => {
  assert.deepEqual(model.DATE_FIELDS, ['Tanggal DO', 'Tanggal PGI', 'Tanggal Aktual Kirim']);
  assert.equal(model.dateOnly('23/12/2026'), '2026-12-23');
  assert.equal(model.dateOnly('2026-02-30'), '');
});

test('archive search covers No DO, optional Nomor SO, driver, store and other archived fields', () => {
  assert.equal(model.filterRows(rows, { query: 'do-010' }).length, 1);
  assert.equal(model.filterRows(rows, { query: 'so-11' }).length, 1);
  assert.equal(model.filterRows(rows, { query: 'driver a' }).length, rows.length);
  assert.equal(model.filterRows(rows, { query: 'toko timur' }).length, 28);
  assert.equal(model.filterRows(rows, { query: 'toko tutup' }).length, 19);
});

test('archive date and Status DO filters use the selected actual fields', () => {
  const filtered = model.filterRows(rows, { date: '2026-12-23', dateField: 'Tanggal DO', status: 'Batal' });
  assert.ok(filtered.length > 0);
  assert.ok(filtered.every((row) => model.dateOnly(row['Tanggal DO']) === '2026-12-23' && row['Status DO'] === 'Batal'));
  assert.equal(model.filterRows(rows, { date: '2026-12-24', dateField: 'Tanggal Aktual Kirim' }).length, rows.length);
});

test('archive sorting supports text, numeric Value, and date columns', () => {
  assert.equal(model.sortRows(rows, 'Value', 'desc')[0].Value, 56000);
  assert.equal(model.sortRows(rows, 'Value', 'asc')[0].Value, 0);
  assert.equal(model.sortRows(rows, 'No DO', 'asc')[0]['No DO'], 'DO-001');
  assert.equal(model.sortRows(rows, 'Tanggal DO', 'desc')[0]['Tanggal DO'], '2026-12-23');
});

test('archive pagination supports configured page sizes and source count remains complete without filters', () => {
  assert.equal(model.filterRows(rows).length, rows.length);
  assert.equal(model.paginate(rows, 1, 25).rows.length, 25);
  assert.equal(model.paginate(rows, 2, 50).rows.length, 7);
  assert.equal(model.paginate(rows, 1, 100).rows.length, rows.length);
});

test('all four portal roles with daily:read may read Archive Status DO', async () => {
  const profiles = ['super_admin', 'admin', 'operator', 'viewer'].map((role) => ({ id: role, clerk_user_id: role, role, is_active: true }));
  const authorize = createAuthorizer({ verifySession: async (token) => ({ userId: token }), loadUser: async (id) => profiles.find((user) => user.clerk_user_id === id) });
  for (const role of ['super_admin', 'admin', 'operator', 'viewer']) assert.equal((await authorize({ headers: { authorization: `Bearer ${role}` } }, 'daily:read')).ok, true, role);
});
