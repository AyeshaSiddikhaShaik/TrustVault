CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT;

CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS document_shares (
  id UUID PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES documents(id),
  grantee_user_id UUID NOT NULL REFERENCES users(id),
  permission TEXT NOT NULL CHECK (permission IN ('view', 'download')),
  granted_by UUID NOT NULL REFERENCES users(id),
  revoked_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE document_shares ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_document_shares_active_expiry
  ON document_shares (document_id, grantee_user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id UUID NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (
    action IN (
      'SIGNUP',
      'LOGIN',
      'LOGIN_FAILED',
      'UPLOAD',
      'SHARE',
      'REVOKE',
      'VIEW',
      'DOWNLOAD',
      'DELETE',
      'ACCESS_DENIED'
    )
  ),
  document_id UUID NULL,
  target_user_id UUID NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_document_action
  ON audit_logs (document_id, action, id);

CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS prevent_audit_log_modification_trigger ON audit_logs;
CREATE TRIGGER prevent_audit_log_modification_trigger
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

DROP TRIGGER IF EXISTS prevent_audit_log_truncate_trigger ON audit_logs;
CREATE TRIGGER prevent_audit_log_truncate_trigger
BEFORE TRUNCATE ON audit_logs
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_audit_log_modification();

CREATE TABLE IF NOT EXISTS audit_log_integrity (
  audit_log_id BIGINT PRIMARY KEY REFERENCES audit_logs(id),
  previous_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL
);

CREATE OR REPLACE FUNCTION require_audit_integrity_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM audit_log_integrity WHERE audit_log_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'every audit log entry must have a matching integrity record';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS audit_logs_integrity_required_trigger ON audit_logs;
CREATE CONSTRAINT TRIGGER audit_logs_integrity_required_trigger
AFTER INSERT ON audit_logs
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION require_audit_integrity_entry();

CREATE OR REPLACE FUNCTION prevent_audit_integrity_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_integrity is append-only: UPDATE, DELETE, and TRUNCATE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS prevent_audit_integrity_modification_trigger ON audit_log_integrity;
CREATE TRIGGER prevent_audit_integrity_modification_trigger
BEFORE UPDATE OR DELETE ON audit_log_integrity
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_integrity_modification();

DROP TRIGGER IF EXISTS prevent_audit_integrity_truncate_trigger ON audit_log_integrity;
CREATE TRIGGER prevent_audit_integrity_truncate_trigger
BEFORE TRUNCATE ON audit_log_integrity
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_audit_integrity_modification();

CREATE TABLE IF NOT EXISTS "session" (
  sid varchar NOT NULL PRIMARY KEY,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" (expire);
