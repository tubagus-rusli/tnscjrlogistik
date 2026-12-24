'use strict';

function buildActor(access) {
  const user = access?.user;
  if (!user?.id || !user.clerk_user_id || user.clerk_user_id !== access?.identity?.userId || !['super_admin', 'admin', 'operator', 'viewer'].includes(user.role) || user.is_active !== true) {
    throw new Error('Verified database profile required for activity logging.');
  }
  return { actorId: user.id, actorClerkUserId: user.clerk_user_id, actorRole: user.role };
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function createActivityService(adapter) {
  return {
    async begin(access, entry, idempotencyKey) {
      const actor = buildActor(access);
      if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.length > 200) throw new Error('Valid idempotency key required.');
      const values = { ...actor, action: entry.action, module: entry.module, recordIdentifier: entry.recordIdentifier || null, metadata: entry.metadata || {}, idempotencyKey };
      const inserted = await adapter.insertPending(values);
      const row = inserted || await adapter.findByKey(actor.actorId, idempotencyKey);
      if (!row || row.action !== values.action || row.module !== values.module || row.record_identifier !== values.recordIdentifier || stableJson(row.metadata || {}) !== stableJson(values.metadata)) throw new Error('Idempotency key conflicts with another audit event.');
      if (row.status === 'needs_review') return { duplicate: true, blocked: true, id: row.id };
      if (!inserted && row.status === 'pending') return { duplicate: true, blocked: true, id: row.id };
      return { duplicate: !inserted, completed: row.status === 'succeeded', id: row.id };
    },
    async finish(id, status) {
      if (!['succeeded', 'needs_review'].includes(status)) throw new Error('Invalid activity status.');
      return adapter.finish(id, status);
    },
    async recordLogin(access, sessionId) {
      if (!sessionId) return false;
      const actor = buildActor(access);
      await adapter.insertPending({ ...actor, action: 'auth.login.succeeded', module: 'auth', recordIdentifier: sessionId, metadata: {}, idempotencyKey: `login:${sessionId}` });
      const row = await adapter.findByKey(actor.actorId, `login:${sessionId}`);
      if (row?.status === 'pending') await adapter.finish(row.id, 'succeeded');
      return true;
    },
    list(options) { return adapter.list(options); },
  };
}

function createNeonActivityService() {
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(process.env.DATABASE_URL);
  const adapter = {
    async insertPending(v) {
      const rows = await sql`INSERT INTO activity_logs
        (actor_id, actor_clerk_user_id, actor_role, action, module, record_identifier, metadata, idempotency_key, status)
        VALUES (${v.actorId}, ${v.actorClerkUserId}, ${v.actorRole}, ${v.action}, ${v.module}, ${v.recordIdentifier}, ${JSON.stringify(v.metadata)}::jsonb, ${v.idempotencyKey}, 'pending')
        ON CONFLICT (actor_id, idempotency_key) DO NOTHING RETURNING id, action, module, record_identifier, metadata, status`;
      return rows[0] || null;
    },
    async findByKey(actorId, key) {
      const rows = await sql`SELECT id, action, module, record_identifier, metadata, status FROM activity_logs WHERE actor_id = ${actorId} AND idempotency_key = ${key} LIMIT 1`;
      return rows[0] || null;
    },
    async finish(id, status) {
      const rows = await sql`UPDATE activity_logs SET status = ${status}, completed_at = clock_timestamp() WHERE id = ${id} AND status = 'pending' RETURNING id`;
      return rows.length === 1;
    },
    async list({ limit, before }) {
      const rows = before
        ? await sql`SELECT id, actor_clerk_user_id, actor_role, action, module, record_identifier, metadata, status, created_at, completed_at FROM activity_logs WHERE created_at < ${before}::timestamptz ORDER BY created_at DESC, id DESC LIMIT ${limit}`
        : await sql`SELECT id, actor_clerk_user_id, actor_role, action, module, record_identifier, metadata, status, created_at, completed_at FROM activity_logs ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
      return rows;
    },
  };
  return createActivityService(adapter);
}

module.exports = { buildActor, createActivityService, createNeonActivityService, stableJson };
