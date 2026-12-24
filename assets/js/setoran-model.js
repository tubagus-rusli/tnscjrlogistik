'use strict';

(function (root) {
  function normalize(value) { return String(value ?? '').trim().toLocaleLowerCase('id-ID'); }
  function dateOnly(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(value);
    if (typeof value === 'number' && Number.isFinite(value) && value > 20000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000).toISOString().slice(0, 10);
    const text = String(value ?? '').trim();
    if (!text) return '';
    let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\b|T)/);
    if (match) {
      const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
      return validDate(iso) ? iso : '';
    }
    match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    if (match) {
      const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
      return validDate(iso) ? iso : '';
    }
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(parsed);
  }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  function amount(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    let text = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
    if (!text) return 0;
    const comma = text.lastIndexOf(','); const dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) { const decimal = Math.max(comma, dot); text = text.slice(0, decimal).replace(/[,.]/g, '') + '.' + text.slice(decimal + 1).replace(/[,.]/g, ''); }
    else if (comma >= 0) { const n = text.length - comma - 1; text = n > 0 && n <= 2 ? text.slice(0, comma).replace(/,/g, '') + '.' + text.slice(comma + 1) : text.replace(/,/g, ''); }
    else if (dot >= 0 && text.length - dot - 1 === 3) text = text.replace(/\./g, '');
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  function storeCode(row) { return String(row['Kode Toko'] ?? '').trim(); }
  function driverName(row) { return String(row['Created By'] ?? '').trim(); }
  function filterRows(rows, { query = '', date = '', driver = '', storeCode = '' } = {}) {
    const needle = normalize(query); const selectedDriver = normalize(driver);
    return rows.filter((row) => {
      if (date && dateOnly(row['Tanggal Setor']) !== date) return false;
      if (selectedDriver && normalize(driverName(row)) !== selectedDriver) return false;
      if (storeCode === '__blank__' && storeCodeFn(row)) return false;
      if (storeCode && storeCode !== '__blank__' && storeCodeFn(row) !== storeCode) return false;
      return !needle || Object.values(row).some((value) => normalize(value).includes(needle));
    });
  }
  function storeCodeFn(row) { return storeCode(row); }
  function summarize(rows, knownDrivers = null) {
    const drivers = new Set(); const storeCodes = new Set(); const storeNames = new Map();
    let blankStoreCodeTransactions = 0; let missingDriverTransactions = 0; let unmatchedDriverTransactions = 0;
    const unmatchedDrivers = new Set();
    const driverRoster = knownDrivers ? new Set(knownDrivers.map(normalize).filter(Boolean)) : null;
    let totalAmount = 0;
    for (const row of rows) {
      totalAmount += amount(row.Total);
      const driver = driverName(row); const driverKey = normalize(driver);
      if (driverKey) {
        drivers.add(driverKey);
        if (driverRoster && !driverRoster.has(driverKey)) { unmatchedDriverTransactions += 1; unmatchedDrivers.add(driver); }
      } else missingDriverTransactions += 1;
      const code = storeCode(row); const name = String(row['Nama Toko'] ?? '').trim();
      if (!code) blankStoreCodeTransactions += 1;
      else {
        storeCodes.add(code);
        if (name) {
          if (!storeNames.has(code)) storeNames.set(code, new Set());
          storeNames.get(code).add(normalize(name));
        }
      }
    }
    let inconsistentStoreCodes = 0;
    for (const names of storeNames.values()) if (names.size > 1) inconsistentStoreCodes += 1;
    return { transactionCount: rows.length, totalAmount, driverCount: drivers.size, uniqueStoreCount: storeCodes.size, blankStoreCodeTransactions, inconsistentStoreCodes, missingDriverTransactions, unmatchedDriverTransactions, unmatchedDrivers: [...unmatchedDrivers] };
  }
  function sortRows(rows, key, direction = 'asc') {
    const sign = direction === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      let left; let right;
      if (key === 'date') { left = dateOnly(a['Tanggal Setor']); right = dateOnly(b['Tanggal Setor']); }
      else if (key === 'total' || key === 'cancel' || key === 'transfer') {
        const field = key === 'total' ? 'Total' : key === 'cancel' ? 'Value Batal/CN' : 'Value Transfer';
        left = amount(a[field]); right = amount(b[field]);
      } else if (key === 'driver') { left = normalize(driverName(a)); right = normalize(driverName(b)); }
      else if (key === 'storeCode') { left = normalize(storeCode(a)); right = normalize(storeCode(b)); }
      else if (key === 'storeName') { left = normalize(a['Nama Toko']); right = normalize(b['Nama Toko']); }
      else if (key === 'doNumber') { left = normalize(a['No DO']); right = normalize(b['No DO']); }
      else if (key === 'paymentType') { left = normalize(a['Tipe Pembayaran']); right = normalize(b['Tipe Pembayaran']); }
      else { left = normalize(a['Created At']); right = normalize(b['Created At']); }
      if (left === right) return 0;
      return (left < right ? -1 : 1) * sign;
    });
  }
  function paginate(rows, page, pageSize) {
    const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 25;
    const pageCount = Math.max(1, Math.ceil(rows.length / size));
    const safePage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    return { page: safePage, pageCount, pageSize: size, rows: rows.slice((safePage - 1) * size, safePage * size), start: rows.length ? (safePage - 1) * size + 1 : 0, end: Math.min(safePage * size, rows.length), total: rows.length };
  }
  const model = { amount, dateOnly, filterRows, normalize, paginate, sortRows, summarize };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  if (root) root.SetoranModel = model;
})(typeof window !== 'undefined' ? window : globalThis);
