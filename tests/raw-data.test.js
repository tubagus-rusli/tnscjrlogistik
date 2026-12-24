'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { filterRows, paginate } = require('../assets/js/raw-data-model');

const rows = Array.from({ length: 61 }, (_, index) => ({
  'Nomor DO': `DO-${String(index + 1).padStart(3, '0')}`,
  'Nama Driver': index % 2 ? 'Sari Putri' : 'Budi Santoso',
  'Name of the ship-to party': index % 2 ? 'Toko Timur' : 'Toko Barat',
  'Tanggal Kiriman': index < 30 ? '2026-12-22' : '2026-12-23',
  _deliveryDate: index < 30 ? '2026-12-22' : '2026-12-23',
  'Status Aktual DO': index % 3 ? 'Terkirim' : 'Batal Total',
  Alamat: `Jalan ${index + 1}`,
}));

test('Raw Data search matches Nomor DO, driver, store, address and other row values', () => {
  assert.equal(filterRows(rows, { query: 'do-006' }).length, 1);
  assert.equal(filterRows(rows, { query: 'SARI PUTRI' }).length, 30);
  assert.equal(filterRows(rows, { query: 'toko timur' }).length, 30);
  assert.equal(filterRows(rows, { query: 'jalan 61' }).length, 1);
});

test('Raw Data date and status filters combine exactly', () => {
  const filtered = filterRows(rows, { date: '2026-12-23', status: 'Terkirim' });
  assert.ok(filtered.length > 0);
  assert.ok(filtered.every((row) => row._deliveryDate === '2026-12-23' && row['Status Aktual DO'] === 'Terkirim'));
});

test('pagination returns 25 rows by default page size and clamps page boundaries', () => {
  const first = paginate(rows, 1, 25);
  const second = paginate(rows, 2, 25);
  const third = paginate(rows, 3, 25);
  const beyond = paginate(rows, 8, 25);
  assert.equal(first.rows.length, 25);
  assert.equal(second.rows.length, 25);
  assert.equal(third.rows.length, 11);
  assert.equal(third.start, 51);
  assert.equal(third.end, 61);
  assert.equal(beyond.page, 3);
});

test('empty pagination retains one safe page and zero count', () => {
  const result = paginate([], 2, 25);
  assert.equal(result.page, 1);
  assert.equal(result.pageCount, 1);
  assert.equal(result.total, 0);
});
