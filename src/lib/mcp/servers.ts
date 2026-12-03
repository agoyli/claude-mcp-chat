import { createHash } from "node:crypto";
import { decryptJson, encryptJson } from "../crypto";
import { query, queryOne } from "../db";
import { assertUrlAllowed } from "../net-guard";
import type { AuthContext } from "../session";
import type { Tenant } from "../tenants";

export interface StaticClient {
  client_id: string;
  client_secret?: string;
}

export interface McpServer {
  id: string;
  tenant: string;
  ownerUserId: string | null;
  name: string;
  url: string;
  scope: string | null;
  staticClient?: StaticClient;
  connectedAt: Date | null;
}

interface ServerRow {
  id: string;
  tenant: string;
  owner_user_id: string | null;
  name: string;
  url: string;
  scope: string | null;
  static_client_enc: string | null;
  connected_at: Date | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toServer(row: ServerRow): McpServer {
  return {
    id: row.id,
    tenant: row.tenant,
    ownerUserId: row.owner_user_id,
    name: row.name,
    url: row.url,
    scope: row.scope,
    staticClient: decryptJson<StaticClient>(row.static_client_enc),
    connectedAt: row.connected_at,
  };
}

function staticClientFor(clientId?: string, clientSecret?: string): string | null {
  if (!clientId) return null;
  return encryptJson({ client_id: clientId, client_secret: clientSecret || undefined } satisfies StaticClient);
}

// ---- organization-wide servers, mirrored from the tenants file ----

const synced = new Map<string, string>();

async function syncSharedServers(tenant: Tenant): Promise<void> {
  const fingerprint = createHash("sha256").update(JSON.stringify(tenant.mcpServers)).digest("hex");
  if (synced.get(tenant.slug) === fingerprint) return;

  const urls: string[] = [];
  for (const server of tenant.mcpServers) {
    const url = new URL(server.url).toString();
    urls.push(url);
    await query(
      `INSERT INTO mcp_servers (tenant, owner_user_id, name, url, scope, static_client_enc)
       VALUES ($1, NULL, $2, $3, $4, $5)
       ON CONFLICT (tenant, url) WHERE owner_user_id IS NULL
       DO UPDATE SET name = EXCLUDED.name, scope = EXCLUDED.scope,
                     static_client_enc = EXCLUDED.static_client_enc`,
      [tenant.slug, server.name, url, server.scope ?? null, staticClientFor(server.clientId, server.clientSecret)],
    );
  }
  await query(
    `DELETE FROM mcp_servers WHERE tenant = $1 AND owner_user_id IS NULL AND NOT (url = ANY($2::text[]))`,
    [tenant.slug, urls],
  );
  synced.set(tenant.slug, fingerprint);
}

// ---- queries: always scoped to the caller's organization and user ----

const SELECT = `
  SELECT s.id, s.tenant, s.owner_user_id, s.name, s.url, s.scope, s.static_client_enc, c.connected_at
    FROM mcp_servers s
    LEFT JOIN mcp_connections c ON c.server_id = s.id AND c.user_id = $2
   WHERE s.tenant = $1 AND (s.owner_user_id IS NULL OR s.owner_user_id = $2)`;

export async function listServers(auth: AuthContext): Promise<McpServer[]> {
  await syncSharedServers(auth.tenantConfig);
  const rows = await query<ServerRow>(
    `${SELECT} ORDER BY (s.owner_user_id IS NOT NULL), lower(s.name)`,
    [auth.tenant, auth.userId],
  );
  return rows.map(toServer);
}

export async function getServer(auth: AuthContext, id: string): Promise<McpServer | undefined> {
  if (!UUID.test(id)) return undefined;
  const row = await queryOne<ServerRow>(`${SELECT} AND s.id = $3`, [auth.tenant, auth.userId, id]);
  return row ? toServer(row) : undefined;
}

export interface NewServer {
  name: string;
  url: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
}

export class ServerInputError extends Error {}

export async function addUserServer(auth: AuthContext, input: NewServer): Promise<McpServer> {
  if (!auth.tenantConfig.allowUserServers) {
    throw new ServerInputError("Your organization does not allow adding servers.");
  }
  const url = await assertUrlAllowed(input.url);
  url.hash = "";
  const name = input.name.trim() || url.hostname;

  const existing = await queryOne(
    `SELECT 1 FROM mcp_servers
      WHERE tenant = $1 AND url = $2 AND (owner_user_id IS NULL OR owner_user_id = $3)`,
    [auth.tenant, url.toString(), auth.userId],
  );
  if (existing) throw new ServerInputError("That server is already in your list.");

  const count = await queryOne<{ n: string }>(
    `SELECT count(*)::text AS n FROM mcp_servers WHERE owner_user_id = $1`,
    [auth.userId],
  );
  if (Number(count?.n) >= 25) throw new ServerInputError("You can add up to 25 servers.");

  const row = await queryOne<{ id: string }>(
    `INSERT INTO mcp_servers (tenant, owner_user_id, name, url, scope, static_client_enc)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      auth.tenant,
      auth.userId,
      name.slice(0, 60),
      url.toString(),
      input.scope?.trim() || null,
      staticClientFor(input.clientId?.trim(), input.clientSecret?.trim()),
    ],
  );
  return (await getServer(auth, row!.id))!;
}

/** Removes a server the user added. Organization-wide servers cannot be removed here. */
export async function removeUserServer(auth: AuthContext, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const rows = await query(
    `DELETE FROM mcp_servers WHERE id = $1 AND tenant = $2 AND owner_user_id = $3 RETURNING id`,
    [id, auth.tenant, auth.userId],
  );
  return rows.length > 0;
}

export async function markConnected(userId: string, serverId: string): Promise<void> {
  await query(
    `INSERT INTO mcp_connections (user_id, server_id, connected_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id, server_id)
     DO UPDATE SET connected_at = COALESCE(mcp_connections.connected_at, now()),
                   oauth_state = NULL, code_verifier_enc = NULL, oauth_started_at = NULL`,
    [userId, serverId],
  );
}

/** Keeps the client registration but drops tokens, so reconnecting is one click. */
export async function markNeedsReconnect(userId: string, serverId: string): Promise<void> {
  await query(
    `UPDATE mcp_connections SET connected_at = NULL, tokens_enc = NULL WHERE user_id = $1 AND server_id = $2`,
    [userId, serverId],
  );
}

export async function disconnect(userId: string, serverId: string): Promise<void> {
  await query(`DELETE FROM mcp_connections WHERE user_id = $1 AND server_id = $2`, [userId, serverId]);
}
