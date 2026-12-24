'use strict';

(function (root) {
  function normalize(value) { return String(value ?? '').trim().toLocaleLowerCase('id-ID'); }
  function filterRows(rows, { query = '', date = '', status = '' } = {}) {
    const needle = normalize(query);
    const selectedStatus = normalize(status);
    return rows.filter((row) => {
      const deliveryDate = String(row._deliveryDate || row['Tanggal Kiriman'] || '').trim();
      const rowStatus = normalize(row['Status Aktual DO'] || 'Sedang Dikirim');
      if (date && deliveryDate !== date) return false;
      if (selectedStatus && rowStatus !== selectedStatus) return false;
      if (needle && !Object.values(row).some((value) => normalize(value).includes(needle))) return false;
      return true;
    });
  }
  function paginate(rows, page, pageSize) {
    const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 25;
    const pageCount = Math.max(1, Math.ceil(rows.length / size));
    const safePage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    return { page: safePage, pageCount, pageSize: size, rows: rows.slice((safePage - 1) * size, safePage * size), start: rows.length ? (safePage - 1) * size + 1 : 0, end: Math.min(safePage * size, rows.length), total: rows.length };
  }
  const model = { filterRows, paginate };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  if (root) root.RawDataModel = model;
})(typeof window !== 'undefined' ? window : globalThis);
