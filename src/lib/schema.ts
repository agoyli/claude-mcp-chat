/**
 * Database schema. Applied idempotently on server start (see instrumentation.ts).
 * Kept as a string so it ships inside the standalone build.
 */
export const SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant        TEXT NOT NULL,
  sub           TEXT NOT NULL,
  email         TEXT,
  name          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant, sub)
);

-- owner_user_id NULL  = organization-wide server declared in the tenants file
-- owner_user_id set   = server a user added for themselves
CREATE TABLE IF NOT EXISTS mcp_servers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant            TEXT NOT NULL,
  owner_user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  url               TEXT NOT NULL,
  scope             TEXT,
  static_client_enc TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_servers_shared_uq
  ON mcp_servers (tenant, url) WHERE owner_user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mcp_servers_user_uq
  ON mcp_servers (owner_user_id, url) WHERE owner_user_id IS NOT NULL;

-- One row per (user, server): that user's OAuth client registration and tokens.
CREATE TABLE IF NOT EXISTS mcp_connections (
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id         UUID NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  client_info_enc   TEXT,
  tokens_enc        TEXT,
  discovery         JSONB,
  oauth_state       TEXT UNIQUE,
  code_verifier_enc TEXT,
  oauth_started_at  TIMESTAMPTZ,
  connected_at      TIMESTAMPTZ,
  PRIMARY KEY (user_id, server_id)
);

-- Append-only. No foreign keys, so entries outlive users and servers.
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  tenant      TEXT NOT NULL,
  user_id     UUID,
  user_email  TEXT,
  event       TEXT NOT NULL,
  status      TEXT NOT NULL,
  server_name TEXT,
  server_url  TEXT,
  tool_name   TEXT,
  duration_ms INTEGER,
  request_id  TEXT,
  input       JSONB,
  result      TEXT,
  detail      TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_idx ON audit_log (tenant, id DESC);
CREATE INDEX IF NOT EXISTS audit_log_user_idx ON audit_log (user_id, id DESC);
`;
