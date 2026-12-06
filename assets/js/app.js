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
const elements = {
  todayLabel: document.getElementById('todayLabel'), updatedAt: document.getElementById('updatedAt'),
  refreshButton: document.getElementById('refreshButton'), loading: document.getElementById('loading'),
  grid: document.getElementById('driverGrid'), empty: document.getElementById('emptyState'),
  notice: document.getElementById('notice'), dialog: document.getElementById('detailDialog'),
  dialogTitle: document.getElementById('dialogTitle'), dialogSummary: document.getElementById('dialogSummary'),
  deliveryRows: document.getElementById('deliveryRows'), mapNote: document.getElementById('mapNote'),
};

function todayISO() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}`;
}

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
    const response = await fetch(`${API_URL}?date=${encodeURIComponent(todayISO())}`, { headers: { Accept: 'application/json' } });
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
    return `<tr><td>${escapeHTML(delivery.do)}</td><td title="${escapeHTML(delivery.customer)}">${escapeHTML(delivery.customer || '—')}</td><td><span class="status-pill ${meta.className}">${escapeHTML(delivery.status || meta.label)}</span></td><td>${escapeHTML(delivery.date ? displayDateShort.format(new Date(`${delivery.date}T00:00:00Z`)) : '—')}</td></tr>`;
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
elements.refreshButton.addEventListener('click', loadDashboard);
document.querySelector('[data-refresh]').addEventListener('click', loadDashboard);
document.getElementById('closeDialog').addEventListener('click', () => elements.dialog.close());
elements.dialog.addEventListener('click', (event) => { if (event.target === elements.dialog) elements.dialog.close(); });
elements.dialog.addEventListener('close', () => { state.activeDriver = null; });
loadDashboard();
