'use strict';

const { authorize } = require('./_shared/auth');
const { createNeonActivityService } = require('./_shared/activity');

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const json = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
  if (event.httpMethod !== 'GET') return json(405, { status: 'error', message: 'Metode request tidak didukung.' });
  const access = await authorize(event, 'activity:read');
  if (!access.ok) return json(access.statusCode, { status: 'error', message: access.message });
  const rawLimit = event.queryStringParameters?.limit;
  const limit = rawLimit == null ? 50 : Number(rawLimit);
  const before = event.queryStringParameters?.before;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (before && Number.isNaN(Date.parse(before)))) return json(400, { status: 'error', message: 'Parameter pagination tidak valid.' });
  try {
    const data = await createNeonActivityService().list({ limit, before: before || null });
    return json(200, { status: 'success', data });
  } catch (error) {
    console.error('Activity log read failed:', error?.code || 'database_error');
    return json(503, { status: 'error', message: 'Activity Log belum dapat dimuat.' });
  }
};
