'use strict';

const { verifyRawRecordToken } = require('./raw-record-token');

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function updateRawDelivery({ access, payload, idempotencyKey, rows, activity }) {
  const allowedFields = new Set(['action', 'rowNumber', 'doNumber', 'driverName', 'deliveryDate', 'deliveryStatus', 'recordToken']);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some((key) => !allowedFields.has(key))) {
    return { statusCode: 400, body: { status: 'error', message: 'Request memuat field yang tidak diizinkan.' } };
  }
  if (payload.action !== 'updateRawDelivery') return { statusCode: 400, body: { status: 'error', message: 'Aksi tidak dikenal.' } };
  const rowNumber = Number(payload?.rowNumber);
  const doNumber = String(payload?.doNumber ?? '').trim();
  const driverName = String(payload?.driverName ?? '').trim();
  const deliveryDate = String(payload?.deliveryDate ?? '').trim();
  const deliveryStatus = String(payload?.deliveryStatus ?? '').trim();
  if (!verifyRawRecordToken(access, payload.recordToken, rowNumber, doNumber)) return { statusCode: 409, body: { status: 'error', message: 'Token record tidak valid atau kedaluwarsa. Muat ulang Raw Data sebelum mencoba kembali.' } };
  if (!Number.isInteger(rowNumber) || rowNumber < 2 || !doNumber || !driverName || !validDate(deliveryDate) || !['Terkirim', 'Batal Sebagian', 'Batal Total'].includes(deliveryStatus)) {
    return { statusCode: 400, body: { status: 'error', message: 'Driver, tanggal, atau status tidak valid.' } };
  }
  const row = rows.find((item) => Number(item.rowNumber ?? item._rowNumber) === rowNumber);
  const value = (key) => row?.get ? row.get(key) : row?.[key];
  if (!row || String(value('Nomor DO') ?? '').trim() !== doNumber) return { statusCode: 409, body: { status: 'error', message: 'Baris data berubah atau sudah tidak ditemukan. Muat ulang data lalu coba kembali.' } };
  const normalizeDriver = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
  const validDrivers = new Set(rows.map((item) => normalizeDriver(item.get ? item.get('Nama Driver') : item['Nama Driver'])).filter(Boolean));
  if (!validDrivers.has(normalizeDriver(driverName))) return { statusCode: 400, body: { status: 'error', message: 'Driver harus dipilih dari daftar driver di Raw Data.' } };
  const changes = { 'Nama Driver': driverName, 'Tanggal Kiriman': deliveryDate, 'Status Aktual DO': deliveryStatus };
  const changedFields = Object.entries(changes).filter(([key, next]) => String(value(key) ?? '').trim() !== next).map(([key]) => key);
  if (!changedFields.length) return { statusCode: 200, body: { status: 'success', message: 'Tidak ada perubahan data.' } };

  let audit;
  try {
    const changedValues = Object.fromEntries(changedFields.map((field) => [field, changes[field]]));
    audit = await activity.begin(access, { action: 'raw_data.updated', module: 'daily_delivery', recordIdentifier: doNumber, metadata: { changedFields, changedValues, sheetRow: rowNumber } }, idempotencyKey);
  } catch (error) {
    return { statusCode: 503, body: { status: 'error', message: 'Pencatatan audit belum tersedia. Data belum diubah.' } };
  }
  if (audit.blocked) return { statusCode: 409, body: { status: 'error', message: 'Perubahan ini memerlukan rekonsiliasi administratif sebelum dapat dicoba kembali.' } };
  if (audit.completed) return { statusCode: 200, body: { status: 'success', message: 'Perubahan sudah tercatat.' } };

  try {
    Object.assign(row, changes);
    await row.save();
  } catch (error) {
    try { await activity.finish(audit.id, 'needs_review'); } catch { /* Durable pending event remains visible for reconciliation. */ }
    return { statusCode: 500, body: { status: 'error', message: 'Penyimpanan gagal atau hasilnya belum dapat dipastikan. Periksa Activity Log sebelum mencoba kembali.' } };
  }
  try {
    const finalized = await activity.finish(audit.id, 'succeeded');
    if (!finalized) throw new Error('Audit event was not finalized.');
  } catch (error) {
    return { statusCode: 503, body: { status: 'error', message: 'Data tersimpan, tetapi audit belum dapat dituntaskan. Periksa Activity Log sebelum mencoba kembali.' } };
  }
  return { statusCode: 200, body: { status: 'success', message: 'Data kiriman berhasil diperbarui.' } };
}

module.exports = { updateRawDelivery };
