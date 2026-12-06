const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');

exports.handler = async (event, context) => {
  // Ambil kredensial dari Environment Variables Netlify
  const serviceAccountAuth = new JWT({
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'), // Mengatasi format newline
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const SPREADSHEET_ID = '1bBki9QYT25jg3d9Kwa9ETs-XP3ynf7iwKPQX9yCZLO8';
  const doc = new GoogleSpreadsheet(SPREADSHEET_ID, serviceAccountAuth);

  try {
    await doc.loadInfo();
    
    // 1. Ambil data Raw Data (Logika dari code.gs Anda)
    const sheetRaw = doc.sheetsByTitle['Raw Data'];
    const rowsRaw = await sheetRaw.getRows();
    
    // 2. Ambil data Setoran
    const sheetSetoran = doc.sheetsByTitle['Setoran'];
    const rowsSetoran = await sheetSetoran.getRows();

    // --- LOGIKA DARI CODE.GS ANDA ---
    // (Di sini kita memproses data mirip dengan getDriverDashboard)
    
    let driverMap = {};
    
    // Filter tanggal
    const filterStart = event.queryStringParameters?.start || '';
    const filterEnd = event.queryStringParameters?.end || '';

    rowsRaw.forEach(row => {
      const driver = String(row.get('Nama Driver') || '').trim();
      const doNumber = String(row.get('Nomor DO') || '').trim();
      const soDate = String(row.get('SO Document Date') || '').trim();

      if (!driver || !doNumber) return;
      
      // (Tambahkan logika filter tanggal compareDate di sini jika perlu)

      if (!driverMap[driver]) {
        driverMap[driver] = { name: driver, total: 0, kosong: 0, terkirim: 0, batalSebagian: 0, batalTotal: 0, deliveries: {} };
      }

      if (driverMap[driver].deliveries[doNumber]) return;

      const status = String(row.get('Status Aktual DO') || '').trim().toLowerCase();
      let category = 'kosong';
      if (status === 'terkirim') category = 'terkirim';
      else if (status === 'batal sebagian') category = 'batalSebagian';
      else if (status === 'batal total') category = 'batalTotal';

      driverMap[driver].deliveries[doNumber] = {
        do: doNumber,
        customer: row.get('Name of the ship-to party') || '',
        status: row.get('Status Aktual DO') || 'Sedang Dikirim',
        address: row.get('Alamat') || '',
        lat: parseFloat(row.get('Geolocation Latitude')),
        lng: parseFloat(row.get('Geolocation Longitude'))
      };

      driverMap[driver].total++;
      driverMap[driver][category]++;
    });

    // Ambil data setoran
    let setoranSummary = {};
    rowsSetoran.forEach(row => {
      const driver = String(row.get('Created By') || '').trim().toLowerCase();
      if (!driver) return;
      
      if (!setoranSummary[driver]) {
        setoranSummary[driver] = { setoranToko: new Set(), totalSetoran: 0 };
      }
      const toko = String(row.get('Nama Toko') || '').trim();
      if (toko) setoranSummary[driver].setoranToko.add(toko);
      setoranSummary[driver].totalSetoran += Number(row.get('Total')) || 0;
    });

    // Gabungkan data
    const resultData = Object.values(driverMap).map(d => {
      const key = d.name.toLowerCase();
      const setoran = setoranSummary[key] || {};
      return {
        ...d,
        setoranToko: setoran.setoranToko ? setoran.setoranToko.size : 0,
        totalSetoran: setoran.totalSetoran || 0,
        deliveryList: Object.values(d.deliveries)
      };
    }).sort((a, b) => b.total - a.total);

    // Kembalikan sebagai JSON
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: 'success', data: resultData })
    };

  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ status: 'error', message: error.message })
    };
  }
};