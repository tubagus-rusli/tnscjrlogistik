-- Draft only. Review and run manually in a non-production Neon database.
CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  clerk_user_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'operator', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX users_email_lower_uidx ON users (LOWER(email));
CREATE INDEX users_role_active_idx ON users (role, is_active);

CREATE TABLE activity_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_clerk_user_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('super_admin', 'admin', 'operator', 'viewer')),
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  record_identifier TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'needs_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  completed_at TIMESTAMPTZ,
  UNIQUE (actor_id, idempotency_key)
);

CREATE UNIQUE INDEX users_single_super_admin_uidx ON users (role) WHERE role = 'super_admin';

CREATE INDEX activity_logs_created_at_idx ON activity_logs (created_at DESC);
CREATE INDEX activity_logs_actor_created_idx ON activity_logs (actor_id, created_at DESC);
CREATE INDEX activity_logs_action_created_idx ON activity_logs (action, created_at DESC);
CREATE INDEX activity_logs_status_created_idx ON activity_logs (status, created_at DESC);
