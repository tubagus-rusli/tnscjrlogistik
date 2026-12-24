'use strict';

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ status: 'error', message: 'Metode request tidak didukung.' }) };
  }
  const publishableKey = String(process.env.CLERK_PUBLISHABLE_KEY || '').trim();
  if (!publishableKey) {
    return { statusCode: 503, headers, body: JSON.stringify({ status: 'error', message: 'Konfigurasi login belum tersedia.' }) };
  }
  return { statusCode: 200, headers, body: JSON.stringify({ status: 'success', clerkPublishableKey: publishableKey }) };
};
