const API_URL = '/.netlify/functions/dashboard';
const moneyFormat = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const displayDate = new Intl.DateTimeFormat('id-ID', { dateStyle: 'full', timeZone: 'Asia/Jakarta' });
const displayDateShort = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const statusMeta = {
  sedangDikirim: { label: 'Sedang Dikirim', className: 'in-transit' },
  terkirim: { label: 'Terkirim', className: 'delivered' },
  batalSebagian: { label: 'Batal Sebagian', className: 'partial' },
  batalTotal: { label: 'Batal Total', className: 'cancelled' },
};
const state = { drivers: [], map: null, markerLayer: null, activeDriver: null, loading: false };
const sheetState = { tab: null, data: [], bopHeaders: [], bopDetails: [] };
const elements = {
  todayLabel: document.getElementById('todayLabel'), updatedAt: document.getElementById('updatedAt'),
  refreshButton: document.getElementById('refreshButton'), loading: document.getElementById('loading'),
  grid: document.getElementById('driverGrid'), empty: document.getElementById('emptyState'),
  notice: document.getElementById('notice'), dialog: document.getElementById('detailDialog'),
  dialogTitle: document.getElementById('dialogTitle'), dialogSummary: document.getElementById('dialogSummary'),
  deliveryRows: document.getElementById('deliveryRows'), mapNote: document.getElementById('mapNote'),
};

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function cardTemplate(driver, index) {
  const statuses = [
    ['sedangDikirim', 'Sedang Dikirim', ''], ['terkirim', 'Terkirim', 'delivered'],
    ['batalSebagian', 'Batal Sebagian', 'partial'], ['batalTotal', 'Batal Total', 'cancelled'],
  ];
  const statusHTML = statuses.map(([key, label, className]) => `<div class="status-item ${className}"><span class="status-name"><i class="status-dot"></i>${label}</span><strong>${Number(driver[key]) || 0}</strong></div>`).join('');
  return `<article class="driver-card">
    <div class="card-top"><div><h2 class="driver-name">${escapeHTML(driver.name)}</h2><p class="total-label">Total Kiriman</p></div><span class="total-value">${Number(driver.total) || 0} DO</span></div>
    <div class="status-grid">${statusHTML}</div>
    <div class="card-footer"><div class="deposit"><span class="deposit-label">Setoran · <span class="deposit-count">${Number(driver.setoranToko) || 0} toko</span></span><strong class="deposit-value">${moneyFormat.format(Number(driver.totalSetoran) || 0)}</strong></div>
    <button class="detail-button" type="button" data-driver="${index}">Lihat Daftar Kiriman&nbsp; →</button></div>
  </article>`;
}

function render() {
  elements.grid.innerHTML = state.drivers.map(cardTemplate).join('');
  elements.empty.hidden = state.loading || state.drivers.length > 0;
  elements.grid.hidden = state.loading || state.drivers.length === 0;
  elements.grid.querySelectorAll('[data-driver]').forEach((button) => button.addEventListener('click', () => openDetails(Number(button.dataset.driver))));
}

async function loadDashboard() {
  if (state.loading) return;
  state.loading = true;
  elements.refreshButton.disabled = true;
  elements.loading.hidden = false;
  elements.empty.hidden = true;
  elements.grid.hidden = true;
  elements.notice.hidden = true;
  try {
    const response = await fetch(API_URL, { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || 'Respons API tidak valid.');
    state.drivers = result.data;
    elements.updatedAt.textContent = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date());
    render();
  } catch (error) {
    state.drivers = [];
    render();
    elements.notice.textContent = `${error.message || 'Koneksi ke server gagal.'} Silakan coba refresh kembali.`;
    elements.notice.hidden = false;
  } finally {
    state.loading = false;
    elements.loading.hidden = true;
    elements.refreshButton.disabled = false;
    render();
  }
}

function markerIcon(category) {
  const className = statusMeta[category]?.className || 'in-transit';
  const symbol = category === 'sedangDikirim' ? '' : '✓';
  return L.divIcon({ className: '', html: `<span class="map-marker ${className}">${symbol}</span>`, iconSize: [27, 27], iconAnchor: [13, 13], popupAnchor: [0, -13] });
}

function openDetails(index) {
  const driver = state.drivers[index];
  if (!driver) return;
  state.activeDriver = driver;
  elements.dialogTitle.textContent = driver.name;
  elements.dialogSummary.textContent = `${driver.total} kiriman · ${moneyFormat.format(Number(driver.totalSetoran) || 0)} total setoran`;
  elements.deliveryRows.innerHTML = (driver.deliveryList || []).map((delivery) => {
    const meta = statusMeta[delivery.category] || statusMeta.sedangDikirim;
    const dateText = String(delivery.date || '').trim();
    const parsedDate = dateText ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(dateText) ? `${dateText}T00:00:00Z` : dateText) : null;
    const formattedDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? displayDateShort.format(parsedDate) : dateText || '—';
    return `<tr><td>${escapeHTML(delivery.do)}</td><td title="${escapeHTML(delivery.customer)}">${escapeHTML(delivery.customer || '—')}</td><td><span class="status-pill ${meta.className}">${escapeHTML(delivery.status || meta.label)}</span></td><td>${escapeHTML(formattedDate)}</td></tr>`;
  }).join('') || '<tr><td colspan="4">Tidak ada detail kiriman.</td></tr>';
  elements.dialog.showModal();
  requestAnimationFrame(() => renderMap(driver));
}

