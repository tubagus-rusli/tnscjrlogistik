'use strict';

(() => {
  const api = '/.netlify/functions/dashboard-data';
  const $ = (id) => document.getElementById(id);
  const elements = {
    refresh: $('dashboard-refresh'), loading: $('dashboard-loading'), error: $('dashboard-error'), empty: $('dashboard-empty'), results: $('dashboard-results'),
    deliveryMode: $('delivery-mode'), deliveryStart: $('delivery-start'), deliveryEnd: $('delivery-end'), deliveryEndWrap: $('delivery-end-wrap'),
    depositMode: $('deposit-mode'), depositStart: $('deposit-start'), depositEnd: $('deposit-end'), depositEndWrap: $('deposit-end-wrap'),
    activePeriod: $('active-period'), quality: $('quality-warning'), unmatched: $('unmatched-warning'), unmatchedSection: $('unmatched-section'), unmatchedRows: $('unmatched-rows'), driverRows: $('driver-rows'), driverCount: $('driver-count'),
    map: $('dashboard-map'), mapNote: $('map-note'), detailMap: $('driver-detail-map'), detailMapNote: $('driver-detail-map-note'), modal: $('driver-detail-modal'), modalTitle: $('driver-modal-title'), modalSummary: $('driver-modal-summary'),
    detailDeliveries: $('detail-deliveries'), detailDeposits: $('detail-deposits'),
  };
  const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
  const integer = new Intl.NumberFormat('id-ID');
  let summary = null;
  let leafletMap = null;
  let markerLayer = null;
  let detailLeafletMap = null;
  let detailMarkerLayer = null;
  let selectedDriver = null;
  let resizeObserver = null;

  function todayJakarta() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  }
  function formatDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' }).format(new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+07:00`)) : '—';
  }
  function periodValues() {
    const deliveryStart = elements.deliveryStart.value;
    const deliveryEnd = elements.deliveryMode.value === 'single' ? deliveryStart : elements.deliveryEnd.value;
    const depositStart = elements.depositStart.value;
    const depositEnd = elements.depositMode.value === 'single' ? depositStart : elements.depositEnd.value;
    return { deliveryStart, deliveryEnd, depositStart, depositEnd };
  }
  function syncMode(type) {
    const mode = elements[`${type}Mode`].value;
    const wrap = elements[`${type}EndWrap`];
    const start = elements[`${type}Start`];
    const end = elements[`${type}End`];
    wrap.hidden = mode !== 'range';
    if (!end.value || mode === 'single') end.value = start.value;
  }
  function showState(state, message = '') {
    elements.loading.hidden = state !== 'loading';
    elements.error.hidden = state !== 'error';
    elements.empty.hidden = state !== 'empty';
    elements.results.hidden = state !== 'data';
    if (state === 'error') elements.error.textContent = message;
  }
  function setText(id, value) { $(id).textContent = value; }
  function renderSummary(data) {
    setText('kpi-total-do', integer.format(data.summary.totalDO));
    setText('kpi-terkirim', integer.format(data.summary.terkirim));
    setText('kpi-batal-sebagian', integer.format(data.summary.batalSebagian));
    setText('kpi-batal-total', integer.format(data.summary.batalTotal));
    setText('kpi-sedang-dikirim', integer.format(data.summary.sedangDikirim));
    setText('kpi-setoran', money.format(data.summary.totalDeposits));
    setText('kpi-toko', integer.format(data.summary.uniqueStores));
    const period = data.period;
    elements.activePeriod.textContent = `Pengiriman: ${formatDate(period.deliveryStart)}${period.deliveryEnd !== period.deliveryStart ? ` – ${formatDate(period.deliveryEnd)}` : ''} · Setoran: ${formatDate(period.depositStart)}${period.depositEnd !== period.depositStart ? ` – ${formatDate(period.depositEnd)}` : ''}`;
    renderDrivers(data.drivers);
    renderWarnings(data);
    renderMap();
  }
  function badge(label, count, color) {
    const span = document.createElement('span');
    span.className = `badge bg-${color}`;
    span.textContent = `${label}: ${integer.format(count)}`;
    return span;
  }
  function renderDrivers(drivers) {
    elements.driverRows.replaceChildren();
    elements.driverCount.textContent = `${integer.format(drivers.length)} driver`;
    for (const driver of drivers) {
      const row = document.createElement('tr');
      const nameCell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'driver-select'; button.textContent = driver.name;
      button.addEventListener('click', () => openDriver(driver));
      nameCell.append(button); row.append(nameCell);
      const doCell = document.createElement('td'); doCell.textContent = integer.format(driver.total); row.append(doCell);
      const statusCell = document.createElement('td'); statusCell.className = 'status-badges';
      statusCell.append(badge('Terkirim', driver.terkirim, 'success'), badge('Batal sebagian', driver.batalSebagian, 'warning'), badge('Batal total', driver.batalTotal, 'danger'), badge('Dalam proses', driver.sedangDikirim, 'info')); row.append(statusCell);
      const depositCount = document.createElement('td'); depositCount.textContent = integer.format(driver.setoranCount); row.append(depositCount);
      const total = document.createElement('td'); total.textContent = money.format(driver.totalDeposit); row.append(total);
      elements.driverRows.append(row);
    }
  }
  function renderWarnings(data) {
    const q = data.quality;
    const warnings = [];
    if (q.invalidDeliveryDates) warnings.push(`${integer.format(q.invalidDeliveryDates)} baris DO memiliki Tanggal Kiriman kosong/tidak valid dan tidak masuk perhitungan periode.`);
    if (q.invalidDepositDates) warnings.push(`${integer.format(q.invalidDepositDates)} baris setoran memiliki Tanggal Setor kosong/tidak valid.`);
    if (q.unknownStatuses) warnings.push(`${integer.format(q.unknownStatuses)} DO memiliki status tidak dikenal dan dihitung sebagai Sedang Dikirim.`);
    if (q.duplicateNeedsReview) warnings.push(`${integer.format(q.duplicateNeedsReview)} duplikasi DO memiliki tanggal terbaru yang sama dan perlu pemeriksaan manual.`);
    if (q.blankStoreCodes) warnings.push(`${integer.format(q.blankStoreCodes)} baris tidak memiliki Kode Toko; nama toko tidak dipakai untuk pencocokan.`);
    if (q.inconsistentStoreNames) warnings.push(`${integer.format(q.inconsistentStoreNames)} Kode Toko memiliki lebih dari satu Nama Toko.`);
    elements.quality.hidden = warnings.length === 0;
    elements.quality.textContent = warnings.join(' ');
    const unmatchedTotal = data.unmatchedDeposits.reduce((sum, item) => sum + item.total, 0);
    elements.unmatched.hidden = data.unmatchedDeposits.length === 0;
    elements.unmatched.textContent = data.unmatchedDeposits.length ? `${integer.format(data.unmatchedDeposits.length)} setoran tidak memiliki pasangan driver. Totalnya ${money.format(unmatchedTotal)} tetap dimasukkan ke Total Setoran.` : '';
    elements.unmatchedSection.hidden = data.unmatchedDeposits.length === 0;
    elements.unmatchedRows.replaceChildren();
    for (const deposit of data.unmatchedDeposits) {
      const row = document.createElement('tr');
      appendCell(row, formatDate(deposit.date)); appendCell(row, deposit.createdBy || '—'); appendCell(row, deposit.storeCode || '—'); appendCell(row, deposit.storeName || '—'); appendCell(row, money.format(deposit.total)); appendCell(row, deposit.unmatchedReason);
      elements.unmatchedRows.append(row);
    }
  }
  function escapePopup(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function validPoint(item) { return Number.isFinite(item.lat) && item.lat >= -90 && item.lat <= 90 && Number.isFinite(item.lng) && item.lng >= -180 && item.lng <= 180; }
  function renderMap() {
    if (!window.L) { elements.mapNote.hidden = false; elements.mapNote.textContent = 'Peta gagal dimuat. Periksa koneksi untuk memuat Leaflet.'; return; }
    if (!leafletMap) {
      leafletMap = window.L.map(elements.map, { scrollWheelZoom: true });
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(leafletMap);
      markerLayer = window.L.layerGroup().addTo(leafletMap);
      if (window.ResizeObserver) { resizeObserver = new ResizeObserver(() => leafletMap?.invalidateSize()); resizeObserver.observe(elements.map); }
      window.addEventListener('resize', () => leafletMap?.invalidateSize());
    }
    markerLayer.clearLayers();
    const points = (summary?.drivers || []).filter((driver) => !selectedDriver || driver.key === selectedDriver).flatMap((driver) => driver.deliveries.map((delivery) => ({ ...delivery, driverName: driver.name }))).filter(validPoint);
    points.forEach((delivery) => window.L.marker([delivery.lat, delivery.lng]).bindPopup(`<strong>${escapePopup(delivery.doNumber)}</strong><br>${escapePopup(delivery.driverName)}<br>${escapePopup(delivery.status)}<br>${escapePopup(formatDate(delivery.deliveryDate))}`).addTo(markerLayer));
    elements.mapNote.hidden = points.length > 0;
    if (!points.length) elements.mapNote.textContent = selectedDriver ? 'Koordinat valid tidak tersedia untuk driver ini.' : 'Belum ada koordinat valid pada periode pengiriman.';
    if (points.length === 1) leafletMap.setView([points[0].lat, points[0].lng], 14);
    else if (points.length > 1) leafletMap.fitBounds(points.map((point) => [point.lat, point.lng]), { padding: [24, 24], maxZoom: 14 });
    else leafletMap.setView([-6.817, 107.137], 10);
    window.setTimeout(() => leafletMap?.invalidateSize(), 100);
  }
  function appendCell(row, value) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
  function renderDriverMap(driver) {
    if (!window.L) { elements.detailMapNote.hidden = false; elements.detailMapNote.textContent = 'Leaflet gagal dimuat.'; return; }
    if (!detailLeafletMap) {
      detailLeafletMap = window.L.map(elements.detailMap, { scrollWheelZoom: true });
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(detailLeafletMap);
      detailMarkerLayer = window.L.layerGroup().addTo(detailLeafletMap);
    }
    detailMarkerLayer.clearLayers();
    const points = driver.deliveries.filter(validPoint);
    for (const delivery of points) window.L.marker([delivery.lat, delivery.lng]).bindPopup(`<strong>${escapePopup(delivery.doNumber)}</strong><br>${escapePopup(driver.name)}<br>${escapePopup(delivery.status)}<br>${escapePopup(formatDate(delivery.deliveryDate))}`).addTo(detailMarkerLayer);
    elements.detailMapNote.hidden = points.length > 0;
    elements.detailMapNote.textContent = points.length ? '' : 'Koordinat valid tidak tersedia untuk pengiriman driver ini.';
    if (points.length === 1) detailLeafletMap.setView([points[0].lat, points[0].lng], 14);
    else if (points.length > 1) detailLeafletMap.fitBounds(points.map((point) => [point.lat, point.lng]), { padding: [24, 24], maxZoom: 14 });
    else detailLeafletMap.setView([-6.817, 107.137], 10);
    window.setTimeout(() => detailLeafletMap?.invalidateSize(), 120);
  }
  function openDriver(driver) {
    selectedDriver = driver.key;
    renderMap();
    elements.modalTitle.textContent = driver.name;
    elements.modalSummary.textContent = `${integer.format(driver.total)} DO · ${integer.format(driver.setoranCount)} setoran · ${money.format(driver.totalDeposit)}`;
    elements.detailDeliveries.replaceChildren();
    elements.detailDeposits.replaceChildren();
    for (const item of driver.deliveries) { const row = document.createElement('tr'); appendCell(row, item.doNumber); appendCell(row, formatDate(item.deliveryDate)); appendCell(row, item.status); appendCell(row, item.storeCode || '—'); elements.detailDeliveries.append(row); }
    for (const item of driver.deposits) { const row = document.createElement('tr'); appendCell(row, formatDate(item.date)); appendCell(row, item.storeCode || '—'); appendCell(row, money.format(item.total)); elements.detailDeposits.append(row); }
    const modal = window.bootstrap.Modal.getOrCreateInstance(elements.modal);
    elements.modal.addEventListener('shown.bs.modal', () => renderDriverMap(driver), { once: true });
    modal.show();
  }
  async function loadDashboard() {
    const period = periodValues();
    if (Object.values(period).some((value) => !value) || period.deliveryStart > period.deliveryEnd || period.depositStart > period.depositEnd) {
      showState('error', 'Periksa tanggal mulai dan akhir pada kedua filter periode.'); return;
    }
    showState('loading');
    selectedDriver = null;
    const query = new URLSearchParams(period);
    try {
      const response = await window.PortalAuth.fetch(`${api}?${query}`, { headers: { Accept: 'application/json' } });
      const result = await response.json();
      if (!response.ok || result.status !== 'success' || !result.data?.summary || !Array.isArray(result.data.drivers)) throw new Error(result.message || 'Data Dashboard tidak valid.');
      summary = result.data;
      if (!summary.drivers.length && !summary.unmatchedDeposits.length) { showState('empty'); elements.activePeriod.textContent = `Pengiriman dan setoran: ${formatDate(period.deliveryStart)} – ${formatDate(period.deliveryEnd)} / ${formatDate(period.depositStart)} – ${formatDate(period.depositEnd)}`; return; }
      renderSummary(summary);
      showState('data');
      window.setTimeout(() => leafletMap?.invalidateSize(), 100);
      $('dashboard-updated').textContent = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date());
    } catch (error) { showState('error', error.message || 'Data Dashboard gagal dimuat.'); }
  }
  function init() {
    const today = todayJakarta();
    for (const type of ['delivery', 'deposit']) {
      elements[`${type}Start`].value = today;
      elements[`${type}End`].value = today;
      elements[`${type}Mode`].addEventListener('change', () => syncMode(type));
      elements[`${type}Start`].addEventListener('change', () => { if (elements[`${type}Mode`].value === 'single') elements[`${type}End`].value = elements[`${type}Start`].value; });
    }
    elements.refresh.addEventListener('click', loadDashboard);
    document.querySelectorAll('#delivery-start,#delivery-end,#deposit-start,#deposit-end').forEach((input) => input.addEventListener('change', loadDashboard));
    elements.modal.addEventListener('hidden.bs.modal', () => { selectedDriver = null; renderMap(); });
    loadDashboard();
  }
  document.addEventListener('DOMContentLoaded', init, { once: true });
})();
