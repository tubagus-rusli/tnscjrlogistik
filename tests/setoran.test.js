'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { amount, dateOnly, filterRows, paginate, sortRows, summarize } = require('../assets/js/setoran-model');
const { makeDashboardSummary } = require('../netlify/functions/_shared/dashboard-summary');

const deposits = [
  { 'Tanggal Setor': '2026-12-22', 'Created By': ' Budi Santoso ', 'Kode Toko': 'S01', 'Nama Toko': 'Toko Satu', 'No DO': 'DO-1', 'Tipe Pembayaran': 'Transfer', 'Value Batal/CN': 'Rp 50.000', 'Value Transfer': '1.200.000', Total: '1.250.000', 'Created At': '2026-12-22 10:00:00' },
  { 'Tanggal Setor': '23/12/2026', 'Created By': 'Sari Putri', 'Kode Toko': 'S02', 'Nama Toko': 'Toko Dua', 'No DO': 'DO-2', 'Tipe Pembayaran': 'Tunai', 'Value Batal/CN': '0', 'Value Transfer': '250.000', Total: '250.000', 'Created At': '2026-12-23 10:00:00' },
  { 'Tanggal Setor': '2026-12-23', 'Created By': 'Unknown Driver', 'Kode Toko': '', 'Nama Toko': 'Toko Tanpa Kode', 'No DO': 'DO-3', 'Tipe Pembayaran': 'Tunai', Total: '100.000' },
  { 'Tanggal Setor': '2026-12-23', 'Created By': 'sari putri', 'Kode Toko': 'S01', 'Nama Toko': 'Nama Berbeda', 'No DO': 'DO-4', Total: '75.000' },
  { 'Tanggal Setor': '2026-12-24', 'Created By': '', 'Kode Toko': '', 'Nama Toko': 'Tanpa Driver', Total: '25.000' },
];

test('Setoran uses actual Indonesian date and amount formats consistently', () => {
  assert.equal(dateOnly('23/12/2026'), '2026-12-23');
  assert.equal(amount('Rp 1.250.000'), 1250000);
  assert.equal(amount('1.234,50'), 1234.5);
});

test('Setoran search and date, exact driver, and store-code filters combine', () => {
  assert.equal(filterRows(deposits, { query: 'do-2' }).length, 1);
  assert.equal(filterRows(deposits, { date: '2026-12-23' }).length, 3);
  assert.equal(filterRows(deposits, { driver: ' SARI PUTRI ' }).length, 2);
  assert.equal(filterRows(deposits, { storeCode: 'S01' }).length, 2);
  assert.equal(filterRows(deposits, { storeCode: '__blank__' }).length, 2);
  assert.equal(filterRows(deposits, { driver: 'sari', storeCode: 'S01' }).length, 0, 'partial driver matching is not allowed');
});

test('Setoran sorting handles dates and numeric totals in either direction', () => {
  assert.equal(sortRows(deposits, 'date', 'asc')[0]['Tanggal Setor'], deposits[0]['Tanggal Setor']);
  assert.equal(sortRows(deposits, 'total', 'desc')[0].Total, '1.250.000');
  assert.equal(sortRows(deposits, 'total', 'asc')[0].Total, '25.000');
});

test('Setoran pagination supports 25, 50, and 100 row sizes', () => {
  const rows = Array.from({ length: 121 }, (_, index) => ({ id: index }));
  assert.equal(paginate(rows, 1, 25).rows.length, 25);
  assert.equal(paginate(rows, 2, 50).start, 51);
  assert.equal(paginate(rows, 2, 100).rows.length, 21);
});

test('summary retains unmatched and malformed transactions, and uses Kode Toko identity', () => {
  const result = summarize(deposits, ['Budi Santoso', 'Sari Putri']);
  assert.equal(result.transactionCount, 5);
  assert.equal(result.totalAmount, 1700000);
  assert.equal(result.driverCount, 3);
  assert.equal(result.uniqueStoreCount, 2);
  assert.equal(result.blankStoreCodeTransactions, 2);
  assert.equal(result.inconsistentStoreCodes, 1);
  assert.equal(result.unmatchedDriverTransactions, 1);
  assert.equal(result.missingDriverTransactions, 1);
});

test('Setoran nominal matches Dashboard total for the same selected date range', () => {
  const selected = filterRows(deposits, { date: '2026-12-23' });
  const range = { deliveryStart: '2026-12-23', deliveryEnd: '2026-12-23', depositStart: '2026-12-23', depositEnd: '2026-12-23' };
  const dashboard = makeDashboardSummary([], deposits, range);
  assert.equal(summarize(selected, ['Sari Putri']).totalAmount, dashboard.summary.totalDeposits);
});