function renderMap(driver) {
  if (!window.L) {
    elements.mapNote.textContent = 'Peta tidak dapat dimuat. Periksa koneksi internet.';
    elements.mapNote.hidden = false;
    return;
  }
  if (!state.map) {
    state.map = L.map('map', { scrollWheelZoom: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(state.map);
  }
  if (state.markerLayer) state.markerLayer.clearLayers();
  else state.markerLayer = L.layerGroup().addTo(state.map);
  const bounds = [];
  (driver.deliveryList || []).forEach((delivery) => {
    if (!Number.isFinite(delivery.lat) || !Number.isFinite(delivery.lng)) return;
    const marker = L.marker([delivery.lat, delivery.lng], { icon: markerIcon(delivery.category) });
    const content = `<strong>${escapeHTML(delivery.customer || 'Pelanggan')}</strong><br>DO: ${escapeHTML(delivery.do)}<br>Alamat: ${escapeHTML(delivery.address || '—')}<br>Status: ${escapeHTML(delivery.status || 'Sedang Dikirim')}`;
    marker.bindPopup(content).addTo(state.markerLayer);
    bounds.push([delivery.lat, delivery.lng]);
  });
  elements.mapNote.textContent = 'Koordinat lokasi tidak tersedia atau tidak valid untuk kiriman ini.';
  elements.mapNote.hidden = bounds.length > 0;
  if (bounds.length === 1) state.map.setView(bounds[0], 14);
  else if (bounds.length > 1) state.map.fitBounds(bounds, { padding: [25, 25], maxZoom: 15 });
  else state.map.setView([-6.817, 107.137], 10);
  setTimeout(() => state.map.invalidateSize(), 80);
}

elements.todayLabel.textContent = displayDate.format(new Date());
elements.refreshButton.addEventListener('click', () => sheetState.tab ? openSheet(sheetState.tab) : loadDashboard());
document.querySelector('[data-refresh]').addEventListener('click', loadDashboard);
document.getElementById('closeDialog').addEventListener('click', () => elements.dialog.close());
elements.dialog.addEventListener('click', (event) => { if (event.target === elements.dialog) elements.dialog.close(); });
elements.dialog.addEventListener('close', () => { state.activeDriver = null; });
loadDashboard();

const tabConfig = {
  raw: { title: 'Raw Data', description: 'Data sumber pengiriman dan status DO.', view: 'raw', columns: ['Nomor SO', 'Nomor DO', 'Name of the ship-to party', 'Nama Driver', 'Alamat', 'Tanggal Kiriman', 'Status Aktual DO', 'Reason Batal'] },
  deposits: { title: 'Setoran', description: 'Data setoran toko berdasarkan spreadsheet operasional.', view: 'deposits', columns: ['Tanggal Setor', 'Nama Toko', 'Kode Toko', 'No DO', 'Tipe Pembayaran', 'Value Batal/CN', 'Value Transfer', 'Total', 'Created By', 'Created At'] },
  archiveDo: { title: 'Archive Status DO', description: 'Arsip status dan hasil pengiriman DO.', view: 'archiveDo', columns: ['No DO', 'Kode Toko', 'Nama Toko', 'Alamat', 'Salesman', 'Value', 'Tanggal DO', 'Tanggal PGI', 'Pengirim', 'Status DO', 'Status Aktual DO', 'Tanggal Aktual Kirim', 'Reason Kirim Ulang', 'Reason Batal'] },
  archiveDeposits: { title: 'Archive Setoran', description: 'Arsip transaksi setoran.', view: 'archiveDeposits', columns: ['Input', 'Tanggal Setor', 'Nama Toko', 'Kode Toko', 'No DO', 'Tipe Pembayaran', 'Value Batal/CN', 'Value Transfer', 'Total', 'Created By'] },
  expenses: { title: 'Form Biaya', description: 'Pilih form dari Header_Biaya berdasarkan Form_ID untuk melihat dan mencetak form.', view: 'expenseForms', columns: ['Form_ID', 'Tanggal Form', 'Nama Driver', 'Plat No'] },
};

const pageTitle = document.getElementById('pageTitle');
const pageDescription = document.getElementById('pageDescription');
const dashboardPanel = document.getElementById('dashboardPanel');
const sheetPanel = document.getElementById('sheetPanel');
const sheetHead = document.getElementById('sheetHead');
const sheetRows = document.getElementById('sheetRows');
const sheetSearch = document.getElementById('sheetSearch');
const sheetMessage = document.getElementById('sheetMessage');
const rowCount = document.getElementById('rowCount');
const expenseDialog = document.getElementById('expenseDialog');

function currentConfig() { return tabConfig[sheetState.tab]; }

function renderSheetRows() {
  const config = currentConfig();
  if (!config) return;
  const query = sheetSearch.value.trim().toLocaleLowerCase('id-ID');
  const visible = sheetState.data.filter((row) => !query || config.columns.some((column) => String(row[column] ?? '').toLocaleLowerCase('id-ID').includes(query)));
  rowCount.textContent = `${visible.length.toLocaleString('id-ID')} baris`;
  sheetRows.innerHTML = visible.map((row) => `<tr>${config.columns.map((column) => {
    const value = row[column] ?? '';
    if (sheetState.tab === 'expenses' && column === 'Form_ID') return `<td><button class="form-id-button" type="button" data-form-id="${escapeHTML(value)}">${escapeHTML(value || '—')}</button></td>`;
    return `<td>${escapeHTML(value)}</td>`;
  }).join('')}</tr>`).join('') || `<tr><td colspan="${config.columns.length}" class="table-empty">${sheetState.data.length ? 'Tidak ada data yang cocok.' : 'Tidak ada data pada sheet ini.'}</td></tr>`;
  sheetRows.querySelectorAll('[data-form-id]').forEach((button) => button.addEventListener('click', () => openExpense(button.dataset.formId)));
}

async function openSheet(tab) {
  const config = tabConfig[tab];
  sheetState.tab = tab;
  pageTitle.textContent = config.title;
  pageDescription.textContent = config.description;
  dashboardPanel.hidden = true;
  sheetPanel.hidden = false;
  sheetMessage.hidden = false;
  sheetMessage.textContent = 'Memuat data…';
  sheetHead.innerHTML = `<tr>${config.columns.map((column) => `<th>${escapeHTML(column)}</th>`).join('')}</tr>`;
  sheetRows.innerHTML = '';
  sheetSearch.value = '';
  try {
    const response = await fetch(`${API_URL}?view=${encodeURIComponent(config.view)}`, { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || 'Data gagal dimuat.');
    sheetState.data = result.data;
    sheetState.bopHeaders = result.bopHeaders || [];
    sheetState.bopDetails = result.bopDetails || [];
    sheetMessage.hidden = true;
    renderSheetRows();
  } catch (error) {
    sheetState.data = [];
    sheetRows.innerHTML = '';
    rowCount.textContent = '';
    sheetMessage.textContent = `${error.message || 'Koneksi ke server gagal.'} Silakan muat ulang tab.`;
  }
}

function openExpense(formId) {
  const header = sheetState.data.find((row) => String(row.Form_ID ?? '').trim() === formId);
  if (!header) return;
  const bop = sheetState.bopHeaders.find((row) => String(row.Form_ID ?? '').trim() === formId);
  const details = sheetState.bopDetails.filter((row) => String(row.Form_ID ?? '').trim() === formId);
  document.getElementById('expenseTitle').textContent = `Form Biaya · ${formId}`;
  document.getElementById('expenseSummary').textContent = `${header['Nama Driver'] || '—'} · ${header['Plat No'] || '—'} · ${header['Tanggal Form'] || '—'}`;
  const expenseLines = details.map((item) => `<tr><td>${escapeHTML(item['Kategori Biaya'] || '')}</td><td>${escapeHTML(item.Keterangan || '')}</td><td>${moneyFormat.format(Number(item.Subtotal) || 0)}</td></tr>`).join('');
  document.getElementById('expensePrintContent').innerHTML = `<div class="print-form"><h2>BIAYA PENGIRIMAN</h2><dl><dt>Form ID</dt><dd>${escapeHTML(formId)}</dd><dt>Nama Driver</dt><dd>${escapeHTML(header['Nama Driver'] || '—')}</dd><dt>Plat No</dt><dd>${escapeHTML(header['Plat No'] || '—')}</dd><dt>Tanggal</dt><dd>${escapeHTML(header['Tanggal Form'] || '—')}</dd>${bop ? `<dt>Pasar/Blok</dt><dd>${escapeHTML(bop['Pasar/Blok'] || '—')}</dd>` : ''}</dl><h3>Rincian Biaya Operasional</h3><table><thead><tr><th>Kategori</th><th>Keterangan</th><th>Subtotal</th></tr></thead><tbody>${expenseLines || '<tr><td colspan="3">Tidak ada rincian biaya untuk Form_ID ini.</td></tr>'}</tbody></table><p class="print-total">Total biaya: ${moneyFormat.format(details.reduce((sum, item) => sum + (Number(item.Subtotal) || 0), 0))}</p></div>`;
  expenseDialog.showModal();
}

document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach((tab) => tab.classList.toggle('active', tab === button));
  if (button.dataset.tab === 'dashboard') {
    sheetPanel.hidden = true;
    dashboardPanel.hidden = false;
    pageTitle.textContent = 'Dashboard Delivery Monitoring';
    pageDescription.textContent = 'Ringkasan kiriman per driver, status pengiriman, dan setoran.';
  } else openSheet(button.dataset.tab);
}));
sheetSearch.addEventListener('input', renderSheetRows);
document.getElementById('closeExpense').addEventListener('click', () => expenseDialog.close());
document.getElementById('printExpense').addEventListener('click', () => window.print());
