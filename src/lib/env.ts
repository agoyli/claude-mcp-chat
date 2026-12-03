/**
 * Environment configuration. Values are read lazily so `next build` works
 * without runtime secrets present.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function flag(name: string): boolean {
  return /^(1|true|yes)$/i.test(process.env[name] ?? "");
}

export const env = {
  /** Public base URL of this app, no trailing slash. Used for OAuth redirect URIs. */
  get appUrl(): string {
    return required("APP_URL").replace(/\/+$/, "");
  },
  get appName(): string {
    return process.env.APP_NAME || "Switchboard";
  },
  get databaseUrl(): string {
    return required("DATABASE_URL");
  },
  /** Signs session cookies. At least 32 characters. */
  get sessionSecret(): Uint8Array {
    const secret = required("SESSION_SECRET");
    if (secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
    return new TextEncoder().encode(secret);
  },
  /** 32-byte key, base64. Encrypts MCP tokens and client registrations at rest. */
  get encryptionKey(): Buffer {
    const key = Buffer.from(required("ENCRYPTION_KEY"), "base64");
    if (key.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return key;
  },
  get anthropicApiKey(): string {
    return required("ANTHROPIC_API_KEY");
  },
  get anthropicModel(): string {
    return process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
  },
  get maxOutputTokens(): number {
    return Number(process.env.ANTHROPIC_MAX_TOKENS) || 8192;
  },
  /** Maximum model/tool round trips per user message. */
  get maxToolRounds(): number {
    return Number(process.env.MAX_TOOL_ROUNDS) || 12;
  },
  get tenantsFile(): string {
    return process.env.TENANTS_FILE || "./config/tenants.json";
  },
  /** Allow http:// OIDC issuers and MCP servers. Local development only. */
  get allowInsecureHttp(): boolean {
    return flag("ALLOW_INSECURE_HTTP");
  },
  /** Allow MCP servers on loopback / private network addresses. */
  get allowPrivateNetwork(): boolean {
    return flag("MCP_ALLOW_PRIVATE_NETWORK");
  },
  /** Store tool inputs and result previews in the audit log (default on). */
  get auditPayloads(): boolean {
    return process.env.AUDIT_LOG_PAYLOADS === undefined ? true : flag("AUDIT_LOG_PAYLOADS");
  },
  get sessionHours(): number {
    return Number(process.env.SESSION_HOURS) || 8;
  },
};
