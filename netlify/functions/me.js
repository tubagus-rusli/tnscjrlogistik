'use strict';

const { authorize } = require('./_shared/auth');
const { createNeonActivityService } = require('./_shared/activity');

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ status: 'error', message: 'Metode request tidak didukung.' }) };
  }
  const access = await authorize(event, 'daily:read');
  if (!access.ok) return { statusCode: access.statusCode, headers, body: JSON.stringify({ status: 'error', message: access.message }) };
  try {
    await createNeonActivityService().recordLogin(access, access.identity?.sessionId);
  } catch (error) {
    console.error('Login activity record failed:', error?.code || 'database_error');
    return { statusCode: 503, headers, body: JSON.stringify({ status: 'error', message: 'Login terverifikasi, tetapi audit belum tersedia.' }) };
  }
  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({ status: 'success', user: { email: access.user.email, fullName: access.user.full_name, role: access.user.role } }),
  };
};
