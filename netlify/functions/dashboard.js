const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const { requireAuth } = require('./_shared/auth');

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(statusCode, body) {
  return { statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) };
}

function normalized(value) {
  return String(value ?? '').trim().toLocaleLowerCase('id-ID');
}

function parseSheetDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(value);
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000) {
    const excelDate = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(excelDate);
  }
  const text = String(value ?? '').trim();
  if (!text) return '';
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})/);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(parsed);
}

function parseAmount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  let text = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!text) return 0;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const decimal = Math.max(comma, dot);
    text = text.slice(0, decimal).replace(/[,.]/g, '') + '.' + text.slice(decimal + 1).replace(/[,.]/g, '');
  } else if (comma >= 0) {
    const digitsAfter = text.length - comma - 1;
    text = digitsAfter > 0 && digitsAfter <= 2 ? text.slice(0, comma).replace(/,/g, '') + '.' + text.slice(comma + 1) : text.replace(/,/g, '');
  } else if (dot >= 0) {
    const digitsAfter = text.length - dot - 1;
    text = digitsAfter === 3 ? text.replace(/\./g, '') : text.slice(0, dot).replace(/\./g, '') + '.' + text.slice(dot + 1);
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function rowValue(row, key) {
  const value = row.get(key);
  return value == null ? '' : value;
}

function normalizePrivateKey(value) {
  let key = String(value ?? '').trim();
  if (key.startsWith('"') && key.endsWith('"')) {
    try { key = JSON.parse(key); } catch { /* Keep the original value for format validation below. */ }
  }
  return String(key).replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
}

function createDriver(name) {
  return { name, total: 0, sedangDikirim: 0, terkirim: 0, batalSebagian: 0, batalTotal: 0, deliveries: [], _seen: new Set() };
}

function categorizeStatus(status) {
  const value = normalized(status);
  if (value === 'terkirim') return 'terkirim';
  if (value === 'batal sebagian') return 'batalSebagian';
  if (value === 'batal total') return 'batalTotal';
  return 'sedangDikirim';
}

exports.handler = async (event) => {
  const allowedRoles = event.httpMethod === 'POST'
    ? ['super_admin', 'admin', 'operator']
    : ['super_admin', 'admin', 'operator', 'viewer'];
  const authentication = await requireAuth(event, { allowedRoles });
  if (!authentication.ok) return authentication.response;
  const requestedDate = String(event.queryStringParameters?.date || '').trim();
  const requestedDateTime = requestedDate ? new Date(`${requestedDate}T00:00:00Z`) : null;
  if (requestedDate && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) || Number.isNaN(requestedDateTime.getTime()) || requestedDateTime.toISOString().slice(0, 10) !== requestedDate)) {
    return json(400, { status: 'error', message: 'Parameter tanggal harus berformat YYYY-MM-DD.' });
  }
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, GOOGLE_SPREADSHEET_ID } = process.env;
  const serviceAccountEmail = GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const serviceAccountKey = normalizePrivateKey(GOOGLE_PRIVATE_KEY);
  const missingVariables = [
    ['GOOGLE_SERVICE_ACCOUNT_EMAIL', serviceAccountEmail],
    ['GOOGLE_PRIVATE_KEY', serviceAccountKey],
    ['GOOGLE_SPREADSHEET_ID', GOOGLE_SPREADSHEET_ID],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missingVariables.length) {
    return json(500, {
      status: 'error',
      message: 'Konfigurasi Google Sheets belum lengkap di environment Netlify.',
      missingEnvironmentVariables: missingVariables,
    });
  }
  if (!serviceAccountKey.startsWith('-----BEGIN PRIVATE KEY-----') || !serviceAccountKey.trimEnd().endsWith('-----END PRIVATE KEY-----')) {
    return json(500, { status: 'error', message: 'Private key tidak berformat PEM. Gunakan nilai private_key dari JSON service account Google.' });
  }

  try {
    const auth = new JWT({
      email: serviceAccountEmail,
      key: serviceAccountKey,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    const spreadsheet = new GoogleSpreadsheet(GOOGLE_SPREADSHEET_ID, auth);
    await spreadsheet.loadInfo();

    // Operational sheet tabs share the same private spreadsheet connection as the dashboard.
    // Only expose an explicit allowlist of sheets and their row data.
    if (event.httpMethod === 'POST') {
      let payload;
      try { payload = JSON.parse(event.body || '{}'); } catch { return json(400, { status: 'error', message: 'Isi request tidak valid.' }); }
      if (payload.action !== 'updateRawDelivery') return json(400, { status: 'error', message: 'Aksi tidak dikenal.' });
      const rowNumber = Number(payload.rowNumber);
      const doNumber = String(payload.doNumber ?? '').trim();
      const driverName = String(payload.driverName ?? '').trim();
      const deliveryDate = String(payload.deliveryDate ?? '').trim();
      const deliveryStatus = String(payload.deliveryStatus ?? '').trim();
      const allowedStatuses = new Set(['Terkirim', 'Batal Sebagian', 'Batal Total']);
      const dateValue = /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate) ? new Date(`${deliveryDate}T00:00:00Z`) : null;
      if (!Number.isInteger(rowNumber) || rowNumber < 2 || !doNumber || !driverName || !dateValue || Number.isNaN(dateValue.getTime()) || dateValue.toISOString().slice(0, 10) !== deliveryDate || !allowedStatuses.has(deliveryStatus)) {
        return json(400, { status: 'error', message: 'Driver, tanggal, atau status tidak valid.' });
      }
      const rawSheet = spreadsheet.sheetsByTitle['Raw Data'];
      if (!rawSheet) throw new Error('Sheet "Raw Data" tidak ditemukan.');
      const rows = await rawSheet.getRows();
      const row = rows.find((item) => Number(item.rowNumber ?? item._rowNumber) === rowNumber);
      if (!row || String(rowValue(row, 'Nomor DO')).trim() !== doNumber) return json(409, { status: 'error', message: 'Baris data berubah atau sudah tidak ditemukan. Muat ulang data lalu coba kembali.' });
      const validDrivers = new Set(rows.map((item) => String(rowValue(item, 'Nama Driver')).trim()).filter(Boolean).map((name) => normalized(name)));
      if (!validDrivers.has(normalized(driverName))) return json(400, { status: 'error', message: 'Driver harus dipilih dari daftar driver di Raw Data.' });
      row['Nama Driver'] = driverName;
      row['Tanggal Kiriman'] = deliveryDate;
      row['Status Aktual DO'] = deliveryStatus;
      await row.save();
      return json(200, { status: 'success', message: 'Data kiriman berhasil diperbarui.' });
    }

    if (event.httpMethod !== 'GET') return json(405, { status: 'error', message: 'Metode request tidak didukung.' });
    const view = String(event.queryStringParameters?.view || '').trim();
    const sheetViews = {
      raw: 'Raw Data',
      deposits: 'Setoran',
      archiveDo: 'Archive Status DO',
      archiveDeposits: 'Archive Setoran',
      expenseForms: 'Header_Biaya',
    };
    if (view && view !== 'dashboard') {
      const sheetTitle = sheetViews[view];
      if (!sheetTitle) return json(400, { status: 'error', message: 'Tab data tidak dikenal.' });
      const sheet = spreadsheet.sheetsByTitle[sheetTitle];
      if (!sheet) throw new Error(`Sheet "${sheetTitle}" tidak ditemukan.`);
      const rows = await sheet.getRows();
      const data = rows.map((row) => ({
        ...row.toObject(),
        _sheetRow: row.rowNumber ?? row._rowNumber,
        _deliveryDate: parseSheetDate(rowValue(row, 'Tanggal Kiriman')),
        _formDate: parseSheetDate(rowValue(row, 'Tanggal Form')),
      }));
      const drivers = view === 'raw'
        ? [...new Set(rows.map((row) => String(rowValue(row, 'Nama Driver')).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'))
        : undefined;
      if (view === 'expenseForms') {
        const bopHeaderSheet = spreadsheet.sheetsByTitle['Header_BOP'];
        const bopDetailSheet = spreadsheet.sheetsByTitle['Detail_BOP'];
        const kuliHeaderSheet = spreadsheet.sheetsByTitle['Header_Kuli'];
        const kuliDetailSheet = spreadsheet.sheetsByTitle['Detail_Kuli'];
        const [bopHeaders, bopDetails, kuliHeaders, kuliDetails] = await Promise.all([
          bopHeaderSheet ? bopHeaderSheet.getRows() : Promise.resolve([]),
          bopDetailSheet ? bopDetailSheet.getRows() : Promise.resolve([]),
          kuliHeaderSheet ? kuliHeaderSheet.getRows() : Promise.resolve([]),
          kuliDetailSheet ? kuliDetailSheet.getRows() : Promise.resolve([]),
        ]);
        return json(200, {
          status: 'success', view, sheet: sheetTitle, data,
          bopHeaders: bopHeaders.map((row) => row.toObject()),
          bopDetails: bopDetails.map((row) => row.toObject()),
          kuliHeaders: kuliHeaders.map((row) => ({ ...row.toObject(), _kuliDate: parseSheetDate(rowValue(row, 'Tanggal')) })),
          kuliDetails: kuliDetails.map((row) => row.toObject()),
        });
      }
      return json(200, { status: 'success', view, sheet: sheetTitle, data, ...(drivers ? { drivers } : {}) });
    }

    const rawSheet = spreadsheet.sheetsByTitle['Raw Data'];
    const depositSheet = spreadsheet.sheetsByTitle['Setoran'];
    if (!rawSheet || !depositSheet) throw new Error('Sheet "Raw Data" atau "Setoran" tidak ditemukan.');
    const [rawRows, depositRows] = await Promise.all([rawSheet.getRows(), depositSheet.getRows()]);

    const driverMap = new Map();
    for (const row of rawRows) {
      const name = String(rowValue(row, 'Nama Driver')).trim();
      const doNumber = String(rowValue(row, 'Nomor DO')).trim();
      if (!name || !doNumber) continue;
      // Match the GAS behavior: no date filter unless an explicit date is requested.
      // GAS applies date filtering against SO Document Date.
      if (requestedDate && parseSheetDate(rowValue(row, 'SO Document Date')) !== requestedDate) continue;
      const rawDeliveryDate = rowValue(row, 'Tanggal Kiriman') || rowValue(row, 'Date Shipment');
      const deliveryDate = parseSheetDate(rawDeliveryDate) || String(rawDeliveryDate).trim();
      const driverKey = normalized(name);
      if (!driverMap.has(driverKey)) driverMap.set(driverKey, createDriver(name));
      const driver = driverMap.get(driverKey);
      const doKey = doNumber.toLocaleLowerCase('id-ID');
      if (driver._seen.has(doKey)) continue;
      driver._seen.add(doKey);
      const status = String(rowValue(row, 'Status Aktual DO') || 'Sedang Dikirim').trim();
      const category = categorizeStatus(status);
      const latValue = rowValue(row, 'Geolocation Latitude');
      const lngValue = rowValue(row, 'Geolocation Longitude');
      const lat = latValue === '' ? null : Number(String(latValue).replace(',', '.'));
      const lng = lngValue === '' ? null : Number(String(lngValue).replace(',', '.'));
      driver.total += 1;
      driver[category] += 1;
      driver.deliveries.push({
        do: doNumber,
        customer: String(rowValue(row, 'Name of the ship-to party')).trim(),
        status,
        category,
        address: String(rowValue(row, 'Alamat')).trim(),
        date: deliveryDate,
        lat: Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : null,
        lng: Number.isFinite(lng) && lng >= -180 && lng <= 180 ? lng : null,
      });
    }

    const deposits = new Map();
    for (const row of depositRows) {
      const key = normalized(rowValue(row, 'Created By'));
      if (!key) continue;
      if (!deposits.has(key)) deposits.set(key, { stores: new Set(), total: 0 });
      const summary = deposits.get(key);
      const store = String(rowValue(row, 'Nama Toko')).trim();
      if (store) summary.stores.add(normalized(store));
      summary.total += parseAmount(rowValue(row, 'Total'));
    }

    const data = [...driverMap.entries()].map(([key, driver]) => {
      const deposit = deposits.get(key);
      return {
        name: driver.name,
        total: driver.total,
        sedangDikirim: driver.sedangDikirim,
        terkirim: driver.terkirim,
        batalSebagian: driver.batalSebagian,
        batalTotal: driver.batalTotal,
        setoranToko: deposit?.stores.size || 0,
        totalSetoran: deposit?.total || 0,
        deliveryList: driver.deliveries,
      };
    }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'));
    return json(200, { status: 'success', date: requestedDate, data });
  } catch (error) {
    const googleError = error?.response?.data;
    console.error('Dashboard function failed:', {
      httpStatus: error?.response?.status || null,
      code: googleError?.error || error?.code || 'unknown',
      description: googleError?.error_description || error?.message || 'No error description',
    });
    return json(500, { status: 'error', message: 'Data dashboard gagal dimuat. Periksa akses spreadsheet dan konfigurasi service account.' });
  }
};
