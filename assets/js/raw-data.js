'use strict';

(() => {
  const API = '/.netlify/functions/dashboard?view=raw';
  const $ = (id) => document.getElementById(id);
  const ui = {
    refresh: $('raw-refresh'), loading: $('raw-loading'), error: $('raw-error'), empty: $('raw-empty'), card: $('raw-card'),
    search: $('raw-search'), date: $('raw-date-filter'), status: $('raw-status-filter'), pageSize: $('raw-page-size'), rows: $('raw-rows'), count: $('raw-count'),
    emptyFilter: $('raw-empty-filter'), prev: $('raw-prev'), next: $('raw-next'), prevItem: $('raw-prev-item'), nextItem: $('raw-next-item'),
    pageNumber: $('raw-page-number'), pageLabel: $('raw-page-label'), actionHeading: $('raw-action-heading'), feedback: $('raw-feedback'),
    modal: $('raw-edit-modal'), form: $('raw-edit-form'), driver: $('raw-edit-driver'), deliveryDate: $('raw-edit-date'), deliveryStatus: $('raw-edit-status'),
    save: $('raw-save'), editMessage: $('raw-edit-message'), editDo: $('raw-edit-do'),
  };
  const dateFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
  let rows = [];
  let drivers = [];
  let page = 1;
  let user = null;

  function formatDate(value) {
    if (value == null || value === '') return '—';
    if (typeof value === 'number' && Number.isFinite(value)) return dateFormatter.format(new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000));
    const text = String(value).trim();
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) return dateFormatter.format(new Date(`${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}T00:00:00+07:00`));
    match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    if (match) return `${Number(match[1])} ${new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(new Date(Number(match[3]), Number(match[2]) - 1, 1))} ${match[3]}`;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? text : dateFormatter.format(parsed);
  }
  function valueFor(row, keys) {
    for (const key of keys) if (row[key] != null && String(row[key]).trim()) return row[key];
    return '';
  }
  function addCell(tr, value, className = '') {
    const cell = document.createElement('td');
    if (className) cell.className = className;
    cell.textContent = String(value ?? '') || '—';
    tr.append(cell);
    return cell;
  }
  function statusBadge(status) {
    const normalized = String(status || '').trim() || 'Sedang Dikirim';
    const style = normalized === 'Terkirim' ? 'success' : normalized === 'Batal Sebagian' ? 'warning' : normalized === 'Batal Total' ? 'danger' : 'secondary';
    const badge = document.createElement('span'); badge.className = `badge bg-${style}`; badge.textContent = normalized; return badge;
  }
  function filteredRows() {
    return window.RawDataModel.filterRows(rows, { query: ui.search.value, date: ui.date.value, status: ui.status.value });
  }
  function render() {
    const filtered = filteredRows();
    const result = window.RawDataModel.paginate(filtered, page, Number(ui.pageSize.value));
    page = result.page;
    ui.count.textContent = `${result.total.toLocaleString('id-ID')} data ditemukan`;
    ui.pageLabel.textContent = result.total ? `Menampilkan ${result.start.toLocaleString('id-ID')}–${result.end.toLocaleString('id-ID')} dari ${result.total.toLocaleString('id-ID')} data` : 'Tidak ada baris untuk ditampilkan';
    ui.pageNumber.textContent = `${result.page} / ${result.pageCount}`;
    ui.prevItem.classList.toggle('disabled', result.page <= 1);
    ui.nextItem.classList.toggle('disabled', result.page >= result.pageCount);
    ui.emptyFilter.hidden = result.total !== 0 || rows.length === 0;
    ui.rows.replaceChildren();
    for (const row of result.rows) {
      const tr = document.createElement('tr');
      addCell(tr, row['Nomor SO']);
      addCell(tr, row['Nomor DO']);
      addCell(tr, row['Nama Driver']);
      addCell(tr, valueFor(row, ['Nama Toko', 'Name of the ship-to party']));
      addCell(tr, row['Kode Toko']);
      addCell(tr, row._deliveryDate ? formatDate(row._deliveryDate) : formatDate(row['Tanggal Kiriman']));
      addCell(tr, formatDate(valueFor(row, ['Tanggal Jadwal Kirim', 'SO Document Date'])));
      const statusCell = document.createElement('td'); statusCell.append(statusBadge(row['Status Aktual DO'])); tr.append(statusCell);
      addCell(tr, row.Alamat, 'raw-address');
      if (user.role !== 'viewer') {
        const action = document.createElement('td');
        const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'btn btn-sm btn-outline-primary'; edit.textContent = 'Edit';
        edit.addEventListener('click', () => openEditor(row)); action.append(edit); tr.append(action);
      }
      ui.rows.append(tr);
    }
  }
  function openEditor(row) {
    ui.form.dataset.rowNumber = String(row._sheetRow ?? '');
    ui.form.dataset.doNumber = String(row['Nomor DO'] ?? '');
    ui.form.dataset.recordToken = String(row._editToken || '');
    delete ui.form.dataset.idempotencyKey;
    ui.editDo.textContent = `Nomor DO: ${row['Nomor DO'] || '—'}`;
    ui.driver.replaceChildren();
    const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.disabled = true; placeholder.textContent = 'Pilih driver'; ui.driver.append(placeholder);
    for (const name of drivers) { const option = document.createElement('option'); option.value = name; option.textContent = name; ui.driver.append(option); }
    ui.driver.value = String(row['Nama Driver'] ?? '');
    ui.deliveryDate.value = row._deliveryDate || '';
    const status = String(row['Status Aktual DO'] ?? '');
    ui.deliveryStatus.value = ['Terkirim', 'Batal Sebagian', 'Batal Total'].includes(status) ? status : '';
    ui.editMessage.hidden = true;
    window.bootstrap.Modal.getOrCreateInstance(ui.modal).show();
  }
  function setEditMessage(message, kind) { ui.editMessage.className = `alert alert-${kind}`; ui.editMessage.textContent = message; ui.editMessage.hidden = false; }
  function setPageState(state, message = '') {
    ui.loading.hidden = state !== 'loading';
    ui.error.hidden = state !== 'error';
    ui.card.hidden = state !== 'loaded' || rows.length === 0;
    ui.empty.hidden = state !== 'loaded' || rows.length !== 0;
    if (state === 'error') ui.error.textContent = message;
  }
  async function loadRows() {
    setPageState('loading');
    try {
      const response = await window.PortalAuth.fetch(API, { headers: { Accept: 'application/json' } });
      const result = await response.json();
      if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || 'Raw Data gagal dimuat.');
      rows = result.data;
      drivers = result.drivers || [...new Set(rows.map((row) => String(row['Nama Driver'] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
      page = 1;
      setPageState('loaded');
      if (rows.length) render();
    } catch (error) {
      rows = [];
      setPageState('error', error.message || 'Raw Data gagal dimuat.');
    }
  }
  async function saveEdit(event) {
    event.preventDefault();
    if (user.role === 'viewer') { setEditMessage('Akun Viewer hanya dapat membaca Raw Data.', 'danger'); return; }
    if (!ui.form.reportValidity()) return;
    if (!window.confirm('Simpan perubahan Nama Driver, Tanggal Kiriman, dan Status Aktual DO untuk DO ini?')) return;
    ui.form.dataset.idempotencyKey ||= crypto.randomUUID();
    ui.save.disabled = true;
    setEditMessage('Menyimpan perubahan…', 'info');
    try {
      const response = await window.PortalAuth.fetch('/.netlify/functions/dashboard', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': ui.form.dataset.idempotencyKey },
        body: JSON.stringify({ action: 'updateRawDelivery', rowNumber: Number(ui.form.dataset.rowNumber), doNumber: ui.form.dataset.doNumber, recordToken: ui.form.dataset.recordToken, driverName: ui.driver.value, deliveryDate: ui.deliveryDate.value, deliveryStatus: ui.deliveryStatus.value }),
      });
      const result = await response.json();
      if (!response.ok || result.status !== 'success') throw new Error(result.message || 'Perubahan gagal disimpan.');
      ui.feedback.className = 'alert alert-success'; ui.feedback.textContent = result.message || 'Raw Data berhasil diperbarui.'; ui.feedback.hidden = false;
      window.bootstrap.Modal.getOrCreateInstance(ui.modal).hide();
      await loadRows();
    } catch (error) { setEditMessage(error.message || 'Perubahan gagal disimpan.', 'danger'); }
    finally { ui.save.disabled = false; }
  }
  async function start() {
    try { user = await window.PortalAuth.getProfile(); }
    catch { return; }
    ui.actionHeading.hidden = user.role === 'viewer';
    ui.refresh.addEventListener('click', loadRows);
    ui.search.addEventListener('input', () => { page = 1; render(); });
    ui.date.addEventListener('change', () => { page = 1; render(); });
    ui.status.addEventListener('change', () => { page = 1; render(); });
    ui.pageSize.addEventListener('change', () => { page = 1; render(); });
    ui.prev.addEventListener('click', () => { if (page > 1) { page -= 1; render(); } });
    ui.next.addEventListener('click', () => { page += 1; render(); });
    ui.form.addEventListener('submit', saveEdit);
    ui.form.addEventListener('input', () => { if (ui.form.dataset.idempotencyKey) delete ui.form.dataset.idempotencyKey; });
    loadRows();
  }
  document.addEventListener('DOMContentLoaded', start, { once: true });
})();
