'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ui = {
    refresh: $('setoran-refresh'), loading: $('setoran-loading'), error: $('setoran-error'), empty: $('setoran-empty'), results: $('setoran-results'),
    quality: $('setoran-quality'), matchWarning: $('setoran-match-warning'), search: $('setoran-search'), date: $('setoran-date'), driver: $('setoran-driver'), code: $('setoran-code'), pageSize: $('setoran-page-size'),
    rows: $('setoran-rows'), count: $('setoran-count'), pageLabel: $('setoran-page-label'), pageNumber: $('setoran-page-number'), prev: $('setoran-prev'), next: $('setoran-next'), prevItem: $('setoran-prev-item'), nextItem: $('setoran-next-item'),
  };
  const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
  let data = [];
  let knownDrivers = null;
  let page = 1;
  let sortKey = 'date';
  let sortDirection = 'desc';
  let loaded = false;
  let rosterAvailable = true;

  function formatDate(value) {
    const normalized = window.SetoranModel.dateOnly(value);
    if (!normalized) return String(value ?? '').trim() || '—';
    const [year, month, day] = normalized.split('-').map(Number);
    return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date(Date.UTC(year, month - 1, day, 5)));
  }
  function cell(row, value) { const td = document.createElement('td'); td.textContent = String(value ?? '') || '—'; row.append(td); }
  function setPageState(state, message = '') {
    ui.loading.hidden = state !== 'loading';
    ui.error.hidden = state !== 'error';
    ui.results.hidden = !loaded;
    ui.empty.hidden = state !== 'loaded';
    if (state !== 'loaded') { ui.quality.hidden = true; ui.matchWarning.hidden = true; }
    if (state === 'error') ui.error.textContent = message;
  }
  function currentRows() {
    const filtered = window.SetoranModel.filterRows(data, { query: ui.search.value, date: ui.date.value, driver: ui.driver.value, storeCode: ui.code.value });
    return window.SetoranModel.sortRows(filtered, sortKey, sortDirection);
  }
  function updateDriverAndCodeOptions() {
    const selectedDriver = ui.driver.value;
    const selectedCode = ui.code.value;
    const driverMap = new Map(); const codes = new Set();
    for (const row of data) {
      const name = String(row['Created By'] ?? '').trim();
      const key = window.SetoranModel.normalize(name);
      if (key && !driverMap.has(key)) driverMap.set(key, name);
      const code = String(row['Kode Toko'] ?? '').trim(); if (code) codes.add(code);
    }
    ui.driver.replaceChildren(new Option('Semua driver', ''));
    [...driverMap.values()].sort((a, b) => a.localeCompare(b, 'id')).forEach((name) => ui.driver.add(new Option(name, name)));
    ui.code.replaceChildren(new Option('Semua kode toko', ''), new Option('Kode Toko kosong', '__blank__'));
    [...codes].sort((a, b) => a.localeCompare(b, 'id', { numeric: true })).forEach((code) => ui.code.add(new Option(code, code)));
    if ([...ui.driver.options].some((option) => option.value === selectedDriver)) ui.driver.value = selectedDriver;
    if ([...ui.code.options].some((option) => option.value === selectedCode)) ui.code.value = selectedCode;
  }
  function renderWarnings(summary) {
    const quality = [];
    if (summary.blankStoreCodeTransactions) quality.push(`${summary.blankStoreCodeTransactions.toLocaleString('id-ID')} transaksi tidak memiliki Kode Toko dan perlu diperiksa.`);
    if (summary.inconsistentStoreCodes) quality.push(`${summary.inconsistentStoreCodes.toLocaleString('id-ID')} Kode Toko memiliki beberapa Nama Toko.`);
    if (summary.missingDriverTransactions) quality.push(`${summary.missingDriverTransactions.toLocaleString('id-ID')} transaksi tidak memiliki Created By (nama driver).`);
    ui.quality.hidden = quality.length === 0;
    ui.quality.textContent = quality.join(' ');
    if (!rosterAvailable) {
      ui.matchWarning.hidden = false;
      ui.matchWarning.textContent = 'Data Setoran tetap ditampilkan, tetapi pencocokan Created By dengan daftar driver Raw Data tidak dapat diverifikasi saat ini.';
    } else if (summary.unmatchedDriverTransactions) {
      ui.matchWarning.hidden = false;
      ui.matchWarning.textContent = `${summary.unmatchedDriverTransactions.toLocaleString('id-ID')} transaksi memiliki Created By yang tidak ditemukan pada daftar driver Raw Data (${summary.unmatchedDrivers.join(', ')}). Transaksi tetap dihitung.`;
    } else { ui.matchWarning.hidden = true; ui.matchWarning.textContent = ''; }
  }
  function render() {
    const filtered = currentRows();
    const summary = window.SetoranModel.summarize(filtered, knownDrivers);
    $('setoran-kpi-transactions').textContent = summary.transactionCount.toLocaleString('id-ID');
    $('setoran-kpi-total').textContent = money.format(summary.totalAmount);
    $('setoran-kpi-drivers').textContent = summary.driverCount.toLocaleString('id-ID');
    $('setoran-kpi-stores').textContent = summary.uniqueStoreCount.toLocaleString('id-ID');
    $('setoran-kpi-blank-code').textContent = summary.blankStoreCodeTransactions.toLocaleString('id-ID');
    $('setoran-kpi-inconsistent').textContent = summary.inconsistentStoreCodes.toLocaleString('id-ID');
    renderWarnings(summary);
    ui.count.textContent = `${summary.transactionCount.toLocaleString('id-ID')} transaksi · ${money.format(summary.totalAmount)}`;
    const result = window.SetoranModel.paginate(filtered, page, Number(ui.pageSize.value)); page = result.page;
    ui.pageLabel.textContent = result.total ? `Menampilkan ${result.start.toLocaleString('id-ID')}–${result.end.toLocaleString('id-ID')} dari ${result.total.toLocaleString('id-ID')} transaksi` : 'Tidak ada transaksi untuk ditampilkan';
    ui.pageNumber.textContent = `${result.page} / ${result.pageCount}`;
    ui.prevItem.classList.toggle('disabled', page <= 1); ui.nextItem.classList.toggle('disabled', page >= result.pageCount);
    ui.empty.hidden = result.total > 0;
    ui.rows.replaceChildren();
    for (const item of result.rows) {
      const tr = document.createElement('tr');
      cell(tr, formatDate(item['Tanggal Setor'])); cell(tr, item['Created By']); cell(tr, item['Kode Toko']); cell(tr, item['Nama Toko']); cell(tr, item['No DO']); cell(tr, item['Tipe Pembayaran']);
      cell(tr, money.format(window.SetoranModel.amount(item['Value Batal/CN']))); cell(tr, money.format(window.SetoranModel.amount(item['Value Transfer']))); cell(tr, money.format(window.SetoranModel.amount(item.Total))); cell(tr, item['Created At']);
      ui.rows.append(tr);
    }
    if (!result.total) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 10; td.className = 'text-center text-gray-600 py-4'; td.textContent = 'Tidak ada transaksi yang sesuai filter.'; tr.append(td); ui.rows.append(tr); }
    document.querySelectorAll('[data-sort]').forEach((button) => {
      const active = button.dataset.sort === sortKey;
      button.querySelector('span').textContent = active ? (sortDirection === 'asc' ? '▲' : '▼') : '';
      button.setAttribute('aria-sort', active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }
  async function fetchView(view) {
    const response = await window.PortalAuth.fetch(`/.netlify/functions/dashboard?view=${view}`, { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || `Data ${view} gagal dimuat.`);
    return result;
  }
  async function load() {
    loaded = false; setPageState('loading');
    try {
      const [depositResult, rawResult] = await Promise.allSettled([fetchView('deposits'), fetchView('raw')]);
      if (depositResult.status === 'rejected') throw depositResult.reason;
      data = depositResult.value.data;
      rosterAvailable = rawResult.status === 'fulfilled';
      knownDrivers = rosterAvailable ? rawResult.value.drivers || [] : null;
      updateDriverAndCodeOptions(); page = 1; loaded = true; setPageState('loaded'); render();
    } catch (error) {
      data = []; loaded = false; setPageState('error', error.message || 'Data Setoran gagal dimuat.');
    }
  }
  function init() {
    for (const control of [ui.search, ui.date, ui.driver, ui.code]) control.addEventListener(control === ui.search ? 'input' : 'change', () => { page = 1; render(); });
    ui.pageSize.addEventListener('change', () => { page = 1; render(); });
    ui.prev.addEventListener('click', () => { if (page > 1) { page -= 1; render(); } });
    ui.next.addEventListener('click', () => { page += 1; render(); });
    ui.refresh.addEventListener('click', load);
    document.querySelectorAll('[data-sort]').forEach((button) => button.addEventListener('click', () => {
      if (sortKey === button.dataset.sort) sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      else { sortKey = button.dataset.sort; sortDirection = sortKey === 'date' ? 'desc' : 'asc'; }
      page = 1; render();
    }));
    load();
  }
  document.addEventListener('DOMContentLoaded', init, { once: true });
})();
