'use strict';

const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const { authorize } = require('./_shared/auth');
const { dateOnly, makeDashboardSummary, validIsoDate } = require('./_shared/dashboard-summary');

const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const validDate = validIsoDate;

function privateKey(value) {
  let key = String(value ?? '').trim();
  if (key.startsWith('"') && key.endsWith('"')) { try { key = JSON.parse(key); } catch { /* validate below */ } }
  return key.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return json(405, { status: 'error', message: 'Metode request tidak didukung.' });
  const access = await authorize(event, 'daily:read');
  if (!access.ok) return json(access.statusCode, { status: 'error', message: access.message });

  const today = dateOnly(new Date());
  const query = event.queryStringParameters || {};
  const period = {
    deliveryStart: String(query.deliveryStart || today), deliveryEnd: String(query.deliveryEnd || today),
    depositStart: String(query.depositStart || today), depositEnd: String(query.depositEnd || today),
  };
  if (Object.values(period).some((date) => !validDate(date)) || period.deliveryStart > period.deliveryEnd || period.depositStart > period.depositEnd) {
    return json(400, { status: 'error', message: 'Rentang tanggal harus valid dan tanggal mulai tidak boleh melewati tanggal akhir.' });
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = privateKey(process.env.GOOGLE_PRIVATE_KEY);
  const id = process.env.GOOGLE_SPREADSHEET_ID;
  if (!email || !key || !id || !key.startsWith('-----BEGIN PRIVATE KEY-----') || !key.trimEnd().endsWith('-----END PRIVATE KEY-----')) {
    return json(500, { status: 'error', message: 'Konfigurasi Google Sheets belum lengkap atau tidak valid.' });
  }
  try {
    const client = new JWT({ email, key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    const spreadsheet = new GoogleSpreadsheet(id, client);
    await spreadsheet.loadInfo();
    const rawSheet = spreadsheet.sheetsByTitle['Raw Data'];
    const depositSheet = spreadsheet.sheetsByTitle.Setoran;
    if (!rawSheet || !depositSheet) throw new Error('Required dashboard sheets were not found.');
    const [raw, deposits] = await Promise.all([rawSheet.getRows(), depositSheet.getRows()]);
    const data = makeDashboardSummary(raw.map((row) => row.toObject()), deposits.map((row) => row.toObject()), period);
    return json(200, { status: 'success', data });
  } catch (error) {
    console.error('Dashboard data request failed:', { code: error?.code || 'unknown', message: error?.message || 'unknown' });
    return json(500, { status: 'error', message: 'Data Dashboard gagal dimuat. Periksa akses spreadsheet dan konfigurasi service account.' });
  }
};
