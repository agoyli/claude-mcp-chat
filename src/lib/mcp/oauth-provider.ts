import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { decrypt, decryptJson, encrypt, encryptJson, randomToken } from "../crypto";
import { query, queryOne } from "../db";
import { env } from "../env";
import type { McpServer } from "./servers";

/**
 * Persists one user's OAuth state for one MCP server. The MCP SDK drives the
 * flow (discovery, dynamic client registration, PKCE, token exchange, refresh);
 * this class is where it reads and writes credentials, all encrypted at rest.
 *
 * `interactive` is true only while the user is clicking Connect. During chat it
 * is false, so an expired grant never silently starts a new authorization.
 */
export class DbOAuthProvider implements OAuthClientProvider {
  /** Set when the server needs the user to authorize in their browser. */
  authorizationUrl?: URL;
  private readonly stateValue = randomToken(32);

  constructor(
    private readonly userId: string,
    private readonly server: McpServer,
    private readonly interactive: boolean,
  ) {}

  static callbackUrl(): string {
    return `${env.appUrl}/api/mcp/oauth/callback`;
  }

  get redirectUrl(): string {
    return DbOAuthProvider.callbackUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: env.appName,
      client_uri: env.appUrl,
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // Public client + PKCE is what nearly every MCP authorization server accepts.
      // Servers that issue a client secret anyway are handled by the SDK.
      token_endpoint_auth_method: "none",
      ...(this.server.scope ? { scope: this.server.scope } : {}),
    };
  }

  state(): string {
    return this.stateValue;
  }

  private async column<T>(name: string): Promise<T | undefined> {
    const row = await queryOne<Record<string, T>>(
      `SELECT ${name} FROM mcp_connections WHERE user_id = $1 AND server_id = $2`,
      [this.userId, this.server.id],
    );
    return row?.[name] ?? undefined;
  }

  private async set(assignments: string, values: unknown[]): Promise<void> {
    await query(
      `INSERT INTO mcp_connections (user_id, server_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [this.userId, this.server.id],
    );
    await query(
      `UPDATE mcp_connections SET ${assignments} WHERE user_id = $1 AND server_id = $2`,
      [this.userId, this.server.id, ...values],
    );
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    if (this.server.staticClient) return this.server.staticClient;
    return decryptJson<OAuthClientInformationMixed>(await this.column<string>("client_info_enc"));
  }

  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    await this.set("client_info_enc = $3", [encryptJson(info)]);
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return decryptJson<OAuthTokens>(await this.column<string>("tokens_enc"));
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.set(
      `tokens_enc = $3, connected_at = COALESCE(connected_at, now()),
       oauth_state = NULL, code_verifier_enc = NULL, oauth_started_at = NULL`,
      [encryptJson(tokens)],
    );
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    if (!this.interactive) return;
    await this.set("code_verifier_enc = $3", [encrypt(codeVerifier)]);
  }

  async codeVerifier(): Promise<string> {
    const stored = await this.column<string>("code_verifier_enc");
    if (!stored) throw new Error("No authorization is in progress for this server.");
    return decrypt(stored);
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    if (!this.interactive) return;
    this.authorizationUrl = authorizationUrl;
    await this.set("oauth_state = $3, oauth_started_at = now()", [this.stateValue]);
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    await this.set("discovery = $3", [JSON.stringify(state)]);
  }

  async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    return (await this.column<OAuthDiscoveryState>("discovery")) ?? undefined;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): Promise<void> {
    const clear: string[] = [];
    if (scope === "all" || scope === "tokens") clear.push("tokens_enc = NULL", "connected_at = NULL");
    if (scope === "all" || scope === "client") clear.push("client_info_enc = NULL");
    if (scope === "all" || scope === "verifier") clear.push("code_verifier_enc = NULL");
    if (scope === "all" || scope === "discovery") clear.push("discovery = NULL");
    if (clear.length) await this.set(clear.join(", "), []);
  }
}

/** Finds the in-flight authorization that a callback's `state` belongs to. Valid for 10 minutes. */
export async function findPendingAuthorization(
  userId: string,
  state: string,
): Promise<{ serverId: string } | undefined> {
  const row = await queryOne<{ server_id: string }>(
    `SELECT server_id FROM mcp_connections
      WHERE user_id = $1 AND oauth_state = $2 AND oauth_started_at > now() - interval '10 minutes'`,
    [userId, state],
  );
  return row ? { serverId: row.server_id } : undefined;
}
