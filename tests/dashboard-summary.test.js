'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { amount, coordinate, dateOnly, makeDashboardSummary } = require('../netlify/functions/_shared/dashboard-summary');
const { createAuthorizer } = require('../netlify/functions/_shared/auth');
const dashboardData = require('../netlify/functions/dashboard-data');

test('date parsing rejects invalid dates and handles Indonesian dates and Sheets serials', () => {
  assert.equal(dateOnly('23/12/2026'), '2026-12-23');
  assert.equal(dateOnly(46379), '2026-12-23');
  assert.equal(dateOnly('2026-02-30'), '');
  assert.equal(amount('Rp 1.250.000'), 1250000);
  assert.equal(amount('125,50'), 125.5);
  assert.equal(coordinate('', -90, 90), null);
  assert.equal(coordinate('91', -90, 90), null);
  assert.equal(coordinate('-6,8', -90, 90), -6.8);
});

test('dashboard filters delivery and deposits independently and sums matched plus unmatched deposits', () => {
  const raw = [
    { 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi  Santoso', 'Tanggal Kiriman': '2026-12-23', 'Status Aktual DO': 'Terkirim', 'Kode Toko': 'S01', 'Name of the ship-to party': 'Toko Satu' },
    { 'Nomor DO': 'DO-1', 'Nama Driver': 'Budi Santoso', 'Tanggal Kiriman': '2026-12-22', 'Status Aktual DO': 'Batal Total', 'Kode Toko': 'S01', 'Name of the ship-to party': 'Toko Satu' },
    { 'Nomor DO': 'DO-2', 'Nama Driver': 'Ani', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim', 'Kode Toko': 'S02', 'Name of the ship-to party': 'Toko Dua' },
    { 'Nomor DO': '', 'Nama Driver': 'Budi Santoso', 'Tanggal Kiriman': '2026-12-23' },
  ];
  const deposits = [
    { 'Tanggal Setor': '2026-12-22', 'Created By': 'budi santoso', 'Kode Toko': 'S03', 'Nama Toko': 'Toko Tiga', Total: 'Rp 1.250.000' },
    { 'Tanggal Setor': '2026-12-23', 'Created By': 'Orang Tak Dikenal', 'Kode Toko': 'S04', 'Nama Toko': 'Toko Empat', Total: '250.000' },
    { 'Tanggal Setor': '2026-12-24', 'Created By': 'Ani', 'Kode Toko': 'S05', Total: '999.000' },
    { 'Tanggal Setor': '2026-12-22', 'Created By': '', 'Kode Toko': '', Total: '50.000' },
  ];
  const result = makeDashboardSummary(raw, deposits, { deliveryStart: '2026-12-23', deliveryEnd: '2026-12-23', depositStart: '2026-12-22', depositEnd: '2026-12-23' });
  assert.equal(result.summary.totalDO, 1);
  assert.equal(result.summary.terkirim, 1);
  assert.equal(result.summary.totalDeposits, 1550000);
  assert.equal(result.summary.uniqueStores, 3);
  assert.equal(result.drivers.length, 1);
  assert.equal(result.drivers[0].name, 'Budi Santoso');
  assert.equal(result.drivers[0].totalDeposit, 1250000);
  assert.equal(result.unmatchedDeposits.length, 2);
  assert.equal(result.quality.invalidDeliveryDates, 0);
});

test('latest DO date is selected and a tie on latest date is flagged for manual review', () => {
  const raw = [
    { 'Nomor DO': 'D1', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Batal Total' },
    { 'Nomor DO': 'D1', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-21', 'Status Aktual DO': 'Terkirim' },
    { 'Nomor DO': 'D2', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-21', 'Status Aktual DO': 'Odd Status' },
    { 'Nomor DO': 'D2', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-21', 'Status Aktual DO': 'Terkirim' },
  ];
  const result = makeDashboardSummary(raw, [], { deliveryStart: '2026-12-20', deliveryEnd: '2026-12-21', depositStart: '2026-12-20', depositEnd: '2026-12-21' });
  assert.equal(result.summary.totalDO, 2);
  assert.equal(result.quality.duplicateNeedsReview, 1);
  assert.equal(result.quality.unknownStatuses, 1);
});

test('a duplicate whose newest date is outside the selected period is excluded from that period', () => {
  const raw = [
    { 'Nomor DO': 'D1', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-20', 'Status Aktual DO': 'Terkirim' },
    { 'Nomor DO': 'D1', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-21', 'Status Aktual DO': 'Terkirim' },
  ];
  const result = makeDashboardSummary(raw, [], { deliveryStart: '2026-12-20', deliveryEnd: '2026-12-20', depositStart: '2026-12-20', depositEnd: '2026-12-20' });
  assert.equal(result.summary.totalDO, 0);
});

test('invalid delivery dates, unknown statuses, missing store codes and inconsistent names are surfaced', () => {
  const raw = [
    { 'Nomor DO': 'D1', 'Nama Driver': 'A', 'Tanggal Kiriman': 'invalid', 'Status Aktual DO': 'Terkirim' },
    { 'Nomor DO': 'D2', 'Nama Driver': 'A', 'Tanggal Kiriman': '2026-12-23', 'Status Aktual DO': 'Status Aneh', 'Kode Toko': 'S1', 'Name of the ship-to party': 'Toko Baru' },
  ];
  const deposits = [{ 'Tanggal Setor': '2026-12-23', 'Created By': 'a', 'Kode Toko': 'S1', 'Nama Toko': 'Nama Lain', Total: 10 }];
  const result = makeDashboardSummary(raw, deposits, { deliveryStart: '2026-12-23', deliveryEnd: '2026-12-23', depositStart: '2026-12-23', depositEnd: '2026-12-23' });
  assert.equal(result.summary.sedangDikirim, 1);
  assert.equal(result.quality.invalidDeliveryDates, 1);
  assert.equal(result.quality.unknownStatuses, 1);
  assert.equal(result.quality.inconsistentStoreNames, 1);
});

test('driver known in Raw Data but without period DO remains visible with deposits', () => {
  const raw = [{ 'Nomor DO': 'OLDER', 'Nama Driver': 'Sari', 'Tanggal Kiriman': '2026-12-01' }];
  const deposits = [{ 'Tanggal Setor': '2026-12-23', 'Created By': 'SARI', 'Kode Toko': 'K1', Total: 100 }];
  const result = makeDashboardSummary(raw, deposits, { deliveryStart: '2026-12-23', deliveryEnd: '2026-12-23', depositStart: '2026-12-23', depositEnd: '2026-12-23' });
  assert.equal(result.drivers.length, 1);
  assert.equal(result.drivers[0].total, 0);
  assert.equal(result.drivers[0].totalDeposit, 100);
  assert.equal(result.unmatchedDeposits.length, 0);
});

test('all four roles with daily:read can access Dashboard and denied requests stop before Sheets', async () => {
  const profiles = ['super_admin', 'admin', 'operator', 'viewer'].map((role) => ({ id: role, clerk_user_id: role, role, is_active: true }));
  const authorize = createAuthorizer({ verifySession: async (token) => ({ userId: token }), loadUser: async (id) => profiles.find((user) => user.clerk_user_id === id) });
  for (const role of ['super_admin', 'admin', 'operator', 'viewer']) assert.equal((await authorize({ headers: { authorization: `Bearer ${role}` } }, 'daily:read')).ok, true);
  const response = await dashboardData.handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {} });
  assert.equal(response.statusCode, 401);
});
