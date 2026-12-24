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
const sheetState = { tab: null, data: [], drivers: [], bopHeaders: [], bopDetails: [], kuliHeaders: [], kuliDetails: [] };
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
  return `<article class="driver-card card border-0 shadow"><div class="card-body p-0">
    <div class="card-top"><div><h2 class="driver-name">${escapeHTML(driver.name)}</h2><p class="total-label">Total Kiriman</p></div><span class="total-value">${Number(driver.total) || 0} DO</span></div>
    <div class="status-grid">${statusHTML}</div>
    </div><div class="card-footer bg-white"><div class="deposit"><span class="deposit-label">Setoran · <span class="deposit-count">${Number(driver.setoranToko) || 0} toko</span></span><strong class="deposit-value">${moneyFormat.format(Number(driver.totalSetoran) || 0)}</strong></div>
    <button class="detail-button btn btn-sm btn-outline-primary" type="button" data-driver="${index}">Lihat Daftar Kiriman&nbsp; →</button></div>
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
    const response = await window.PortalAuth.fetch(API_URL, { headers: { Accept: 'application/json' } });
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
  raw: { title: 'Raw Data', description: 'Pilih baris untuk mengubah driver, tanggal kiriman, dan status aktual DO.', view: 'raw', columns: ['Nomor SO', 'Nomor DO', 'Name of the ship-to party', 'Nama Driver', 'Alamat', 'Tanggal Kiriman', 'Status Aktual DO', 'Aksi'] },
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
  const columns = config.columns.filter((column) => !(sheetState.tab === 'raw' && column === 'Aksi' && window.portalUser?.role === 'viewer'));
  const query = sheetSearch.value.trim().toLocaleLowerCase('id-ID');
  const visible = sheetState.data.filter((row) => !query || columns.some((column) => String(row[column] ?? '').toLocaleLowerCase('id-ID').includes(query)));
  rowCount.textContent = `${visible.length.toLocaleString('id-ID')} baris`;
  sheetRows.innerHTML = visible.map((row) => `<tr>${columns.map((column) => {
    const value = row[column] ?? '';
    if (sheetState.tab === 'raw' && column === 'Tanggal Kiriman') return `<td>${escapeHTML(row._deliveryDate || value)}</td>`;
    if (sheetState.tab === 'raw' && column === 'Aksi') return `<td><button class="edit-row-button" type="button" data-edit-row="${escapeHTML(row._sheetRow)}">Edit</button></td>`;
    if (sheetState.tab === 'expenses' && column === 'Form_ID') return `<td><button class="form-id-button" type="button" data-form-id="${escapeHTML(value)}">${escapeHTML(value || '—')}</button></td>`;
    return `<td>${escapeHTML(value)}</td>`;
  }).join('')}</tr>`).join('') || `<tr><td colspan="${columns.length}" class="table-empty">${sheetState.data.length ? 'Tidak ada data yang cocok.' : 'Tidak ada data pada sheet ini.'}</td></tr>`;
  sheetRows.querySelectorAll('[data-form-id]').forEach((button) => button.addEventListener('click', () => startExpensePreview(button.dataset.formId)));
  sheetRows.querySelectorAll('[data-edit-row]').forEach((button) => button.addEventListener('click', () => openDeliveryEditor(Number(button.dataset.editRow))));
}

async function openSheet(tab) {
  const config = tabConfig[tab];
  window.portalUser = await window.PortalAuth.getProfile();
  sheetState.tab = tab;
  pageTitle.textContent = config.title;
  pageDescription.textContent = config.description;
  dashboardPanel.hidden = true;
  sheetPanel.hidden = false;
  sheetMessage.hidden = false;
  sheetMessage.textContent = 'Memuat data…';
  const columns = config.columns.filter((column) => !(tab === 'raw' && column === 'Aksi' && window.portalUser.role === 'viewer'));
  sheetHead.innerHTML = `<tr>${columns.map((column) => `<th>${escapeHTML(column)}</th>`).join('')}</tr>`;
  sheetRows.innerHTML = '';
  sheetSearch.value = '';
  try {
    const response = await window.PortalAuth.fetch(`${API_URL}?view=${encodeURIComponent(config.view)}`, { headers: { Accept: 'application/json' } });
    const result = await response.json();
    if (!response.ok || result.status !== 'success' || !Array.isArray(result.data)) throw new Error(result.message || 'Data gagal dimuat.');
    sheetState.data = result.data;
    sheetState.drivers = result.drivers || [];
    sheetState.bopHeaders = result.bopHeaders || [];
    sheetState.bopDetails = result.bopDetails || [];
    sheetState.kuliHeaders = result.kuliHeaders || [];
    sheetState.kuliDetails = result.kuliDetails || [];
    sheetMessage.hidden = true;
    renderSheetRows();
  } catch (error) {
    sheetState.data = [];
    sheetRows.innerHTML = '';
    rowCount.textContent = '';
    sheetMessage.textContent = `${error.message || 'Koneksi ke server gagal.'} Silakan muat ulang tab.`;
  }
}

function renderExpenseForm(formId) {
  const header = sheetState.data.find((row) => String(row.Form_ID ?? '').trim() === formId);
  if (!header) return;
  const bop = sheetState.bopHeaders.filter((row) => String(row.Form_ID ?? '').trim() === formId);
  const details = sheetState.bopDetails.filter((row) => String(row.Form_ID ?? '').trim() === formId);
  const formDate = String(header._formDate || '').trim();
  const kuliForms = sheetState.kuliHeaders.filter((row) => normalizedName(row['Nama Driver']) === normalizedName(header['Nama Driver']) && String(row._kuliDate || '').trim() === formDate);
  const kuliFormIds = new Set(kuliForms.map((row) => String(row.Form_ID ?? '').trim()));
  const kuliIds = new Set(kuliForms.map((row) => String(row.Kuli_ID ?? '').trim()));
  const kuliDetails = sheetState.kuliDetails.filter((row) => kuliIds.has(String(row.Kuli_ID ?? '').trim()) || kuliFormIds.has(String(row.Form_ID ?? '').trim()));
  const expenseRows = details.map((item) => ({ item, market: bop.find((entry) => String(entry.BOP_ID ?? '').trim() === String(item.BOP_ID ?? '').trim())?.['Pasar/Blok'] || '' }));
  const productCategories = ['MNG', 'COCONUT LIQUID', 'COCONUT POWDER', 'SEASONED FLOUR', 'SAUCE', 'LARASA', 'KPS', 'HPI', 'MSBI', 'CURRY POUX', 'SALT'];
  const productRows = productCategories.map((category) => {
    const matches = kuliDetails.filter((item) => normalizedName(item.Kategori) === normalizedName(category));
    const qty = matches.reduce((sum, item) => sum + (Number(item['Qty Carton']) || 0), 0);
    const subtotal = matches.reduce((sum, item) => sum + (Number(item.Subtotal) || 0), 0);
    const rates = [...new Set(matches.map((item) => Number(item['Rupiah/Crt'])).filter(Number.isFinite))];
    return { category, qty, subtotal, rate: rates.length === 1 ? rates[0] : null, note: matches.map((item) => String(item.Keterangan || '').trim()).filter(Boolean).join(', ') };
  });
  const rupiah = (value) => value ? new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(value) : '-';
  const categoriesFor = (value) => {
    const category = normalizedName(value);
    if (category.includes('parkir')) return 'parkir';
    if (category.includes('tol')) return 'tol';
    if (category.includes('service') || category.includes('maintenance')) return 'service';
    return 'other';
  };
  const amountFor = (item, category) => categoriesFor(item['Kategori Biaya']) === category ? Number(item.Subtotal) || 0 : 0;
  const date = formatExpenseDate(formDate || header['Tanggal Form']);
  const driver = header['Nama Driver'] || '—';
  const totalBop = details.reduce((sum, item) => sum + (Number(item.Subtotal) || 0), 0);
  const totalKuli = kuliDetails.reduce((sum, item) => sum + (Number(item.Subtotal) || 0), 0);
  const total = totalBop + totalKuli;
  const expenseTableRows = Array.from({ length: 11 }, (_, index) => {
    const entries = index === 10 ? expenseRows.slice(10) : expenseRows[index] ? [expenseRows[index]] : [];
    const amounts = ['parkir', 'tol', 'service', 'other'].map((category) => entries.reduce((sum, entry) => sum + amountFor(entry.item, category), 0));
    const market = [...new Set(entries.map((entry) => entry.market).filter(Boolean))].join(', ');
    const expenseNotes = entries.map((entry) => String(entry.item.Keterangan || '').trim()).filter(Boolean).join('; ');
    return `<tr><td class="cell-center">${index + 1}</td><td></td><td></td><td>${escapeHTML(market)}</td>${amounts.map((amount) => `<td class="cell-number">${amount ? rupiah(amount) : '-'}</td>`).join('')}<td>${escapeHTML(expenseNotes)}</td></tr>`;
  }).join('');
  const productTableRows = productRows.map((product, index) => `<tr><td class="product-name">${escapeHTML(product.category)}</td><td class="cell-number">${product.qty ? rupiah(product.qty) : '-'}</td><td class="cell-number">-</td><td class="cell-number">${product.rate ? rupiah(product.rate) : '-'}</td><td class="cell-number">${product.subtotal ? rupiah(product.subtotal) : '-'}</td><td>${escapeHTML(product.note || '')}</td></tr>`).join('');
  const words = terbilangRupiah(total);
  return `<article class="print-form">
    <header class="print-form-header"><img src="/assets/images/TNS.png" alt="TNS Tumbakmas Niagasakti"><h1>BIAYA PENGIRIMAN</h1><div><strong>Tanggal :</strong> ${escapeHTML(date)}</div></header>
    <section class="print-identity"><div><strong>Nama Supir :</strong> ${escapeHTML(driver)}</div><div><strong>Zona :</strong></div><div><strong>Area/Sub Area :</strong></div><div><strong>No. Polisi :</strong> ${escapeHTML(header['Plat No'] || '')}</div><div><strong>Form ID :</strong> ${escapeHTML(formId)}</div><div></div></section>
    <h3 class="print-section-title">Rincian Biaya Operasional</h3>
    <table class="expense-grid operational-grid"><thead><tr><th rowspan="2">No</th><th rowspan="2">Nama Toko</th><th rowspan="2">No BP</th><th rowspan="2">Pasar / Blok</th><th colspan="2">Biaya Parking &amp; Toll</th><th rowspan="2">Biaya Service &amp; Maintenance</th><th rowspan="2">Lain-lain</th><th rowspan="2">Keterangan</th></tr><tr><th>Parkir</th><th>Tol</th></tr></thead><tbody>${expenseTableRows}<tr class="subtotal-row"><td colspan="4">SUB TOTAL</td><td>${rupiah(details.reduce((sum, item) => sum + amountFor(item, 'parkir'), 0))}</td><td>${rupiah(details.reduce((sum, item) => sum + amountFor(item, 'tol'), 0))}</td><td>${rupiah(details.reduce((sum, item) => sum + amountFor(item, 'service'), 0))}</td><td>${rupiah(details.reduce((sum, item) => sum + amountFor(item, 'other'), 0))}</td><td></td></tr></tbody></table>
    <h3 class="print-section-title">Rincian Produk &amp; Biaya Kuli</h3>
    <table class="expense-grid product-grid"><thead><tr><th>Product Category</th><th>Jumlah CRT Daftar Muat</th><th>Jumlah CRT Claim</th><th>Rupiah/CRT</th><th>Biaya Kuli</th><th>Keterangan</th></tr></thead><tbody>${productTableRows}<tr class="subtotal-row"><td>SUB TOTAL</td><td>${rupiah(productRows.reduce((sum, item) => sum + item.qty, 0))}</td><td>-</td><td></td><td>${rupiah(totalKuli)}</td><td></td></tr></tbody></table>
    <section class="print-signatures"><div class="signature-approvals"><div><strong>Diajukan Oleh</strong><b>DRIVER</b><span>(Nama Jelas, Paraf, Tgl)</span></div><div><strong>Telah di Verifikasi Sesuai BP Terkirim</strong><b>SUPERVISOR (T&amp;D / WH)</b><span>(Nama Jelas, Paraf, Tgl)</span></div></div><div class="signature-total"><div class="total-label">TOTAL</div><strong>Rp <span>${rupiah(total)}</span></strong><small>TERBILANG :</small><b>${escapeHTML(words)}</b></div></section>
  </article>`;
}

function startExpensePreview(formId) {
  const forms = sheetState.data.filter((row) => String(row.Form_ID ?? '').trim());
  const options = forms.map((row) => {
    const id = String(row.Form_ID).trim();
    const label = `${id} · ${row['Nama Driver'] || 'Driver'} · ${formatExpenseDate(row._formDate || row['Tanggal Form'])}`;
    return `<option value="${escapeHTML(id)}">${escapeHTML(label)}</option>`;
  }).join('');
  const first = document.getElementById('expenseFormOne');
  first.innerHTML = options;
  first.value = formId;
  renderExpensePreview();
  expenseDialog.showModal();
}

function renderExpensePreview() {
  const first = document.getElementById('expenseFormOne').value;
  document.getElementById('expensePrintContent').innerHTML = `<div class="print-sheet-preview">${renderExpenseForm(first) || ''}</div>`;
  document.getElementById('expenseSummary').textContent = `Form ID: ${first || '—'} · satu form per lembar A4 portrait.`;
}

function normalizedName(value) { return String(value ?? '').trim().toLocaleLowerCase('id-ID'); }
function formatExpenseDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return `${Number(match[3])}/${Number(match[2])}/${match[1]}`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? text : new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(date);
}
function terbilangRupiah(input) {
  const number = Math.floor(Math.abs(Number(input) || 0));
  if (!number) return 'Nol Rupiah';
  const small = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  function say(n) {
    if (n < 12) return small[n];
    if (n < 20) return `${say(n - 10)} Belas`;
    if (n < 100) return `${say(Math.floor(n / 10))} Puluh ${say(n % 10)}`.trim();
    if (n < 200) return `Seratus ${say(n - 100)}`.trim();
    if (n < 1000) return `${say(Math.floor(n / 100))} Ratus ${say(n % 100)}`.trim();
    if (n < 2000) return `Seribu ${say(n - 1000)}`.trim();
    if (n < 1000000) return `${say(Math.floor(n / 1000))} Ribu ${say(n % 1000)}`.trim();
    if (n < 1000000000) return `${say(Math.floor(n / 1000000))} Juta ${say(n % 1000000)}`.trim();
    if (n < 1000000000000) return `${say(Math.floor(n / 1000000000))} Miliar ${say(n % 1000000000)}`.trim();
    return `${say(Math.floor(n / 1000000000000))} Triliun ${say(n % 1000000000000)}`.trim();
  }
  return `${say(number).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function openDeliveryEditor(rowNumber) {
  if (window.portalUser?.role === 'viewer') return;
  const row = sheetState.data.find((item) => Number(item._sheetRow) === rowNumber);
  if (!row) return;
  document.getElementById('editDeliveryDo').textContent = `Nomor DO: ${row['Nomor DO'] || '—'}`;
  document.getElementById('editDriver').innerHTML = sheetState.drivers.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  document.getElementById('editDriver').value = String(row['Nama Driver'] || '');
  document.getElementById('editDeliveryDate').value = row._deliveryDate || '';
  document.getElementById('editDeliveryStatus').value = ['Terkirim', 'Batal Sebagian', 'Batal Total'].includes(row['Status Aktual DO']) ? row['Status Aktual DO'] : 'Terkirim';
  document.getElementById('editDeliveryMessage').hidden = true;
  document.getElementById('editDeliveryForm').dataset.rowNumber = String(rowNumber);
  document.getElementById('editDeliveryForm').dataset.doNumber = String(row['Nomor DO'] || '');
  document.getElementById('editDeliveryForm').dataset.recordToken = String(row._editToken || '');
  document.getElementById('editDeliveryDialog').showModal();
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
document.getElementById('expenseFormOne').addEventListener('change', renderExpensePreview);
const editDeliveryDialog = document.getElementById('editDeliveryDialog');
document.getElementById('closeEditDelivery').addEventListener('click', () => editDeliveryDialog.close());
document.getElementById('editDeliveryForm').addEventListener('input', (event) => {
  if (event.currentTarget.dataset.idempotencyKey) delete event.currentTarget.dataset.idempotencyKey;
});
document.getElementById('editDeliveryForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const saveButton = document.getElementById('saveDelivery');
  const message = document.getElementById('editDeliveryMessage');
  form.dataset.idempotencyKey ||= crypto.randomUUID();
  saveButton.disabled = true;
  message.hidden = false;
  message.textContent = 'Menyimpan perubahan…';
  try {
    const response = await window.PortalAuth.fetch(API_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': form.dataset.idempotencyKey },
      body: JSON.stringify({
        action: 'updateRawDelivery', rowNumber: Number(form.dataset.rowNumber), doNumber: form.dataset.doNumber, recordToken: form.dataset.recordToken,
        driverName: document.getElementById('editDriver').value,
        deliveryDate: document.getElementById('editDeliveryDate').value,
        deliveryStatus: document.getElementById('editDeliveryStatus').value,
      }),
    });
    const result = await response.json();
    if (!response.ok || result.status !== 'success') throw new Error(result.message || 'Perubahan gagal disimpan.');
    delete form.dataset.idempotencyKey;
    editDeliveryDialog.close();
    await openSheet('raw');
  } catch (error) {
    message.textContent = error.message || 'Perubahan gagal disimpan.';
  } finally {
    saveButton.disabled = false;
  }
});
