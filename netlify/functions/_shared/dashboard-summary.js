'use strict';

function normalizeDriver(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}

function dateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(value);
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(value ?? '').trim();
  if (!text) return '';
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\b|T)/);
  if (match) {
    const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    return validIsoDate(iso) ? iso : '';
  }
  match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (match) {
    const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    return validIsoDate(iso) ? iso : '';
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(parsed);
}

function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function amount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  let text = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!text) return 0;
  const comma = text.lastIndexOf(','); const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) { const decimal = Math.max(comma, dot); text = text.slice(0, decimal).replace(/[,.]/g, '') + '.' + text.slice(decimal + 1).replace(/[,.]/g, ''); }
  else if (comma >= 0) { const n = text.length - comma - 1; text = n > 0 && n <= 2 ? text.slice(0, comma).replace(/,/g, '') + '.' + text.slice(comma + 1) : text.replace(/,/g, ''); }
  else if (dot >= 0 && text.length - dot - 1 === 3) text = text.replace(/\./g, '');
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function coordinate(value, minimum, maximum) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const parsed = Number(text.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}

function makeDashboardSummary(rawRows, depositRows, { deliveryStart, deliveryEnd, depositStart, depositEnd }) {
  const deliveryCandidates = new Map();
  const quality = { invalidDeliveryDates: 0, invalidDepositDates: 0, unknownStatuses: 0, duplicateNeedsReview: 0, blankStoreCodes: 0, inconsistentStoreNames: 0 };
  const inRange = (date, start, end) => date && date >= start && date <= end;
  for (const row of rawRows) {
    const doNumber = String(row['Nomor DO'] ?? '').trim();
    const driver = String(row['Nama Driver'] ?? '').trim().replace(/\s+/g, ' ');
    if (!doNumber || !driver) continue;
    const date = dateOnly(row['Tanggal Kiriman']);
    if (!date) { quality.invalidDeliveryDates += 1; continue; }
    const key = `${normalizeDriver(driver)}\u0000${doNumber.toLocaleLowerCase('id-ID')}`;
    const entry = { doNumber, driverName: driver, deliveryDate: date, status: String(row['Status Aktual DO'] ?? '').trim() || 'Sedang Dikirim', storeCode: String(row['Kode Toko'] ?? '').trim(), storeName: String(row['Nama Toko'] ?? row['Name of the ship-to party'] ?? '').trim(), address: String(row.Alamat ?? '').trim(), lat: coordinate(row['Geolocation Latitude'], -90, 90), lng: coordinate(row['Geolocation Longitude'], -180, 180) };
    if (!deliveryCandidates.has(key)) deliveryCandidates.set(key, []);
    deliveryCandidates.get(key).push(entry);
  }
  const deliveryByKey = new Map();
  for (const [key, candidates] of deliveryCandidates) {
    const latest = candidates.reduce((max, item) => item.deliveryDate > max ? item.deliveryDate : max, '');
    const latestRows = candidates.filter((item) => item.deliveryDate === latest);
    if (latestRows.length > 1) quality.duplicateNeedsReview += latestRows.length - 1;
    if (inRange(latest, deliveryStart, deliveryEnd)) deliveryByKey.set(key, latestRows[0]);
  }

  const drivers = new Map();
  const knownDrivers = new Map();
  for (const row of rawRows) {
    const name = String(row['Nama Driver'] ?? '').trim().replace(/\s+/g, ' ');
    const key = normalizeDriver(name);
    if (key && !knownDrivers.has(key)) knownDrivers.set(key, name);
  }
  const ensureDriver = (name) => {
    const key = normalizeDriver(name);
    if (!key) return null;
    if (!drivers.has(key)) drivers.set(key, { key, name: String(name).trim().replace(/\s+/g, ' '), deliveries: [], deposits: [], totalDeposit: 0, storeCodes: new Set(), terkirim: 0, batalSebagian: 0, batalTotal: 0, sedangDikirim: 0 });
    return drivers.get(key);
  };
  const storeNames = new Map();
  const uniqueStoreCodes = new Set();
  const addStore = (code, name) => {
    if (!code) { quality.blankStoreCodes += 1; return; }
    uniqueStoreCodes.add(code);
    if (!name) return;
    if (!storeNames.has(code)) storeNames.set(code, new Set());
    storeNames.get(code).add(name);
  };
  for (const entry of deliveryByKey.values()) {
    const driver = ensureDriver(entry.driverName);
    driver.deliveries.push(entry);
    const status = entry.status.toLocaleLowerCase('id-ID');
    const statusKey = status === 'terkirim' ? 'terkirim' : status === 'batal sebagian' ? 'batalSebagian' : status === 'batal total' ? 'batalTotal' : 'sedangDikirim';
    if (!['terkirim', 'batal sebagian', 'batal total', 'sedang dikirim'].includes(status)) quality.unknownStatuses += 1;
    const metricKey = statusKey === 'batalSebagian' ? 'batalSebagian' : statusKey === 'batalTotal' ? 'batalTotal' : statusKey;
    driver[metricKey] += 1;
    if (!entry.storeCode) quality.blankStoreCodes += 1;
    else driver.storeCodes.add(entry.storeCode);
    addStore(entry.storeCode, entry.storeName);
  }

  const unmatchedDeposits = [];
  let totalDeposits = 0;
  for (const row of depositRows) {
    const date = dateOnly(row['Tanggal Setor']);
    if (!date) { quality.invalidDepositDates += 1; continue; }
    if (!inRange(date, depositStart, depositEnd)) continue;
    const createdBy = String(row['Created By'] ?? '').trim().replace(/\s+/g, ' ');
    const code = String(row['Kode Toko'] ?? '').trim();
    const name = String(row['Nama Toko'] ?? '').trim();
    const value = amount(row.Total);
    const deposit = { date, storeCode: code, storeName: name, doNumber: String(row['No DO'] ?? '').trim(), total: value, createdBy };
    totalDeposits += value;
    addStore(code, name);
    const knownKey = normalizeDriver(createdBy);
    if (!knownKey || !knownDrivers.has(knownKey)) { unmatchedDeposits.push({ ...deposit, unmatchedReason: knownKey ? 'Driver tidak ditemukan' : 'Nama driver kosong' }); continue; }
    const driver = ensureDriver(knownDrivers.get(knownKey));
    driver.deposits.push(deposit);
    driver.totalDeposit += value;
    if (code) driver.storeCodes.add(code);
  }
  for (const [key, names] of storeNames) if (names.size > 1) quality.inconsistentStoreNames += 1;
  const rows = [...drivers.values()].map((driver) => ({ ...driver, total: driver.deliveries.length, setoranCount: driver.deposits.length, uniqueStores: driver.storeCodes.size, deliveries: driver.deliveries.sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate)), deposits: driver.deposits.sort((a, b) => b.date.localeCompare(a.date)), storeCodes: [...driver.storeCodes] })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'));
  return { period: { deliveryStart, deliveryEnd, depositStart, depositEnd }, summary: { totalDO: rows.reduce((sum, item) => sum + item.total, 0), terkirim: rows.reduce((sum, item) => sum + item.terkirim, 0), batalSebagian: rows.reduce((sum, item) => sum + item.batalSebagian, 0), batalTotal: rows.reduce((sum, item) => sum + item.batalTotal, 0), sedangDikirim: rows.reduce((sum, item) => sum + item.sedangDikirim, 0), totalDeposits, uniqueStores: uniqueStoreCodes.size }, drivers: rows, unmatchedDeposits, quality };
}

module.exports = { amount, coordinate, dateOnly, makeDashboardSummary, normalizeDriver, validIsoDate };
