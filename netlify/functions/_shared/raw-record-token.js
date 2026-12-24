'use strict';

const crypto = require('node:crypto');
const { ROLE_PERMISSIONS } = require('./auth');
const TOKEN_TTL_MS = 30 * 60 * 1000;

function signingKey() {
  const secret = process.env.CLERK_SECRET_KEY;
  if (!secret) throw new Error('Raw record signing is not configured.');
  return crypto.createHmac('sha256', secret).update('tns-raw-record-edit-v1').digest();
}

function canEdit(access) {
  return Boolean(access?.identity?.userId && ROLE_PERMISSIONS[access.user?.role]?.has('raw:update'));
}

function issueRawRecordToken(access, rowNumber, doNumber, now = Date.now()) {
  if (!canEdit(access) || !Number.isInteger(Number(rowNumber)) || Number(rowNumber) < 2 || !String(doNumber || '').trim()) return null;
  const payload = Buffer.from(JSON.stringify({ userId: access.identity.userId, rowNumber: Number(rowNumber), doNumber: String(doNumber).trim(), expiresAt: now + TOKEN_TTL_MS })).toString('base64url');
  const signature = crypto.createHmac('sha256', signingKey()).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyRawRecordToken(access, token, rowNumber, doNumber, now = Date.now()) {
  try {
    if (!canEdit(access) || typeof token !== 'string') return false;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return false;
    const expected = crypto.createHmac('sha256', signingKey()).update(payload).digest();
    const supplied = Buffer.from(signature, 'base64url');
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return false;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return decoded.userId === access.identity.userId && decoded.rowNumber === Number(rowNumber) && decoded.doNumber === String(doNumber).trim() && Number.isFinite(decoded.expiresAt) && decoded.expiresAt >= now;
  } catch { return false; }
}

module.exports = { issueRawRecordToken, verifyRawRecordToken };
