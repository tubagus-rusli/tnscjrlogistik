'use strict';

(function (root) {
  const DATE_FIELDS = ['Tanggal DO', 'Tanggal PGI', 'Tanggal Aktual Kirim'];
  function normalize(value) { return String(value ?? '').trim().toLocaleLowerCase('id-ID'); }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  function dateOnly(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(value);
    if (typeof value === 'number' && Number.isFinite(value) && value > 20000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000).toISOString().slice(0, 10);
    const text = String(value ?? '').trim();
    if (!text) return '';
    let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\b|T)/);
    if (match) { const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`; return validDate(iso) ? iso : ''; }
    match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    if (match) { const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`; return validDate(iso) ? iso : ''; }
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(parsed);
  }
  function number(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    let text = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
    if (!text) return 0;
    const comma = text.lastIndexOf(','); const dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) { const decimal = Math.max(comma, dot); text = text.slice(0, decimal).replace(/[,.]/g, '') + '.' + text.slice(decimal + 1).replace(/[,.]/g, ''); }
    else if (comma >= 0) { const n = text.length - comma - 1; text = n > 0 && n <= 2 ? text.slice(0, comma).replace(/,/g, '') + '.' + text.slice(comma + 1) : text.replace(/,/g, ''); }
    else if (dot >= 0 && text.length - dot - 1 === 3) text = text.replace(/\./g, '');
    const parsed = Number(text); return Number.isFinite(parsed) ? parsed : 0;
  }
  function filterRows(rows, { query = '', date = '', dateField = DATE_FIELDS[0], status = '' } = {}) {
    const needle = normalize(query); const selectedStatus = normalize(status);
    return rows.filter((row) => {
      if (date && dateOnly(row[dateField]) !== date) return false;
      if (selectedStatus && normalize(row['Status DO']) !== selectedStatus) return false;
      return !needle || Object.values(row).some((value) => normalize(value).includes(needle));
    });
  }
  function sortRows(rows, field, direction = 'asc') {
    const sign = direction === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      let left = a[field]; let right = b[field];
      if (DATE_FIELDS.includes(field)) { left = dateOnly(left); right = dateOnly(right); }
      else if (field === 'Value') { left = number(left); right = number(right); }
      else { left = normalize(left); right = normalize(right); }
      if (left === right) return 0;
      return (left < right ? -1 : 1) * sign;
    });
  }
  function paginate(rows, page, pageSize) {
    const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 25;
    const pageCount = Math.max(1, Math.ceil(rows.length / size));
    const safePage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    return { page: safePage, pageCount, rows: rows.slice((safePage - 1) * size, safePage * size), start: rows.length ? (safePage - 1) * size + 1 : 0, end: Math.min(safePage * size, rows.length), total: rows.length };
  }
  const model = { DATE_FIELDS, dateOnly, filterRows, normalize, number, paginate, sortRows };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  if (root) root.ArchiveStatusDoModel = model;
})(typeof window !== 'undefined' ? window : globalThis);
