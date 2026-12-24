'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ui = {
    refresh: $('archive-do-refresh'), loading: $('archive-do-loading'), error: $('archive-do-error'), empty: $('archive-do-empty'), results: $('archive-do-results'),
    search: $('archive-do-search'), dateField: $('archive-do-date-field'), date: $('archive-do-date'), status: $('archive-do-status'), pageSize: $('archive-do-page-size'), rows: $('archive-do-rows'), count: $('archive-do-count'),
    pageLabel: $('archive-do-page-label'), pageNumber: $('archive-do-page-number'), prev: $('archive-do-prev'), next: $('archive-do-next'), prevItem: $('archive-do-prev-item'), nextItem: $('archive-do-next-item'),
  };
  const columns = ['No DO', 'Kode Toko', 'Nama Toko', 'Alamat', 'Salesman', 'Value', 'Tanggal DO', 'Tanggal PGI', 'Pengirim', 'Status DO', 'Status Aktual DO', 'Tanggal Aktual Kirim', 'Reason Kirim Ulang', 'Reason Batal'];
  let data = [];
  let page = 1;
  let sortField = 'Tanggal DO';
  let sortDirection = 'desc';
  let loaded = false;

  function formatDate(value) {
    const normalized = window.ArchiveStatusDoModel.dateOnly(value);
    if (!normalized) return String(value ?? '').trim() || '—';
    const [year, month, day] = normalized.split('-').map(Number);
    return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date(Date.UTC(year, month - 1, day, 5)));
  }
  function updateStatusOptions() {
    const previous = ui.status.value;
    const statuses = [...new Set(data.map((row) => String(row['Status DO'] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    ui.status.replaceChildren(new Option('Semua status', ''));
    statuses.forEach((value) => ui.status.add(new Option(value, value)));
    if (statuses.includes(previous)) ui.status.value = previous;
  }
  function filteredRows() {
    return window.ArchiveStatusDoModel.filterRows(data, { query: ui.search.value, date: ui.date.value, dateField: ui.dateField.value, status: ui.status.value });
  }
  function render() {
    const filtered = window.ArchiveStatusDoModel.sortRows(filteredRows(), sortField, sortDirection);
    const result = window.ArchiveStatusDoModel.paginate(filtered, page, Number(ui.pageSize.value)); page = result.page;
    ui.count.textContent = `${result.total.toLocaleString('id-ID')} hasil · ${data.length.toLocaleString('id-ID')} baris pada sheet`;
    ui.pageLabel.textContent = result.total ? `Menampilkan ${result.start.toLocaleString('id-ID')}–${result.end.toLocaleString('id-ID')} dari ${result.total.toLocaleString('id-ID')} hasil` : 'Tidak ada baris untuk ditampilkan';
    ui.pageNumber.textContent = `${result.page} / ${result.pageCount}`;
    ui.prevItem.classList.toggle('disabled', page <= 1); ui.nextItem.classList.toggle('disabled', page >= result.pageCount);
    ui.empty.hidden = result.total > 0;
    ui.rows.replaceChildren();
    for (const item of result.rows) {
      const tr = document.createElement('tr');
      for (const column of columns) {
        const td = document.createElement('td');
        if (['Tanggal DO', 'Tanggal PGI', 'Tanggal Aktual Kirim'].includes(column)) td.textContent = formatDate(item[column]);
        else if (column === 'Status DO' || column === 'Status Aktual DO') {
          if (item[column] == null || String(item[column]).trim() === '') td.textContent = '—';
          else { const badge = document.createElement('span'); badge.className = 'badge bg-secondary'; badge.textContent = String(item[column]); td.append(badge); }
        } else td.textContent = String(item[column] ?? '').trim() || '—';
        tr.append(td);
      }
      ui.rows.append(tr);
    }
    if (!result.total) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = columns.length; td.className = 'text-center text-gray-600 py-4'; td.textContent = 'Tidak ada arsip yang sesuai filter.'; tr.append(td); ui.rows.append(tr); }
    document.querySelectorAll('[data-sort]').forEach((button) => {
      const active = button.dataset.sort === sortField;
      button.querySelector('span').textContent = active ? (sortDirection === 'asc' ? '▲' : '▼') : '';
      button.setAttribute('aria-sort', active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }
  function setState(state, message = '') {
    ui.loading.hidden = state !== 'loading'; ui.error.hidden = state !== 'error'; ui.results.hidden = !loaded; ui.empty.hidden = state !== 'loaded';
    if (state === 'error') ui.error.textContent = message;
  }
  async function load() {
    loaded = false; setState('loading');
    try {
      const response = await window.PortalAuth.fetch('/.netlify/functions/dashboard?view=archiveDo', { headers: { Accept: 'application/json' } });
      const result = await response.json();
      if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || 'Archive Status DO gagal dimuat.');
      data = result.data; updateStatusOptions(); page = 1; loaded = true; setState('loaded'); render();
    } catch (error) { data = []; loaded = false; setState('error', error.message || 'Archive Status DO gagal dimuat.'); }
  }
  function init() {
    for (const control of [ui.search, ui.date, ui.dateField, ui.status]) control.addEventListener(control === ui.search ? 'input' : 'change', () => { page = 1; render(); });
    ui.pageSize.addEventListener('change', () => { page = 1; render(); });
    ui.prev.addEventListener('click', () => { if (page > 1) { page -= 1; render(); } });
    ui.next.addEventListener('click', () => { page += 1; render(); });
    ui.refresh.addEventListener('click', load);
    document.querySelectorAll('[data-sort]').forEach((button) => button.addEventListener('click', () => {
      if (sortField === button.dataset.sort) sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      else { sortField = button.dataset.sort; sortDirection = ['Value', 'Tanggal DO', 'Tanggal PGI', 'Tanggal Aktual Kirim'].includes(sortField) ? 'desc' : 'asc'; }
      page = 1; render();
    }));
    load();
  }
  document.addEventListener('DOMContentLoaded', init, { once: true });
})();
